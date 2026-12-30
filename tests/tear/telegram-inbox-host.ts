import type { EffectDurableObject } from "@anomaly/tear-cloudflare";
import type { D1Database } from "@cloudflare/workers-types";
import { Context, Effect, Layer } from "effect";

import { TelegramApiError } from "../../src/features/telegram/client.ts";
import { markTelegramUpdateCompleted } from "../../src/features/telegram/delivery.server.ts";
import { withRequestBindings } from "../../src/shared/lib/db/request-bindings.server.ts";
import {
  TelegramInboxCore as TelegramInbox,
  createTelegramInboxBaseLayer as createTelegramInboxLayer,
  handleTelegramFetch,
  type Env,
} from "../../src/telegram-worker/inbox.ts";

export { TelegramInbox };

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT,
    title TEXT NOT NULL DEFAULT 'New conversation',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    deleted_at TEXT,
    metadata TEXT DEFAULT '{}' CHECK (json_valid(metadata)),
    channel TEXT NOT NULL DEFAULT 'web' CHECK (channel IN ('web', 'telegram')),
    external_identity_hash TEXT
  ) STRICT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS conversations_channel_external_identity_idx ON conversations (channel, external_identity_hash)`,
  `CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY NOT NULL,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    parent_id TEXT,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
    content TEXT NOT NULL,
    visible_content TEXT,
    client_message_id TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS telegram_updates (
    update_id INTEGER PRIMARY KEY NOT NULL,
    conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'completed', 'failed')),
    attempt_count INTEGER NOT NULL DEFAULT 1 CHECK (attempt_count > 0),
    identity_hash TEXT,
    envelope_key TEXT,
    error_code TEXT,
    received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    completed_at TEXT,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS rate_limit_windows (
    scope TEXT NOT NULL,
    identifier_hash TEXT NOT NULL,
    window_starts_at TEXT NOT NULL,
    request_count INTEGER NOT NULL DEFAULT 1 CHECK (request_count > 0),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (scope, identifier_hash, window_starts_at)
  ) STRICT`,
];

const initializedDbs = new WeakSet<object>();

async function ensureSchema(db: D1Database | undefined): Promise<void> {
  if (!db || initializedDbs.has(db)) return;
  await db.batch(SCHEMA_STATEMENTS.map((sql) => db.prepare(sql)));
  initializedDbs.add(db);
}

type TearTelegramEnv = Env & {
  TELEGRAM_SERVICE_URL?: string;
};

type TelegramInboxRuntimeHandle = {
  readonly instance: {
    fetch(request: Request): Promise<Response>;
    alarm(): Promise<void>;
  };
};

const TelegramInboxRuntime = Context.Service<TelegramInboxRuntimeHandle>(
  "@baeventos/tear/TelegramInboxRuntime"
);

export const telegramInboxDurableObject: EffectDurableObject<
  TelegramInboxRuntimeHandle,
  never,
  TearTelegramEnv
> = {
  layer: (tear, state, env) =>
    Layer.sync(TelegramInboxRuntime, () => ({
      instance: new TelegramInbox(
        state as never,
        env,
        async (item, itemEnv) => {
          const db = (itemEnv as TearTelegramEnv).DB as D1Database | undefined;
          await ensureSchema(db);
          return withRequestBindings(itemEnv, async () => {
            const telegramBase =
              (itemEnv as TearTelegramEnv).TELEGRAM_SERVICE_URL ??
              tear.urls.telegram ??
              "http://telegram.tear.test";
            const res = await globalThis.fetch(
              new URL("/bot/sendMessage", telegramBase).href,
              {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  updateId: item.updateId,
                  queueKey: item.payload.queueKey,
                  attempts: item.attempts,
                }),
              }
            );
            const payload = (await res.json().catch(() => ({}))) as {
              ok?: boolean;
              description?: string;
              error_code?: number;
              parameters?: { retry_after?: number };
            };
            if (!res.ok || payload.ok === false) {
              throw new TelegramApiError(
                payload.description ?? `HTTP ${res.status}`,
                payload.error_code ?? res.status,
                payload.parameters?.retry_after
              );
            }
            await markTelegramUpdateCompleted(
              item.updateId,
              item.payload.queueKey
            );
          });
        },
        (s, e) =>
          createTelegramInboxLayer(s, e).pipe(
            Layer.provideMerge(tear.runtime),
            Layer.provideMerge(tear.httpClient)
          )
      ),
    })),
  fetch: Effect.fnUntraced(function* (request: Request) {
    const { instance } = yield* TelegramInboxRuntime;
    return yield* Effect.tryPromise(() => instance.fetch(request));
  }),
  alarm: Effect.fnUntraced(function* () {
    const { instance } = yield* TelegramInboxRuntime;
    yield* Effect.tryPromise(() => instance.alarm());
  }),
};

export default {
  async fetch(request: Request, env: TearTelegramEnv): Promise<Response> {
    await ensureSchema(env.DB as D1Database | undefined);
    try {
      return await handleTelegramFetch(request, env);
    } catch (error) {
      return Response.json(
        { error: error instanceof Error ? error.message : String(error) },
        { status: 503 }
      );
    }
  },
};
