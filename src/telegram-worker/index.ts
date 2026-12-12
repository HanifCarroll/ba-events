import { Effect } from "effect";

import {
  createTelegramClient,
  TelegramApiError,
} from "#features/telegram/client.ts";
import { runTelegramHealthCheckEffect } from "#features/telegram/health.ts";
import { purgeTelegramRetentionEffect } from "#features/telegram/retention.ts";
import {
  parseTelegramTaskPayload,
  type TelegramTaskPayload,
} from "#features/telegram/task-payload.ts";
import {
  defaultTelegramTurnDependencies,
  processTelegramTurnEffect,
  telegramTurnLayer,
} from "#features/telegram/turn.ts";
import { handleTelegramWebhookEffect } from "#features/telegram/webhook.server.ts";
import { requireD1, useD1Binding } from "#shared/lib/db/d1-binding.server.ts";
import { isReadOnly } from "#shared/lib/db/read-only.ts";
import { useCloudflareBindings } from "#shared/lib/db/search-bindings.server.ts";

import { createInboxLifecycle } from "./inbox-lifecycle.ts";

/** Records the env's D1 (and Vectorize) bindings for chat storage and for the shared search readers alike. */
function useBackend(env: unknown): void {
  useCloudflareBindings(env);
  useD1Binding(env);
}

const ITEM_PREFIX = "item:";
const SEEN_PREFIX = "seen:";

type DurableObjectStorageLike = {
  get<T>(key: string): Promise<T | undefined>;
  put(entries: Record<string, unknown>): Promise<void>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  setAlarm(at: number): Promise<void>;
  list<T>(options?: { prefix?: string; limit?: number }): Promise<{
    entries(): Iterator<[string, T]>;
    size: number;
  }>;
};
type DurableObjectStateLike = { storage: DurableObjectStorageLike };
type DurableObjectNamespaceLike = {
  idFromName(name: string): unknown;
  get(id: unknown): {
    fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  };
};
type ScheduledControllerLike = { cron: string };
type ExecutionContextLike = { waitUntil(promise: Promise<unknown>): void };

type Env = {
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_WEBHOOK_SECRET: string;
  TELEGRAM_ID_HASH_SECRET: string;
  DEEPSEEK_API_KEY: string;
  OPENAI_API_KEY: string;
  VOYAGE_API_KEY: string;
  SERPER_API_KEY?: string;
  EXA_API_KEY?: string;
  TMDB_API_KEY?: string;
  GOOGLE_BOOKS_API_KEY?: string;
  TELEGRAM_INBOX: DurableObjectNamespaceLike;
  DB?: unknown;
  VECTORIZE?: unknown;
  /** '1' during the D1 cutover window: no writes (read-only.ts). */
  DB_READ_ONLY?: string;
};

export type InboxItem = {
  updateId: string;
  payload: TelegramTaskPayload;
  attempts: number;
  /** Absent on legacy rows. Once durable, cleanup must not re-execute the turn. */
  phase?: "pending" | "acknowledging";
};

type InboxProcessor = (item: InboxItem, env: Env) => Promise<void>;

export function boundedBackoffMs(attempt: number): number {
  return Math.min(2 ** attempt * 1_000, 30_000);
}

function retryAfterMs(error: unknown): number | null {
  const retryAfter =
    error instanceof TelegramApiError ? error.retryAfter : undefined;
  if (
    retryAfter === undefined ||
    !Number.isFinite(retryAfter) ||
    retryAfter <= 0
  )
    return null;
  return Math.ceil(retryAfter * 1_000);
}

async function processItem(item: InboxItem, env: Env): Promise<void> {
  const client = createTelegramClient({ token: env.TELEGRAM_BOT_TOKEN });
  await Effect.runPromise(
    Effect.provide(
      processTelegramTurnEffect(item.payload),
      telegramTurnLayer({
        ...defaultTelegramTurnDependencies,
        sendMessage: (chatId, message, signal) =>
          client.sendMessage(chatId, message.text, message.replyMarkup, signal),
        sendTyping: (chatId, signal) =>
          client.sendChatAction(chatId, "typing", signal),
        sendDraft: (chatId, draftId, text, signal) =>
          client.sendMessageDraft(chatId, draftId, text, signal),
        answerCallback: (callbackId, text, signal) =>
          client.answerCallbackQuery(callbackId, text, signal),
      })
    )
  );
}

