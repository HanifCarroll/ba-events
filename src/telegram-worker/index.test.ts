import type { D1Database } from "@cloudflare/workers-types";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { TelegramApiError } from "#features/telegram/client.ts";
import { searchVenuesByName } from "#shared/lib/db/client.server.ts";
import { bindTestRequestBindings } from "#shared/lib/db/request-bindings.server.ts";

import { freshD1 } from "../../tests/support/d1.ts";
import worker, {
  TelegramInbox,
  boundedBackoffMs,
  type InboxItem,
} from "./index.ts";

function storage() {
  const values = new Map<string, unknown>();
  return {
    values,
    async get<T>(key: string) {
      return values.get(key) as T | undefined;
    },
    async put(...args: [Record<string, unknown>] | [string, unknown]) {
      if (typeof args[0] === "string") values.set(args[0], args[1]);
      else
        for (const [key, item] of Object.entries(args[0]))
          values.set(key, item);
    },
    async getAlarm() {
      return (values.get("alarm") as number | undefined) ?? null;
    },
    async setAlarm(at: number) {
      values.set("alarm", at);
    },
    async delete(key: string) {
      values.delete(key);
    },
    async list<T>({ prefix, limit }: { prefix?: string; limit?: number } = {}) {
      const entries = [...values.entries()]
        .filter(([key]) => !prefix || key.startsWith(prefix))
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(0, limit ?? Infinity) as [string, T][];
      return {
        entries: () => entries[Symbol.iterator](),
        size: entries.length,
      };
    },
  };
}

const payload = (updateId: string) => ({
  updateId,
  queueKey: "00000000-0000-4000-8000-000000000001",
  sealedEnvelope: `opaque-${updateId}`,
});

async function enqueue(inbox: TelegramInbox, updateId: string) {
  await inbox.fetch(
    new Request("https://telegram-inbox", {
      method: "POST",
      body: JSON.stringify(payload(updateId)),
    })
  );
}

