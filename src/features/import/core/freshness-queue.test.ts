/** Miniflare D1 tests for shared freshness queue, missing-catalog reconciliation, and queued liveness checks. */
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

import { CURRENT_EMBEDDING_VERSION } from "#shared/lib/ai/embeddings.ts";
import {
  clearFreshnessQueueItem,
  enqueueFreshnessCheck,
  reconcileMissingCatalogEvents,
} from "#shared/lib/db/freshness-queue.server.ts";

import { freshD1 } from "../../../../tests/support/d1.ts";
import { fakeVectorize } from "../../../../tests/support/vectorize.ts";
import { checkImminentEventLiveness } from "./event-liveness.ts";

let db: D1Database;
let dispose: () => Promise<void>;

const NOW_MS = Date.UTC(2030, 0, 10, 12, 0, 0);
const hoursFromNow = (hours: number) =>
  new Date(NOW_MS + hours * 3_600_000).toISOString();

beforeAll(async () => {
  ({ db, dispose } = await freshD1());
}, 60_000);

afterAll(async () => {
  await dispose();
});

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM event_freshness_queue"),
    db.prepare("DELETE FROM event_liveness_checks"),
    db.prepare("DELETE FROM vector_sync"),
    db.prepare("DELETE FROM events"),
    db.prepare("DELETE FROM venues"),
  ]);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function seedEvent(
  id: string,
  overrides: {
    source?: string;
    external_id?: string | null;
    starts_at?: string;
    status?: string;
    scope?: string | null;
    link?: string | null;
    ticket_url?: string | null;
  } = {}
) {
  await db
    .prepare(
      `INSERT INTO events (
         id, name, starts_at, source, external_id, status, scope, link, ticket_url, search_document, embedding_version
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      `Evento ${id}`,
      overrides.starts_at ?? hoursFromNow(120),
      overrides.source ?? "luma",
      overrides.external_id === undefined ? id : overrides.external_id,
      overrides.status ?? "scheduled",
      overrides.scope === undefined ? "in" : overrides.scope,
      overrides.link === undefined ? `https://lu.ma/${id}` : overrides.link,
      overrides.ticket_url === undefined ? null : overrides.ticket_url,
      `doc ${id}`,
      CURRENT_EMBEDDING_VERSION
    )
    .run();
}

describe("freshness queue and missing-catalog reconciliation", () => {
  it("upgrades priority without downgrading urgent and preserves needs_tier1", async () => {
    await seedEvent("evt-q-1");

    await enqueueFreshnessCheck(db, {
      eventId: "evt-q-1",
      priority: "normal",
      reason: "imminent",
      needsTier1: false,
      nowMs: NOW_MS,
    });
    await enqueueFreshnessCheck(db, {
      eventId: "evt-q-1",
      priority: "urgent",
      reason: "user_report",
      needsTier1: true,
      nowMs: NOW_MS + 1_000,
    });
    // Lower-priority enqueue must not downgrade urgent or clear needs_tier1.
    await enqueueFreshnessCheck(db, {
      eventId: "evt-q-1",
      priority: "high",
      reason: "missing_from_catalog",
      needsTier1: false,
      nowMs: NOW_MS + 2_000,
    });

    const row = await db
      .prepare(
        "SELECT priority, reason, needs_tier1 FROM event_freshness_queue WHERE event_id = ?"
      )
      .bind("evt-q-1")
      .first<{ priority: string; reason: string; needs_tier1: number }>();
    expect(row).toEqual({
      priority: "urgent",
      reason: "user_report",
      needs_tier1: 1,
    });

    await clearFreshnessQueueItem(db, "evt-q-1");
    const cleared = await db
      .prepare("SELECT event_id FROM event_freshness_queue WHERE event_id = ?")
      .bind("evt-q-1")
      .first();
    expect(cleared).toBeNull();
  });

  it("skips missing-catalog reconciliation below healthy floor and enqueues missing in-window scheduled events", async () => {
    await seedEvent("seen-1", {
      source: "luma",
      external_id: "luma-1",
      starts_at: hoursFromNow(72),
    });
    await seedEvent("seen-2", {
      source: "luma",
      external_id: "luma-2",
      starts_at: hoursFromNow(80),
    });
    await seedEvent("missing-1", {
      source: "luma",
      external_id: "luma-missing",
      starts_at: hoursFromNow(96),
    });
    await seedEvent("outside-window", {
      source: "luma",
      external_id: "luma-far",
      starts_at: hoursFromNow(400),
    });
    await seedEvent("other-source", {
      source: "meetup",
      external_id: "mu-1",
      starts_at: hoursFromNow(96),
    });

    const skipped = await reconcileMissingCatalogEvents(db, {
      source: "luma",
      seenExternalIds: ["luma-1", "luma-2"],
      windowStartIso: hoursFromNow(0),
      windowEndIso: hoursFromNow(14 * 24),
      minHealthyCount: 5,
      nowMs: NOW_MS,
    });
    expect(skipped).toEqual({ enqueued: 0, skipped: "below_healthy_floor" });

    const reconciled = await reconcileMissingCatalogEvents(db, {
      source: "luma",
      seenExternalIds: ["luma-1", "luma-2"],
      windowStartIso: hoursFromNow(0),
      windowEndIso: hoursFromNow(14 * 24),
      minHealthyCount: 2,
      nowMs: NOW_MS,
    });
    expect(reconciled).toEqual({ enqueued: 1 });

    const queued = await db
      .prepare(
        "SELECT event_id, priority, reason, needs_tier1 FROM event_freshness_queue"
      )
      .all<{
        event_id: string;
        priority: string;
        reason: string;
        needs_tier1: number;
      }>();
    expect(queued.results).toEqual([
      {
        event_id: "missing-1",
        priority: "high",
        reason: "missing_from_catalog",
        needs_tier1: 0,
      },
    ]);
  });

  it("prioritizes missing_from_catalog queue items outside the 48h window in checkImminentEventLiveness and clears queue after check", async () => {
    const { index } = fakeVectorize();
    // Event starts 120h from now (> 48h imminent window)
    await seedEvent("evt-far-missing", {
      source: "luma",
      starts_at: hoursFromNow(120),
      link: "https://lu.ma/far-missing",
    });
    await enqueueFreshnessCheck(db, {
      eventId: "evt-far-missing",
      priority: "high",
      reason: "missing_from_catalog",
      needsTier1: false,
      nowMs: NOW_MS,
    });

    const summary = await checkImminentEventLiveness(db, index, {
      nowMs: NOW_MS,
      fetchFn: async () =>
        new Response(JSON.stringify({ event: { status: "canceled" } }), {
          status: 200,
        }),
    });

    expect(summary).toMatchObject({
      selected: 1,
      checked: 1,
      canceled: 1,
      statusApplied: 1,
    });
    const ev = await db
      .prepare("SELECT status FROM events WHERE id = ?")
      .bind("evt-far-missing")
      .first<{ status: string }>();
    expect(ev?.status).toBe("canceled");
    const remainingQueue = await db
      .prepare("SELECT event_id FROM event_freshness_queue")
      .all();
    expect(remainingQueue.results).toEqual([]);
  });
});