export class TelegramInbox {
  constructor(
    private readonly state: DurableObjectStateLike,
    private readonly env: Env,
    private readonly processor: InboxProcessor = processItem
  ) {}

  async fetch(request: Request): Promise<Response> {
    if (request.method !== "POST")
      return new Response("Method Not Allowed", { status: 405 });
    let payload: TelegramTaskPayload;
    try {
      const parsed = parseTelegramTaskPayload(await request.json());
      if (!parsed) throw new Error("Invalid Telegram payload");
      payload = parsed;
    } catch {
      return new Response("Bad Request", { status: 400 });
    }
    if (await this.state.storage.get(`${SEEN_PREFIX}${payload.updateId}`))
      return new Response(null, { status: 202 });
    const sequence = (await this.state.storage.get<number>("sequence")) ?? 0;
    const item: InboxItem = {
      updateId: payload.updateId,
      payload,
      attempts: 0,
    };
    await this.state.storage.put({
      sequence: sequence + 1,
      [`${ITEM_PREFIX}${String(sequence).padStart(16, "0")}`]: item,
      [`${SEEN_PREFIX}${payload.updateId}`]: true,
    });
    await this.state.storage.setAlarm(Date.now());
    return new Response(null, { status: 202 });
  }

  async alarm(): Promise<void> {
    useBackend(this.env);
    const items = await this.state.storage.list<InboxItem>({
      prefix: ITEM_PREFIX,
      limit: 1,
    });
    const entry = items.entries().next().value as
      | [string, InboxItem]
      | undefined;
    if (!entry) return;
    const [key, item] = entry;
    const seenKey = `${SEEN_PREFIX}${item.updateId}`;
    const lifecycle = createInboxLifecycle(item);
    if (lifecycle.getSnapshot().matches("processing")) {
      try {
        await this.processor(item, this.env);
        lifecycle.send("PROCESSED");
        // Record completion before cleanup. Restarted alarms only acknowledge it.
        await this.state.storage.put(key, { ...item, phase: "acknowledging" });
      } catch (error) {
        // A failed completion write has an uncertain result; let the platform retry
        // and read durable state before deciding whether processing is necessary.
        if (lifecycle.getSnapshot().matches("acknowledging")) throw error;
        const failed = lifecycle.send("FAILED");
        if (failed.matches("retry_wait")) {
          await this.state.storage.put(key, {
            ...item,
            attempts: failed.context.attempts,
          });
          const delay = retryAfterMs(error) ?? boundedBackoffMs(item.attempts);
          await this.state.storage.setAlarm(Date.now() + delay);
          return;
        }
      }
    }
    await this.state.storage.delete(key);
    await this.state.storage.delete(seenKey);
    lifecycle.send("ACKNOWLEDGED");
    if (
      (await this.state.storage.list({ prefix: ITEM_PREFIX, limit: 1 })).size >
      0
    ) {
      await this.state.storage.setAlarm(Date.now());
    }
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    useBackend(env);
    const url = new URL(request.url);
    if (url.pathname !== "/api/telegram")
      return new Response("Not Found", { status: 404 });
    // Telegram keeps the update and retries it, so messages sent during the cutover window are answered after it.
    if (isReadOnly(env))
      return new Response("Read-only", {
        status: 503,
        headers: { "Retry-After": "600" },
      });
    return Effect.runPromise(
      handleTelegramWebhookEffect(request, {
        webhookSecret: env.TELEGRAM_WEBHOOK_SECRET,
        identitySecret: env.TELEGRAM_ID_HASH_SECRET,
        trigger: async (payload) => {
          const id = env.TELEGRAM_INBOX.idFromName(payload.queueKey);
          const response = await env.TELEGRAM_INBOX.get(id).fetch(
            "https://telegram-inbox/internal",
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(payload),
            }
          );
          if (!response.ok) throw new Error("Telegram inbox rejected update");
        },
      })
    );
  },
  async scheduled(
    controller: ScheduledControllerLike,
    env: Env,
    ctx: ExecutionContextLike
  ): Promise<void> {
    useBackend(env);
    if (isReadOnly(env)) return;
    const store = requireD1();
    const job =
      controller.cron === "0 * * * *"
        ? Effect.runPromise(
            runTelegramHealthCheckEffect(
              createTelegramClient({ token: env.TELEGRAM_BOT_TOKEN }),
              store
            )
          )
        : Effect.runPromise(purgeTelegramRetentionEffect(store));
    ctx.waitUntil(job);
  },
};