describe("Telegram inbox worker", () => {
  it("uses bounded exponential backoff", () => {
    expect(boundedBackoffMs(0)).toBe(1_000);
    expect(boundedBackoffMs(5)).toBe(30_000);
  });

  it("persists opaque payloads with a plain record and deduplicates by update id", async () => {
    const fakeStorage = storage();
    const inbox = new TelegramInbox(
      { storage: fakeStorage },
      {} as never,
      viProcessor()
    );
    await enqueue(inbox, "42");
    await enqueue(inbox, "42");
    expect(
      [...fakeStorage.values.keys()].filter((key) => key.startsWith("item:"))
    ).toHaveLength(1);
    expect(fakeStorage.values.get("item:0000000000000000")).toMatchObject({
      payload: payload("42"),
      attempts: 0,
    });
  });

  it("processes only the ordered head and cleans seen state after success", async () => {
    const fakeStorage = storage();
    const processed: string[] = [];
    const inbox = new TelegramInbox(
      { storage: fakeStorage },
      {} as never,
      async (item) => {
        processed.push(item.updateId);
      }
    );
    await enqueue(inbox, "1");
    await enqueue(inbox, "2");
    await inbox.alarm();
    expect(processed).toEqual(["1"]);
    expect(fakeStorage.values.has("seen:1")).toBe(false);
    expect(fakeStorage.values.has("item:0000000000000001")).toBe(true);
    await inbox.alarm();
    expect(processed).toEqual(["1", "2"]);
    expect(fakeStorage.values.has("seen:2")).toBe(false);
  });

  it("reschedules ordinary failures with exponential backoff", async () => {
    const fakeStorage = storage();
    const inbox = new TelegramInbox(
      { storage: fakeStorage },
      {} as never,
      viProcessor(new Error("offline"))
    );
    await enqueue(inbox, "3");
    const before = Date.now();
    await inbox.alarm();
    expect(fakeStorage.values.get("item:0000000000000000")).toMatchObject({
      attempts: 1,
    });
    expect(fakeStorage.values.get("alarm") as number).toBeGreaterThanOrEqual(
      before + 1_000
    );
  });

  it("resumes acknowledgement after cleanup failure without processing the turn again", async () => {
    const fakeStorage = storage();
    const originalDelete = fakeStorage.delete;
    let failCleanup = true;
    fakeStorage.delete = async (key) => {
      if (key.startsWith("item:") && failCleanup) {
        failCleanup = false;
        throw new Error("storage unavailable");
      }
      await originalDelete(key);
    };
    let calls = 0;
    const inbox = new TelegramInbox(
      { storage: fakeStorage },
      {} as never,
      async () => {
        calls++;
      }
    );
    await enqueue(inbox, "7");
    await expect(inbox.alarm()).rejects.toThrow("storage unavailable");
    expect(fakeStorage.values.get("item:0000000000000000")).toMatchObject({
      phase: "acknowledging",
    });
    const restarted = new TelegramInbox(
      { storage: fakeStorage },
      {} as never,
      async () => {
        calls++;
      }
    );
    await restarted.alarm();
    expect(calls).toBe(1);
    expect(fakeStorage.values.has("seen:7")).toBe(false);
  });

  it("uses the full positive Telegram retry_after for scheduling", async () => {
    const fakeStorage = storage();
    const inbox = new TelegramInbox(
      { storage: fakeStorage },
      {} as never,
      viProcessor(new TelegramApiError("rate limited", 429, 75))
    );
    await enqueue(inbox, "4");
    const before = Date.now();
    await inbox.alarm();
    expect(fakeStorage.values.get("alarm") as number).toBeGreaterThanOrEqual(
      before + 75_000
    );
  });

  it("attempts exactly three times, cleans terminal state, then progresses", async () => {
    const fakeStorage = storage();
    const processed: string[] = [];
    const inbox = new TelegramInbox(
      { storage: fakeStorage },
      {} as never,
      async (item) => {
        processed.push(item.updateId);
        if (item.updateId === "5") throw new Error("permanent");
      }
    );
    await enqueue(inbox, "5");
    await enqueue(inbox, "6");
    await inbox.alarm();
    await inbox.alarm();
    await inbox.alarm();
    expect(processed).toEqual(["5", "5", "5"]);
    expect(fakeStorage.values.has("seen:5")).toBe(false);
    expect(fakeStorage.values.has("item:0000000000000000")).toBe(false);
    await inbox.alarm();
    expect(processed).toEqual(["5", "5", "5", "6"]);
  });

  it("preserves a later retry_after alarm when another webhook arrives", async () => {
    const fakeStorage = storage();
    let failFirst = true;
    const processed: string[] = [];
    const inbox = new TelegramInbox(
      { storage: fakeStorage },
      {} as never,
      async (item) => {
        processed.push(item.updateId);
        if (failFirst) {
          failFirst = false;
          throw new TelegramApiError("Too Many Requests", 429, 30);
        }
      }
    );
    await enqueue(inbox, "10");
    fakeStorage.values.delete("alarm");
    const before = Date.now();
    await inbox.alarm();
    const retryAlarm = fakeStorage.values.get("alarm") as number;
    expect(retryAlarm).toBeGreaterThanOrEqual(before + 30_000);

    await enqueue(inbox, "11");
    expect(fakeStorage.values.get("alarm")).toBe(retryAlarm);
    expect(processed).toEqual(["10"]);
  });

  it("coalesces concurrent alarms and avoids duplicate processing when webhooks overlap", async () => {
    const fakeStorage = storage();
    const processed: string[] = [];
    let releaseFirst!: () => void;
    const firstInFlight = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const inbox = new TelegramInbox(
      { storage: fakeStorage },
      {} as never,
      async (item) => {
        processed.push(item.updateId);
        if (item.updateId === "20") {
          await firstInFlight;
        }
      }
    );

    await enqueue(inbox, "20");
    fakeStorage.values.delete("alarm");
    const firstAlarm = inbox.alarm();
    const concurrentAlarm = inbox.alarm();
    await Promise.all([enqueue(inbox, "21"), enqueue(inbox, "22")]);
    expect(fakeStorage.values.get("alarm")).toBeUndefined();
    expect(processed).toEqual(["20"]);

    releaseFirst();
    await Promise.all([firstAlarm, concurrentAlarm]);
    expect(processed).toEqual(["20"]);
    expect(typeof fakeStorage.values.get("alarm")).toBe("number");

    fakeStorage.values.delete("alarm");
    await inbox.alarm();
    fakeStorage.values.delete("alarm");
    await inbox.alarm();
    expect(processed).toEqual(["20", "21", "22"]);
  });

  it("clears both the corrupt queue entry and its matching seen marker so the next item and a redelivery succeed", async () => {
    const fakeStorage = storage();
    const processed: string[] = [];
    const inbox = new TelegramInbox(
      { storage: fakeStorage },
      {} as never,
      async (item) => {
        processed.push(item.updateId);
      }
    );
    await fakeStorage.put({
      sequence: 1,
      "item:0000000000000000": {
        updateId: "50",
        payload: { updateId: "50", broken: true },
        attempts: -1,
      },
      "seen:50": true,
    });
    await enqueue(inbox, "51");

    fakeStorage.values.delete("alarm");
    await inbox.alarm();
    expect(fakeStorage.values.has("item:0000000000000000")).toBe(false);
    expect(fakeStorage.values.has("seen:50")).toBe(false);
    expect(typeof fakeStorage.values.get("alarm")).toBe("number");

    fakeStorage.values.delete("alarm");
    await inbox.alarm();
    expect(processed).toEqual(["51"]);

    await enqueue(inbox, "50");
    fakeStorage.values.delete("alarm");
    await inbox.alarm();
    expect(processed).toEqual(["51", "50"]);
  });
});

