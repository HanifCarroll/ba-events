import { Clock, Data, Effect, Layer, Schema } from "effect";

import {
  createTelegramClient,
  TelegramApiError,
} from "#features/telegram/client.ts";
import { runTelegramHealthCheckEffect } from "#features/telegram/health.ts";
import { purgeTelegramRetentionEffect } from "#features/telegram/retention.ts";
import {
  parseTelegramTaskPayload,
  TelegramTaskPayloadSchema,
} from "#features/telegram/task-payload.ts";
import {
  defaultTelegramTurnDependencies,
  processTelegramTurnEffect,
  telegramTurnLayer,
  type TelegramTurnError,
} from "#features/telegram/turn.ts";
import { handleTelegramWebhookEffect } from "#features/telegram/webhook.server.ts";
import { isReadOnly } from "#shared/lib/db/read-only.ts";
import {
  requireRequestD1,
  withRequestBindings,
  withRequestBindingsEffect,
} from "#shared/lib/db/request-bindings.server.ts";
import {
  createDoManagedRuntime,
  DoContext,
  type DoStateLike,
} from "#shared/lib/effect/do-runtime.ts";
import {
  TelegramBotClient,
  TelegramClientEffectError,
} from "#shared/lib/effect/telegram.ts";
import {
  makeRequestLayer,
  type WorkerServices,
} from "#shared/lib/effect/worker-runtime.ts";

import { createInboxLifecycle } from "./inbox-lifecycle.ts";

const ITEM_PREFIX = "item:";
const SEEN_PREFIX = "seen:";

type DurableObjectStorageLike = {
  get<T>(key: string): Promise<T | undefined>;
  put: (
    ...args: [Record<string, unknown>] | [string, unknown]
  ) => Promise<void>;
  delete(key: string): Promise<boolean | void>;
  deleteAll?(): Promise<void>;
  getAlarm?(): Promise<number | null>;
  setAlarm(at: number): Promise<void>;
  list<T>(options?: { prefix?: string; limit?: number }): Promise<
    | Map<string, T>
    | {
        entries(): Iterator<[string, T]>;
        size: number;
      }
  >;
};
type DurableObjectStateLike = DoStateLike;
type DurableObjectNamespaceLike = {
  idFromName(name: string): unknown;
  get(id: unknown): {
    fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  };
};
type ScheduledControllerLike = { cron: string };
type ExecutionContextLike = { waitUntil(promise: Promise<unknown>): void };

