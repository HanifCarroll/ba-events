import type { D1Database } from "@cloudflare/workers-types";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { createBaEventosWebHandler } from "#effect-ui/server/BaEventosServerLive.ts";
import {
  checkApiRateLimit,
  checkRateLimit,
  RateLimitUnavailableError,
} from "#features/auth/api/rate-limit.server.ts";
import { EXTERNAL_CHANNEL } from "#features/chat/api/channels.ts";
import {
  getOrCreateExternalConversation,
  insertExternalConversationMessage,
} from "#features/chat/api/external-conversations.server.ts";
import {
  GUEST_DEBUG_TRANSCRIPT_MAX_BYTES,
  persistGuestChatDebug,
  recordGuestRequestStarted,
  recordGuestRequestTerminal,
  type GuestDebugAssistantMessage,
} from "#features/chat/api/guest-debug.server.ts";
import {
  attachTelegramUpdateConversation,
  claimTelegramUpdate,
  getTelegramUpdateEnvelopeKey,
  markTelegramUpdateCompleted,
  markTelegramUpdateFailed,
  redactTelegramIdentityClaims,
} from "#features/telegram/delivery.server.ts";
import { countStaleTelegramFailures } from "#features/telegram/health.ts";
import { purgeTelegramRetention } from "#features/telegram/retention.ts";

import { freshD1 } from "../../../../tests/support/d1.ts";
import { purgeGuestLifecycleRetention } from "../../../jobs-worker/guest-lifecycle-retention.ts";
import { checkRateLimitD1 } from "./rate-limit-d1.server.ts";
import { bindTestRequestBindings } from "./request-bindings.server.ts";

let db: D1Database;
let dispose: () => Promise<void>;
beforeAll(async () => {
  ({ db, dispose } = await freshD1());
}, 60_000);
afterAll(async () => {
  await dispose();
});
beforeEach(() => bindTestRequestBindings({ DB: db }));
afterEach(() => {
  bindTestRequestBindings(undefined);
  vi.restoreAllMocks();
});

const count = (sql: string, ...values: unknown[]) =>
  db
    .prepare(`SELECT count(*) AS n FROM ${sql}`)
    .bind(...values)
    .first<number>("n");

describe("check_rate_limit on D1", () => {
  it("allows exactly the limit within one window, then the next window starts over", async () => {
    const start = Date.UTC(2026, 10, 16, 12, 0, 0);
    const results = [];
    for (let i = 0; i < 11; i++)
      results.push(
        await checkRateLimitD1(db, "t1", "h", 10, 60, start + i * 1000)
      );
    expect(results.map((r) => r.success)).toEqual([
      ...new Array(10).fill(true),
      false,
    ]);
    expect(results.at(-1)).toMatchObject({
      remaining: 0,
      reset: start + 60_000,
      request_count: 11,
    });
    expect(
      await checkRateLimitD1(db, "t1", "h", 10, 60, start + 60_000)
    ).toMatchObject({ success: true, request_count: 1 });
  });

  it("race: concurrent requests are each counted once", async () => {
    const now = Date.UTC(2026, 10, 16, 13, 0, 0);
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        checkRateLimitD1(db, "t2", "h", 10, 60, now)
      )
    );
    expect(results.map((r) => r.request_count).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 1)
    );
    expect(results.filter((r) => r.success)).toHaveLength(10);
  });

  it("deletes windows untouched for 7 days", async () => {
    const now = Date.UTC(2026, 10, 16, 14, 0, 0);
    await checkRateLimitD1(
      db,
      "t3",
      "old",
      10,
      60,
      now - 8 * 24 * 60 * 60 * 1000
    );
    await checkRateLimitD1(db, "t3", "new", 10, 60, now);
    expect(await count("rate_limit_windows WHERE scope = 't3'")).toBe(1);
  });

  it("keeps 50 an hour for chat and 10 a minute for the API, hashing the identifier", async () => {
    // Keep each burst in one rate-limit window without changing the real D1 request timers.
    vi.spyOn(Date, "now").mockReturnValue(Date.UTC(2026, 10, 16, 15, 0, 30));
    for (let i = 0; i < 50; i++)
      expect((await checkRateLimit("203.0.113.9")).success).toBe(true);
    expect((await checkRateLimit("203.0.113.9")).success).toBe(false);
    for (let i = 0; i < 10; i++)
      expect((await checkApiRateLimit("203.0.113.9")).success).toBe(true);
    expect((await checkApiRateLimit("203.0.113.9")).success).toBe(false);
    const rows = await db
      .prepare(
        "SELECT scope, identifier_hash, window_starts_at FROM rate_limit_windows WHERE scope IN ('chat', 'public_api')"
      )
      .all<{
        scope: string;
        identifier_hash: string;
        window_starts_at: string;
      }>();
    expect(rows.results.map((row) => row.scope).sort()).toEqual([
      "chat",
      "public_api",
    ]);
    expect(
      rows.results.every((row) => /^[0-9a-f]{64}$/.test(row.identifier_hash))
    ).toBe(true);
    expect(
      rows.results.find((row) => row.scope === "chat")!.window_starts_at
    ).toMatch(/T\d\d:00:00\.000Z$/);
  });

  it("fails closed when D1 is unavailable", async () => {
    bindTestRequestBindings({
      DB: {
        prepare: () => {
          throw new Error("private detail");
        },
        batch: async () => [],
      },
    });
    const error = await checkRateLimit("203.0.113.10").catch((cause) => cause);
    expect(error).toBeInstanceOf(RateLimitUnavailableError);
    expect(error.message).not.toContain("private detail");
  });
});