function viProcessor(error?: Error) {
  return async (_item: InboxItem) => {
    if (error) throw error;
  };
}

describe("Telegram inbox on a DB-bound Worker", () => {
  let db: D1Database;
  let dispose: () => Promise<void>;
  beforeAll(async () => {
    ({ db, dispose } = await freshD1());
  }, 60_000);
  afterAll(async () => {
    bindTestRequestBindings(undefined);
    await dispose();
  });

  it("the alarm supplies the D1 binding to the shared search readers", async () => {
    await db
      .prepare(
        "INSERT INTO venues (id, name) VALUES ('00000000-0000-4000-8000-0000000000aa', 'Teatro Colón')"
      )
      .run();
    bindTestRequestBindings(undefined);
    let found: string[] = [];
    const inbox = new TelegramInbox(
      { storage: storage() },
      { DB: db } as never,
      async () => {
        found = (await searchVenuesByName("colón")).map((venue) => venue.name);
      }
    );
    await enqueue(inbox, "77");
    await inbox.alarm();
    expect(found).toEqual(["Teatro Colón"]);
  });
});

describe("DB_READ_ONLY on the Telegram Worker", () => {
  it("asks Telegram to retry webhooks later and runs no cron work during the cutover freeze", async () => {
    const env = { DB_READ_ONLY: "1" } as unknown as Parameters<
      typeof worker.fetch
    >[1];
    const response = await worker.fetch(
      new Request("https://telegram.example/api/telegram", {
        method: "POST",
        body: "{}",
      }),
      env
    );
    expect(response.status).toBe(503);
    const waited: Promise<unknown>[] = [];
    await worker.scheduled({ cron: "0 * * * *" }, env, {
      waitUntil: (task) => {
        waited.push(task);
      },
    });
    expect(waited).toEqual([]);
  });
});