export type Env = {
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

export const TELEGRAM_UPDATE_ID_RE = /^\d{1,20}$/;

function extractCorruptUpdateId(rawItem: unknown): string | null {
  if (!rawItem || typeof rawItem !== "object") return null;
  const rec = rawItem as Record<string, unknown>;
  const topId =
    typeof rec.updateId === "string" && TELEGRAM_UPDATE_ID_RE.test(rec.updateId)
      ? rec.updateId
      : null;
  const payload =
    rec.payload && typeof rec.payload === "object"
      ? (rec.payload as Record<string, unknown>)
      : null;
  const payloadId =
    payload &&
    typeof payload.updateId === "string" &&
    TELEGRAM_UPDATE_ID_RE.test(payload.updateId)
      ? payload.updateId
      : null;
  if (topId && payloadId) return topId === payloadId ? topId : null;
  return topId ?? payloadId;
}

const InboxItemSchema = Schema.Struct({
  updateId: Schema.String,
  payload: TelegramTaskPayloadSchema,
  attempts: Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
  /** Absent on legacy rows. Once durable, cleanup must not re-execute the turn. */
  phase: Schema.optionalKey(Schema.Literals(["pending", "acknowledging"])),
});
export type InboxItem = typeof InboxItemSchema.Type;

type InboxProcessor = (item: InboxItem, env: Env) => Promise<void>;

export type TelegramInboxServices =
  | DoContext
  | WorkerServices
  | TelegramBotClient;

export class TelegramInboxStorageError extends Data.TaggedError(
  "TelegramInboxStorageError"
)<{
  readonly operation: string;
  readonly message: string;
  readonly cause: unknown;
}> {}

export class TelegramInboxProcessorError extends Data.TaggedError(
  "TelegramInboxProcessorError"
)<{
  readonly message: string;
  readonly cause: unknown;
}> {}

export function boundedBackoffMs(attempt: number): number {
  return Math.min(2 ** attempt * 1_000, 30_000);
}

function retryAfterMs(error: unknown): number | null {
  let retryAfter: number | undefined;
  if (error instanceof TelegramApiError) {
    retryAfter = error.retryAfter;
  } else if (error instanceof TelegramClientEffectError) {
    retryAfter = error.retryAfter;
  } else if (
    error instanceof TelegramInboxProcessorError &&
    error.cause instanceof TelegramApiError
  ) {
    retryAfter = error.cause.retryAfter;
  } else if (
    error &&
    typeof error === "object" &&
    "cause" in error &&
    error.cause instanceof TelegramClientEffectError
  ) {
    retryAfter = error.cause.retryAfter;
  }
  if (
    retryAfter === undefined ||
    !Number.isFinite(retryAfter) ||
    retryAfter <= 0
  )
    return null;
  return Math.ceil(retryAfter * 1_000);
}

/**
 * Builds the Effect layer for a TelegramInbox Durable Object instance,
 * exported cleanly so @anomaly/tear-cloudflare can wire it in tests.
 */
export function createTelegramInboxLayer(
  state: DurableObjectStateLike,
  env: Partial<Env> = {}
): Layer.Layer<TelegramInboxServices> {
  const requestLayer = Layer.provideMerge(
    TelegramBotClient.layer(env.TELEGRAM_BOT_TOKEN ?? ""),
    makeRequestLayer(env)
  );
  return Layer.merge(DoContext.layer(state, env), requestLayer);
}

const processItemEffect = Effect.fn("TelegramInbox.processItem")(function* (
  item: InboxItem
) {
  const telegram = yield* TelegramBotClient;
  const ctx = yield* Effect.context<TelegramBotClient>();
  const runWith = Effect.runPromiseWith(ctx);
  yield* processTelegramTurnEffect(item.payload).pipe(
    Effect.provide(
      telegramTurnLayer({
        ...defaultTelegramTurnDependencies,
        sendMessage: (chatId, message, signal) =>
          runWith(
            telegram.sendMessage(
              chatId,
              message.text,
              message.replyMarkup,
              signal
            )
          ),
        sendTyping: (chatId, signal) =>
          runWith(telegram.sendChatAction(chatId, "typing", signal)),
        sendDraft: (chatId, draftId, text, signal) =>
          runWith(telegram.sendMessageDraft(chatId, draftId, text, signal)),
        answerCallback: (callbackId, text, signal) =>
          runWith(telegram.answerCallbackQuery(callbackId, text, signal)),
      })
    )
  );
});

const storageTry = <A>(operation: string, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) =>
      new TelegramInboxStorageError({
        operation,
        message: cause instanceof Error ? cause.message : String(cause),
        cause,
      }),
  });

const scheduleAlarmIfDue = (
  storage: DurableObjectStorageLike,
  now: number
): Effect.Effect<void, TelegramInboxStorageError> =>
  Effect.gen(function* () {
    const existing = storage.getAlarm
      ? yield* storageTry("getAlarm", () => storage.getAlarm!())
      : null;
    if (existing !== null && existing > now) return;
    yield* storageTry("setAlarm", () => storage.setAlarm(now));
  });

export class TelegramInbox {
  private readonly runtime: ReturnType<
    typeof createDoManagedRuntime<TelegramInboxServices, never>
  >;
  private enqueueTail: Promise<void> = Promise.resolve();
  private activeAlarm: Promise<void> | null = null;

  constructor(
    private readonly state: DurableObjectStateLike,
    private readonly env: Env,
    private readonly processor?: InboxProcessor,
    buildLayer: (
      doState: DoStateLike,
      doEnv: Env
    ) => Layer.Layer<TelegramInboxServices> = createTelegramInboxLayer
  ) {
    this.runtime = createDoManagedRuntime(this.state, this.env, (s, e) =>
      buildLayer(s, (e ?? {}) as Env)
    );
  }