describe("guest lifecycle and debug rows on D1", () => {
  it("records start then terminal state, keeping started_at, and upserts the transcript", async () => {
    await recordGuestRequestStarted({
      requestId: "r1",
      conversationId: "guest-1",
    });
    const started = await db
      .prepare("SELECT * FROM guest_request_lifecycle WHERE request_id = ?")
      .bind("r1")
      .first<{ started_at: string; status: string }>();
    expect(started?.status).toBe("started");
    await recordGuestRequestTerminal({
      requestId: "r1",
      conversationId: "guest-1",
      status: "completed_with_fallback",
      providerRequestId: "p1",
    });
    await recordGuestRequestTerminal({
      requestId: "r2",
      conversationId: null,
      status: "errored",
      errorType: "runtime_interruption",
    });
    const rows = await db
      .prepare("SELECT * FROM guest_request_lifecycle ORDER BY request_id")
      .all<Record<string, unknown>>();
    expect(rows.results).toMatchObject([
      {
        request_id: "r1",
        status: "completed_with_fallback",
        started_at: started!.started_at,
        provider_request_id: "p1",
      },
      {
        request_id: "r2",
        status: "errored",
        error_type: "runtime_interruption",
        conversation_id: null,
      },
    ]);
    expect(rows.results.every((row) => typeof row.ended_at === "string")).toBe(
      true
    );

    await persistGuestChatDebug({
      conversationId: "guest-1",
      locale: "es",
      ip: "203.0.113.1",
      messages: [{ id: "m1", role: "user" }],
      lastUserText: "hola",
    });
    await persistGuestChatDebug({
      conversationId: "guest-1",
      locale: "es",
      ip: "203.0.113.1",
      messages: [
        { id: "m1", role: "user" },
        { id: "m2", role: "user" },
      ],
      lastUserText: "chau",
    });
    const debug = await db
      .prepare(
        "SELECT messages, last_user_text FROM guest_chat_debug WHERE conversation_id = ?"
      )
      .bind("guest-1")
      .first<{ messages: string; last_user_text: string }>();
    expect(JSON.parse(debug!.messages).messages).toHaveLength(2);
    expect(debug!.last_user_text).toBe("chau");
  });

  it("retains per-turn server traces across transient-free snapshots, including a late write", async () => {
    const persist = (input: {
      messages: unknown;
      assistant?: GuestDebugAssistantMessage;
      lastUserText: string;
    }) =>
      persistGuestChatDebug({
        conversationId: "trace-retention",
        locale: "en",
        ip: "203.0.113.1",
        ...input,
      });
    const assistant = (id: string) => ({
      id,
      role: "assistant" as const,
      parts: [{ type: "data-response" as const, data: { requestId: id } }],
    });
    const first = assistant("first-request");
    const second = assistant("second-request");
    const history = [
      { ...first, id: "browser-id", executionTrace: ["client supplied"] },
    ];
    const secondResponse: GuestDebugAssistantMessage = {
      ...second,
      executionTrace: [
        {
          stepIndex: 1,
          stepType: "tool-result",
          text: "",
          finishReason: "stop",
          toolCalls: [],
          toolResults: [],
        },
      ],
    };
    // Simulate finishing the next request before the first one's debug write completes.
    await persist({
      messages: history,
      assistant: secondResponse,
      lastUserText: "second question",
    });
    await persist({
      messages: [],
      assistant: {
        ...first,
        executionTrace: [
          {
            stepIndex: 0,
            stepType: "initial",
            text: "",
            finishReason: "tool-calls",
            toolCalls: [],
            toolResults: [],
          },
        ],
      },
      lastUserText: "first question",
    });
    const row = await db
      .prepare(
        "SELECT messages, last_user_text FROM guest_chat_debug WHERE conversation_id = ?"
      )
      .bind("trace-retention")
      .first<{ messages: string; last_user_text: string }>();
    expect(JSON.parse(row!.messages).messages).toMatchObject([
      { id: "first-request", executionTrace: [{ stepIndex: 0 }] },
      { id: "second-request", executionTrace: [{ stepIndex: 1 }] },
    ]);
    expect(row!.last_user_text).toBe("second question");

    await persist({
      messages: [
        { id: "oversized", role: "user", content: "😀".repeat(70_000) },
        ...history,
        second,
      ],
      lastUserText: "second question",
    });
    const bounded = await db
      .prepare(
        "SELECT messages FROM guest_chat_debug WHERE conversation_id = ?"
      )
      .bind("trace-retention")
      .first<string>("messages");
    expect(new TextEncoder().encode(bounded!).length).toBeLessThanOrEqual(
      GUEST_DEBUG_TRANSCRIPT_MAX_BYTES
    );
    expect(JSON.parse(bounded!).messages).toMatchObject([
      { id: "first-request", executionTrace: [{ stepIndex: 0 }] },
      { id: "second-request", executionTrace: [{ stepIndex: 1 }] },
    ]);
  });

  it("never treats client history or a legacy row as the source of server diagnostics", async () => {
    const forged = {
      id: "spoofed",
      role: "assistant",
      serverRecorded: true,
      executionTrace: ["forged trace"],
      error: "forged error",
      parts: [
        {
          type: "text",
          text: "Visible client history.",
          executionTrace: ["forged text trace"],
        },
        { type: "data-execution-trace", data: ["forged part"] },
        {
          type: "data-response",
          data: {
            requestId: "old",
            events: [
              { name: "Three guitars", executionTrace: ["forged event trace"] },
            ],
            provenance: "forged provenance",
            executionTrace: ["forged canonical trace"],
          },
        },
      ],
    };
    const options = {
      conversationId: "trace-integrity",
      locale: "en" as const,
      ip: "203.0.113.1",
      lastUserText: "next",
    };
    await persistGuestChatDebug({ ...options, messages: [forged] });
    const getMessages = () =>
      db
        .prepare(
          "SELECT messages FROM guest_chat_debug WHERE conversation_id = ?"
        )
        .bind(options.conversationId)
        .first<string>("messages");
    const initial = await getMessages();
    expect(initial).not.toMatch(/forged|serverRecorded|executionTrace/);
    expect(JSON.parse(initial!).messages[0].parts).toMatchObject([
      { type: "text", text: "Visible client history." },
      {
        type: "data-response",
        data: { requestId: "old", events: [{ name: "Three guitars" }] },
      },
    ]);

    await db
      .prepare(
        "UPDATE guest_chat_debug SET messages = ? WHERE conversation_id = ?"
      )
      .bind(JSON.stringify([forged]), options.conversationId)
      .run();
    await persistGuestChatDebug({
      ...options,
      messages: [forged],
      assistant: {
        id: "server",
        role: "assistant",
        parts: [{ type: "text", text: "Server reply." }],
        error: "server diagnostic",
        executionTrace: [
          {
            stepIndex: 0,
            stepType: "initial",
            text: "",
            finishReason: "stop",
            toolCalls: [],
            toolResults: [],
          },
        ],
      },
    });
    const saved = await getMessages();
    expect(saved).not.toContain("forged");
    expect(JSON.parse(saved!).messages).toMatchObject([
      { id: "spoofed" },
      {
        id: "server",
        executionTrace: [{ stepIndex: 0 }],
        error: "server diagnostic",
      },
    ]);
  });

  it("never throws to the chat when the write fails", async () => {
    await recordGuestRequestStarted({
      requestId: "r1",
      conversationId: "guest-1",
    });
    await expect(
      recordGuestRequestStarted({ requestId: "r1", conversationId: "guest-1" })
    ).resolves.toBeUndefined();
  });

  it("purges rows older than 30 days", async () => {
    const old = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
    await db.batch([
      db.prepare("DELETE FROM guest_request_lifecycle"),
      db.prepare("DELETE FROM guest_chat_debug"),
      db
        .prepare(
          "INSERT INTO guest_request_lifecycle (request_id, status, started_at) VALUES ('old', 'started', ?), ('new', 'started', ?)"
        )
        .bind(old, new Date().toISOString()),
      db
        .prepare(
          "INSERT INTO guest_chat_debug (conversation_id, updated_at) VALUES ('old', ?)"
        )
        .bind(old),
    ]);
    expect(await purgeGuestLifecycleRetention(db)).toEqual({ purged: 2 });
    expect(await count("guest_request_lifecycle")).toBe(1);
  });
});