  private runSerializedEnqueue<A>(operation: () => Promise<A>): Promise<A> {
    const next = this.enqueueTail.then(operation, operation);
    this.enqueueTail = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method !== "POST")
      return new Response("Method Not Allowed", { status: 405 });
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return new Response("Bad Request", { status: 400 });
    }
    const payload = parseTelegramTaskPayload(rawBody);
    if (!payload) return new Response("Bad Request", { status: 400 });
    const isAlarmActive = () => this.activeAlarm !== null;
    return this.runSerializedEnqueue(() =>
      this.runtime.runPromise(
        Effect.gen(function* () {
          const { storage: rawStorage } = yield* DoContext;
          const storage = rawStorage as DurableObjectStorageLike;
          if (
            yield* storageTry("getSeen", () =>
              storage.get(`${SEEN_PREFIX}${payload.updateId}`)
            )
          )
            return new Response(null, { status: 202 });
          const sequence =
            (yield* storageTry("getSequence", () =>
              storage.get<number>("sequence")
            )) ?? 0;
          const item: InboxItem = {
            updateId: payload.updateId,
            payload,
            attempts: 0,
          };
          const now = yield* Clock.currentTimeMillis;
          yield* storageTry("enqueue", () =>
            storage.put({
              sequence: sequence + 1,
              [`${ITEM_PREFIX}${String(sequence).padStart(16, "0")}`]: item,
              [`${SEEN_PREFIX}${payload.updateId}`]: true,
            })
          );
          // Do not overwrite an in-flight alarm (which schedules the next item or
          // backoff delay on completion) or an existing future retry_after alarm.
          if (!isAlarmActive()) {
            yield* scheduleAlarmIfDue(storage, now);
          }
          return new Response(null, { status: 202 });
        }).pipe(Effect.withSpan("TelegramInbox.fetch"), Effect.orDie)
      )
    );
  }

  async alarm(): Promise<void> {
    if (this.activeAlarm !== null) {
      return this.activeAlarm;
    }
    const processor = this.processor;
    const env = this.env;
    const serializeTail = (op: () => Promise<void>) =>
      this.runSerializedEnqueue(op);
    const clearActiveAlarm = (target: Promise<void>) => {
      if (this.activeAlarm === target) {
        this.activeAlarm = null;
      }
    };
    const run = withRequestBindings(env, () =>
      this.runtime.runPromise(
        withRequestBindingsEffect(
          env,
          Effect.gen(function* () {
            const { storage: rawStorage } = yield* DoContext;
            const storage = rawStorage as DurableObjectStorageLike;
            const items = yield* storageTry("listItems", () =>
              storage.list<InboxItem>({
                prefix: ITEM_PREFIX,
                limit: 1,
              })
            );
            const iterator =
              items instanceof Map ? items.entries() : items.entries();
            const entry = iterator.next().value as
              | [string, unknown]
              | undefined;
            if (!entry) return;
            const [key, rawItem] = entry;
            const decodedItem =
              Schema.decodeUnknownResult(InboxItemSchema)(rawItem);
            if (decodedItem._tag !== "Success") {
              yield* storageTry("deleteCorruptItem", () => storage.delete(key));
              const corruptUpdateId = extractCorruptUpdateId(rawItem);
              if (corruptUpdateId) {
                yield* storageTry("deleteCorruptSeen", () =>
                  storage.delete(`${SEEN_PREFIX}${corruptUpdateId}`)
                );
              }
              const now = yield* Clock.currentTimeMillis;
              yield* storageTry("finalizeCorruptAlarm", () =>
                serializeTail(async () => {
                  const remaining = await storage.list({
                    prefix: ITEM_PREFIX,
                    limit: 1,
                  });
                  if (remaining.size > 0) {
                    const existing = storage.getAlarm
                      ? await storage.getAlarm()
                      : null;
                    if (existing === null || existing <= now) {
                      await storage.setAlarm(now);
                    }
                  }
                  clearActiveAlarm(run);
                })
              );
              return;
            }
            const item = decodedItem.success;
            const seenKey = `${SEEN_PREFIX}${item.updateId}`;
            const lifecycle = createInboxLifecycle(item);
            if (lifecycle.getSnapshot().matches("processing")) {
              const processEffect: Effect.Effect<
                void,
                TelegramInboxProcessorError | TelegramTurnError,
                TelegramBotClient
              > = processor
                ? Effect.tryPromise({
                    try: () => processor(item, env),
                    catch: (cause) =>
                      new TelegramInboxProcessorError({
                        message:
                          cause instanceof Error
                            ? cause.message
                            : String(cause),
                        cause,
                      }),
                  })
                : processItemEffect(item);
              const result = yield* Effect.result(processEffect);
              if (result._tag === "Success") {
                lifecycle.send("PROCESSED");
                // Record completion before cleanup. Restarted alarms only acknowledge it.
                yield* storageTry("putAck", () =>
                  storage.put(key, { ...item, phase: "acknowledging" })
                );
              } else {
                const error = result.failure;
                // A failed completion write has an uncertain result; let the platform retry
                // and read durable state before deciding whether processing is necessary.
                if (lifecycle.getSnapshot().matches("acknowledging")) {
                  return yield* error;
                }
                const failed = lifecycle.send("FAILED");
                if (failed.matches("retry_wait")) {
                  yield* storageTry("putRetry", () =>
                    storage.put(key, {
                      ...item,
                      attempts: failed.context.attempts,
                    })
                  );
                  const delay =
                    retryAfterMs(error) ?? boundedBackoffMs(item.attempts);
                  const now = yield* Clock.currentTimeMillis;
                  yield* storageTry("setRetryAlarm", () =>
                    storage.setAlarm(now + delay)
                  );
                  return;
                }
              }
            }
            yield* storageTry("deleteItem", () => storage.delete(key));
            yield* storageTry("deleteSeen", () => storage.delete(seenKey));
            lifecycle.send("ACKNOWLEDGED");
            const now = yield* Clock.currentTimeMillis;
            yield* storageTry("finalizeAlarm", () =>
              serializeTail(async () => {
                const remaining = await storage.list({
                  prefix: ITEM_PREFIX,
                  limit: 1,
                });
                if (remaining.size > 0) {
                  const existing = storage.getAlarm
                    ? await storage.getAlarm()
                    : null;
                  if (existing === null || existing <= now) {
                    await storage.setAlarm(now);
                  }
                }
                clearActiveAlarm(run);
              })
            );
          }).pipe(Effect.withSpan("TelegramInbox.alarm"), Effect.orDie)
        )
      )
    ).finally(() => {
      clearActiveAlarm(run);
    });
    this.activeAlarm = run;
    return run;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== "/api/telegram")
      return new Response("Not Found", { status: 404 });
    // Telegram keeps the update and retries it, so messages sent during the cutover window are answered after it.
    if (isReadOnly(env))
      return new Response("Read-only", {
        status: 503,
        headers: { "Retry-After": "600" },
      });
    return withRequestBindings(env, () =>
      Effect.runPromise(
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
        }).pipe(Effect.provide(makeRequestLayer(env)))
      )
    );
  },
  async scheduled(
    controller: ScheduledControllerLike,
    env: Env,
    _ctx: ExecutionContextLike
  ): Promise<void> {
    if (isReadOnly(env)) return;
    await withRequestBindings(env, () => {
      const store = requireRequestD1();
      const requestLayer = makeRequestLayer(env);
      return controller.cron === "0 * * * *"
        ? Effect.runPromise(
            Effect.gen(function* () {
              const client = createTelegramClient({
                token: env.TELEGRAM_BOT_TOKEN,
              });
              const now = yield* Clock.currentTimeMillis;
              yield* runTelegramHealthCheckEffect(client, store, new Date(now));
            }).pipe(Effect.provide(requestLayer))
          )
        : Effect.runPromise(
            purgeTelegramRetentionEffect(store).pipe(
              Effect.provide(requestLayer)
            )
          );
    });
  },
};