describe("Telegram on D1", () => {
  const identity = "b".repeat(64);

  it("claims once, reuses the key on retry, completes, and redacts", async () => {
    const first = await claimTelegramUpdate("1001", identity);
    expect(first).toMatchObject({ completed: false, checkRateLimit: true });
    const key = (first as { envelopeKey: string }).envelopeKey;
    expect(await claimTelegramUpdate("1001", identity)).toEqual({
      completed: false,
      envelopeKey: key,
      checkRateLimit: false,
    });
    await markTelegramUpdateFailed("1001", "provider_failed");
    expect(await claimTelegramUpdate("1001", identity)).toEqual({
      completed: false,
      envelopeKey: key,
      checkRateLimit: true,
    });
    await expect(claimTelegramUpdate("1001", "c".repeat(64))).rejects.toThrow(
      "identity mismatch"
    );

    const conversation = await getOrCreateExternalConversation({
      channel: "telegram",
      externalIdentityHash: identity,
    });
    await attachTelegramUpdateConversation("1001", identity, conversation.id);
    expect(await getTelegramUpdateEnvelopeKey("1001")).toBe(key);
    await markTelegramUpdateCompleted("1001", conversation.id);
    expect(await getTelegramUpdateEnvelopeKey("1001")).toBeNull();
    expect(await claimTelegramUpdate("1001", identity)).toEqual({
      completed: true,
    });
    await expect(
      attachTelegramUpdateConversation("1001", identity, conversation.id)
    ).rejects.toThrow();

    await claimTelegramUpdate("1002", identity);
    await redactTelegramIdentityClaims(identity);
    const redacted = await db
      .prepare("SELECT * FROM telegram_updates WHERE update_id = 1002")
      .first<Record<string, unknown>>();
    expect(redacted).toMatchObject({
      status: "completed",
      identity_hash: null,
      envelope_key: null,
      error_code: "identity_redacted",
    });
  });

  it("race: concurrent claims of one update hand out one envelope key", async () => {
    const claims = await Promise.all([
      claimTelegramUpdate("2001", identity),
      claimTelegramUpdate("2001", identity),
    ]);
    const keys = claims.map(
      (claim) => (claim as { envelopeKey: string }).envelopeKey
    );
    expect(keys[0]).toBe(keys[1]);
    expect(
      claims.filter(
        (claim) => (claim as { checkRateLimit: boolean }).checkRateLimit
      )
    ).toHaveLength(1);
  });

  it("purges expired conversations before claims in one transaction and keeps web and cutoff rows", async () => {
    const now = new Date("2026-11-01T00:00:00.000Z");
    const cutoff = "2026-10-02T00:00:00.000Z";
    const old = "2026-10-01T23:59:59.999Z";
    const channel = EXTERNAL_CHANNEL.telegram;
    await db.batch([
      db.prepare("DELETE FROM telegram_updates"),
      db
        .prepare(`INSERT INTO conversations (id, channel, external_identity_hash, created_at)
				VALUES ('t-old', ?, ?, ?), ('t-cutoff', ?, ?, ?), ('web-old', 'web', NULL, ?)`)
        .bind(
          channel,
          "d".repeat(64),
          old,
          channel,
          "e".repeat(64),
          cutoff,
          old
        ),
      db
        .prepare(`INSERT INTO telegram_updates (update_id, conversation_id, status, identity_hash, envelope_key, received_at, updated_at, error_code)
				VALUES (3001, 't-old', 'failed', ?, ?, ?, ?, 'block_retention'), (3002, 't-old', 'completed', ?, NULL, ?, ?, NULL)`)
        .bind(
          identity,
          `${"A".repeat(43)}=`,
          old,
          old,
          identity,
          cutoff,
          cutoff
        ),
    ]);
    await insertExternalConversationMessage({
      channel,
      conversationId: "t-old",
      clientMessageId: "retention:1",
      role: "user",
      content: "hola",
    });
    // Reject claim deletion unless the earlier conversation purge has already cleared its foreign key.
    // The explicit error flag also lets us verify rollback when the second statement fails.
    await db
      .prepare(`CREATE TRIGGER check_retention_order BEFORE DELETE ON telegram_updates
			WHEN OLD.update_id = 3001 AND (OLD.conversation_id IS NOT NULL OR OLD.error_code = 'block_retention')
			BEGIN SELECT RAISE(ABORT, 'claims must be removed after conversations'); END`)
      .run();
    try {
      expect(await countStaleTelegramFailures(db, now)).toBe(1);
      await expect(purgeTelegramRetention(db, now)).rejects.toThrow(
        "Telegram retention failed"
      );
      expect(await count("conversations WHERE id = 't-old'")).toBe(1);
      expect(await count("messages WHERE conversation_id = 't-old'")).toBe(1);
      expect(
        await db
          .prepare(
            "SELECT conversation_id FROM telegram_updates WHERE update_id = 3001"
          )
          .first()
      ).toEqual({ conversation_id: "t-old" });

      await db
        .prepare(
          "UPDATE telegram_updates SET error_code = NULL WHERE update_id = 3001"
        )
        .run();
      expect(await purgeTelegramRetention(db, now)).toEqual({
        conversations: 1,
        updates: 1,
      });
      expect(await count("conversations WHERE id = 't-old'")).toBe(0);
      expect(
        await count("conversations WHERE id IN ('t-cutoff', 'web-old')")
      ).toBe(2);
      expect(await count("messages WHERE conversation_id = 't-old'")).toBe(0);
      expect(
        await db
          .prepare("SELECT update_id, conversation_id FROM telegram_updates")
          .all()
          .then((result) => result.results)
      ).toEqual([{ update_id: 3002, conversation_id: null }]);
      expect(await countStaleTelegramFailures(db, now)).toBe(0);
    } finally {
      await db.prepare("DROP TRIGGER check_retention_order").run();
    }
  });
});

describe("/api/feedback on D1", () => {
  const ALICE = "00000000-0000-4000-8000-00000000000a";
  const postFeedback = async (
    userId: string | null,
    body: unknown,
    database: D1Database | undefined = db
  ) => {
    const webApp = createBaEventosWebHandler({
      env: { DB: database },
      sessionOverride: () =>
        userId
          ? {
              id: userId,
              name: "Alice",
              email: "alice@example.test",
              image: null,
              locale: "es" as const,
              isAdmin: false,
            }
          : null,
    });
    try {
      return await webApp.handler(
        new Request("https://baeventos.com/api/feedback", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "cf-connecting-ip": `198.51.100.${Math.floor(Math.random() * 250)}`,
          },
          body: JSON.stringify(body),
        })
      );
    } finally {
      await webApp.dispose();
    }
  };

  it("stores feedback with the session user, never an id from the body", async () => {
    await db.batch([
      db.prepare("DELETE FROM product_feedback"),
      db.prepare("DELETE FROM profiles"),
      db
        .prepare(
          "INSERT INTO profiles (id, email) VALUES (?, 'alice@example.test')"
        )
        .bind(ALICE),
    ]);
    expect(
      (
        await postFeedback(ALICE, {
          message: " Great app ",
          user_id: "someone-else",
        })
      ).status
    ).toBe(200);
    expect((await postFeedback(null, { message: "Anonymous" })).status).toBe(
      200
    );
    expect((await postFeedback(null, { message: "" })).status).toBe(400);
    const rows = await db
      .prepare("SELECT user_id, message FROM product_feedback ORDER BY message")
      .all();
    expect(rows.results).toEqual([
      { user_id: null, message: "Anonymous" },
      { user_id: ALICE, message: "Great app" },
    ]);
  });

  it("returns 503 when the rate limiter is unavailable", async () => {
    const brokenDb = {
      prepare: () => {
        throw new Error("down");
      },
      batch: async () => [],
    };
    expect(
      (
        await postFeedback(
          null,
          { message: "x" },
          brokenDb as unknown as D1Database
        )
      ).status
    ).toBe(503);
  });
});
