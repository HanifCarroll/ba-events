import type { D1Database } from "@cloudflare/workers-types";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { homeWindow, selectHomeView } from "#features/events/lib/home-feed.ts";
import { d1Catalog } from "#features/import/core/catalog-store-d1.ts";
import {
  CURRENT_EMBEDDING_VERSION,
  type embedEventWithDocument,
} from "#shared/lib/ai/embeddings.ts";
import { homeAgendaD1 } from "#shared/lib/db/event-reads-d1.server.ts";
import {
  reconcileCatalog,
  runEmbeddingTask,
} from "#shared/lib/db/vector-sync.ts";

import { freshD1 } from "../../tests/support/d1.ts";
import { fakeVectorize } from "../../tests/support/vectorize.ts";
import { markPastEvents, runCatalogTask } from "./catalog-maintenance.ts";

let db: D1Database;
let dispose: () => Promise<void>;
beforeAll(async () => {
  ({ db, dispose } = await freshD1());
}, 60_000);
afterAll(async () => {
  await dispose();
});
beforeEach(async () => {
  await db.batch(
    [
      "event_liveness_checks",
      "event_background",
      "vector_sync",
      "event_intake_protection",
      "intake_plans",
      "intake_candidates",
      "events",
      "venues",
    ].map((table) => db.prepare(`DELETE FROM ${table}`))
  );
});

const NOW = new Date("2030-01-10T12:00:00.000Z");
const hoursAgo = (hours: number) =>
  new Date(NOW.getTime() - hours * 3_600_000).toISOString();
async function insert(id: string, fields: Record<string, unknown>) {
  const row = {
    name: id,
    source: "meetup",
    status: "scheduled",
    search_document: `doc ${id}`,
    embedding_version: CURRENT_EMBEDDING_VERSION,
    ...fields,
  };
  const columns = Object.keys(row);
  await db
    .prepare(
      `INSERT INTO events (id, ${columns.join(", ")}) VALUES (?, ${columns.map(() => "?").join(", ")})`
    )
    .bind(id, ...Object.values(row))
    .run();
}
const status = (id: string) =>
  db
    .prepare("SELECT status FROM events WHERE id = ?")
    .bind(id)
    .first<string>("status");

describe("markPastEvents (pg_cron mark-past-events, PR #38)", () => {
  it("ages timed events 4 hours after they start, date-only events 28 hours after, and ended events at once", async () => {
    const { index, vectors } = fakeVectorize();
    await insert("timed-old", { starts_at: hoursAgo(5) });
    await insert("timed-recent", { starts_at: hoursAgo(3) });
    await insert("date-only-old", { starts_at: hoursAgo(29), time_tba: 1 });
    await insert("date-only-today", { starts_at: hoursAgo(12), is_all_day: 1 });
    await insert("ended", { starts_at: hoursAgo(2), ends_at: hoursAgo(1) });
    await insert("running", { starts_at: hoursAgo(10), ends_at: hoursAgo(-1) });
    await insert("pending-review", {
      starts_at: hoursAgo(5),
      status: "pending_review",
    });
    await insert("canceled", { starts_at: hoursAgo(50), status: "canceled" });
    await index.upsert([
      {
        id: "timed-old",
        values: [0.1],
        metadata: { status: "scheduled", starts_at: Date.parse(hoursAgo(5)) },
      },
    ]);

    expect(await markPastEvents(db, index, NOW)).toEqual({
      marked: 4,
      vectorsUpdated: 1,
    });
    for (const id of ["timed-old", "date-only-old", "ended", "pending-review"])
      expect(await status(id), id).toBe("past");
    for (const id of ["timed-recent", "date-only-today", "running"])
      expect(await status(id), id).toBe("scheduled");
    expect(await status("canceled")).toBe("canceled");
    expect(vectors.get("timed-old")).toMatchObject({
      values: [0.1],
      metadata: { status: "past" },
    });
    expect(await markPastEvents(db, index, NOW)).toEqual({
      marked: 0,
      vectorsUpdated: 0,
    });
  });

  it("keeps date-only events scheduled and in the D1 agenda until Buenos Aires midnight", async () => {
    const { index } = fakeVectorize();
    const early = {
      starts_at: "2030-01-10T03:00:00.000Z",
      ends_at: "2030-01-11T01:00:00.000Z",
      scope: "in",
      image_url: "https://images.lumacdn.com/uploads/synthetic.png",
    };
    await insert("all-day", { ...early, is_all_day: 1 });
    await insert("tba", { ...early, time_tba: 1 });
    await insert("timed", early);
    await insert("exhibition", {
      ...early,
      is_all_day: 1,
      ends_at: "2030-01-11T19:00:00.000Z",
    });
    const todayIds = async (now: Date) => {
      const window = homeWindow(now);
      const events = await homeAgendaD1(db, window);
      return selectHomeView(
        { window, events, asOf: now.getTime() },
        "hoy"
      ).events.map(({ id }) => id);
    };
    const late = new Date("2030-01-11T02:00:00.000Z"); // 23:00 in Buenos Aires
    expect(await markPastEvents(db, index, late)).toMatchObject({ marked: 1 });
    expect(await status("timed")).toBe("past");
    expect(await todayIds(late)).toEqual(["all-day", "exhibition", "tba"]);

    const midnight = new Date("2030-01-11T03:00:00.000Z");
    expect(await markPastEvents(db, index, midnight)).toMatchObject({
      marked: 2,
    });
    expect(await status("all-day")).toBe("past");
    expect(await status("tba")).toBe("past");
    expect(await todayIds(midnight)).toEqual(["exhibition"]);
  });
});

describe("reconcileCatalog (nightly reembed-stale and Vectorize check)", () => {
  it("re-embeds stale documents, restores missing vectors, fixes metadata, and leaves past events alone", async () => {
    const { index, vectors } = fakeVectorize();
    const starts = "2030-02-01T23:00:00.000Z";
    await db
      .prepare(
        "INSERT INTO venues (id, name, neighborhood) VALUES ('v', 'Sala Sintética', 'Palermo')"
      )
      .run();
    await insert("stale", {
      starts_at: starts,
      embedding_version: 1,
      venue_id: "v",
      price: 2500,
      facets: '{"genres":["jazz"]}',
    });
    await insert("no-vector", { starts_at: starts });
    await insert("wrong-meta", { starts_at: starts });
    await insert("fine", { starts_at: starts });
    await insert("old-past", {
      starts_at: "2029-01-01T00:00:00.000Z",
      status: "past",
    });
    await db
      .prepare(
        "UPDATE events SET updated_at = '2029-01-02T00:00:00.000Z' WHERE id = 'old-past'"
      )
      .run();
    await index.upsert([
      {
        id: "wrong-meta",
        values: [0.2],
        metadata: { status: "canceled", starts_at: 0 },
      },
      {
        id: "fine",
        values: [0.3],
        metadata: {
          status: "scheduled",
          starts_at: Date.parse(starts),
          ends_at: 0,
          scope: "unknown",
        },
      },
    ]);
    const embed = vi.fn(async (_event: object) => ({
      embedding: [0.9],
      searchDocument: "rebuilt",
    }));
    const embedText = vi.fn(async () => [0.7]);

    const result = await reconcileCatalog(db, index, {
      embed,
      embedText,
      now: NOW,
    });
    expect(result).toEqual({
      reembedded: 1,
      resynced: 0,
      restored: 1,
      metadataUpdated: 1,
      checked: 3,
      deferred: 0,
    });
    expect(embed.mock.calls[0]![0]).toMatchObject({
      venue_name: "Sala Sintética",
      venue_neighborhood: "Palermo",
      facets: { genres: ["jazz"] },
      is_free: false,
    });
    expect(
      await db
        .prepare(
          "SELECT search_document, embedding_version FROM events WHERE id = 'stale'"
        )
        .first()
    ).toEqual({
      search_document: "rebuilt",
      embedding_version: CURRENT_EMBEDDING_VERSION,
    });
    expect(vectors.get("stale")!.values).toEqual([0.9]);
    expect(embedText).toHaveBeenCalledWith("doc no-vector");
    expect(vectors.get("no-vector")).toMatchObject({
      values: [0.7],
      metadata: { status: "scheduled", starts_at: Date.parse(starts) },
    });
    expect(vectors.get("wrong-meta")).toMatchObject({
      values: [0.2],
      metadata: { status: "scheduled" },
    });
    expect(vectors.has("old-past")).toBe(false);

    expect(
      await reconcileCatalog(db, index, { embed, embedText, now: NOW })
    ).toEqual({
      reembedded: 0,
      resynced: 0,
      restored: 0,
      metadataUpdated: 0,
      checked: 4,
      deferred: 0,
    });
  });

  it("does not save a rebuild when a venue changes during the embedding call", async () => {
    const { index, vectors } = fakeVectorize();
    await db
      .prepare("INSERT INTO venues (id, name) VALUES ('v', 'Sala anterior')")
      .run();
    await insert("changing", {
      starts_at: "2030-02-01T23:00:00.000Z",
      venue_id: "v",
      search_document: null,
    });
    const embed: typeof embedEventWithDocument = async (event) => {
      const venue_name = "venue_name" in event ? event.venue_name : null;
      if (venue_name === "Sala anterior")
        await db
          .prepare("UPDATE venues SET name = 'Sala nueva' WHERE id = 'v'")
          .run();
      return { embedding: [0.8], searchDocument: `Show en ${venue_name}` };
    };
    expect(
      await reconcileCatalog(db, index, { embed, now: NOW })
    ).toMatchObject({ reembedded: 0, deferred: 1 });
    expect(vectors.size).toBe(0);
    expect(
      await db.prepare("SELECT count(*) FROM vector_sync").first("count(*)")
    ).toBe(0);
    expect(
      await db
        .prepare("SELECT search_document FROM events WHERE id = 'changing'")
        .first("search_document")
    ).toBeNull();
    expect(
      await reconcileCatalog(db, index, { embed, now: NOW })
    ).toMatchObject({ reembedded: 1, deferred: 0 });
    expect(
      await db
        .prepare("SELECT search_document FROM events WHERE id = 'changing'")
        .first("search_document")
    ).toBe("Show en Sala nueva");
  });

  it("replaces a vector whose write failed after an event update committed", async () => {
    const { index, vectors, failUpserts } = fakeVectorize();
    const catalog = d1Catalog(db, index);
    await insert("changed", {
      starts_at: "2030-02-01T23:00:00.000Z",
      search_document: "old text",
    });
    await index.upsert([
      {
        id: "changed",
        values: [0.1],
        metadata: {
          status: "scheduled",
          starts_at: Date.parse("2030-02-01T23:00:00.000Z"),
        },
      },
    ]);
    failUpserts(1);
    const write = await catalog.updateEvent("changed", {
      name: "New name",
      search_document: "new text",
      embedding: [0.8],
    });
    expect(write).toMatchObject({
      applied: ["name", "search_document"],
      vectorFailure: { error: expect.any(Error) },
    });
    expect(
      await db
        .prepare("SELECT search_document FROM events WHERE id = 'changed'")
        .first("search_document")
    ).toBe("new text");
    expect(vectors.get("changed")!.values).toEqual([0.1]);

    const embedText = vi.fn(async () => [0.6]);
    expect(
      await reconcileCatalog(db, index, { embedText, now: NOW })
    ).toMatchObject({ resynced: 1, restored: 0 });
    expect(embedText).toHaveBeenCalledWith("new text");
    expect(vectors.get("changed")!.values).toEqual([0.6]);
    expect(
      await db.prepare("SELECT count(*) AS n FROM vector_sync").first("n")
    ).toBe(0);
  });

  it("retries a nightly re-embedding whose vector write failed", async () => {
    const { index, vectors, failUpserts } = fakeVectorize();
    await insert("stale", {
      starts_at: "2030-02-01T23:00:00.000Z",
      embedding_version: 1,
    });
    await index.upsert([
      {
        id: "stale",
        values: [0.1],
        metadata: {
          status: "scheduled",
          starts_at: Date.parse("2030-02-01T23:00:00.000Z"),
        },
      },
    ]);
    const embed = vi.fn(async (_event: object) => ({
      embedding: [0.9],
      searchDocument: "rebuilt",
    }));
    failUpserts(1);
    await expect(
      reconcileCatalog(db, index, { embed, now: NOW })
    ).rejects.toThrow("injected");
    // D1 now says the document is current, so step 1 won't pick it up again; the queue entry does.
    expect(
      await db
        .prepare("SELECT embedding_version FROM events WHERE id = 'stale'")
        .first("embedding_version")
    ).toBe(CURRENT_EMBEDDING_VERSION);
    const embedText = vi.fn(async () => [0.7]);
    expect(
      await reconcileCatalog(db, index, { embed, embedText, now: NOW })
    ).toMatchObject({ reembedded: 0, resynced: 1 });
    expect(embedText).toHaveBeenCalledWith("rebuilt");
    expect(vectors.get("stale")!.values).toEqual([0.7]);
  });

  it("stops calling the embedding model at its budget and reports what is left", async () => {
    const { index } = fakeVectorize();
    for (const id of ["a", "b", "c"])
      await insert(id, {
        starts_at: "2030-02-01T23:00:00.000Z",
        search_document: null,
      });
    const embed = vi.fn(async () => ({
      embedding: [0.1],
      searchDocument: "x",
    }));
    expect(
      await reconcileCatalog(db, index, { embed, maxEmbeds: 2, now: NOW })
    ).toMatchObject({ reembedded: 2, deferred: 1 });
    expect(embed).toHaveBeenCalledTimes(2);
  });

  it("rebuilds scheduled events missing confirmed event_background.search_text and preserves it on reconcile", async () => {
    const { index, vectors } = fakeVectorize();
    const starts = "2030-02-01T23:00:00.000Z";
    await insert("with-bg", { starts_at: starts, search_document: "with-bg" });
    await db
      .prepare(`INSERT INTO event_background (
      event_id, status, match_confidence, match_signals, entity_keys, context_es, context_en,
      structured_facts, sources, search_text, source_fingerprint, enrichment_version, enriched_at, updated_at
    ) VALUES (
      'with-bg', 'completed', 'confirmed', '["llm_verified"]', '["k1"]',
      'Comedia porteña.', 'Buenos Aires comedy.',
      '{"genres":["comedy"],"vibeTags":[]}', '[]',
      'Buenos Aires comedy. Comedia porteña.', 'fp', 'bg-v1',
      '2030-01-01T00:00:00.000Z', '2030-01-01T00:00:00.000Z'
    )`)
      .run();

    const embed = vi.fn(
      async (_event: object, opts?: { backgroundText?: string | null }) => ({
        embedding: [0.42],
        searchDocument: `with-bg. ${opts?.backgroundText ?? ""}`,
      })
    );

    const res = await reconcileCatalog(db, index, { embed, now: NOW });
    expect(res.reembedded).toBe(1);
    expect(embed.mock.calls[0]?.[1]).toEqual({
      backgroundText: "Buenos Aires comedy. Comedia porteña.",
    });
    expect(vectors.get("with-bg")?.values).toEqual([0.42]);

    const savedDoc = await db
      .prepare("SELECT search_document FROM events WHERE id = 'with-bg'")
      .first<string>("search_document");
    expect(savedDoc).toContain("Buenos Aires comedy");

    // Second pass sees matching document and skips re-embedding
    expect(
      (await reconcileCatalog(db, index, { embed, now: NOW })).reembedded
    ).toBe(0);
  });

  it("preserves confirmed event_background.search_text on intake-protected rows", async () => {
    const { index } = fakeVectorize();
    const starts = "2030-02-01T23:00:00.000Z";
    await insert("protected-bg", {
      starts_at: starts,
      search_document: "protected-bg",
    });
    await db.batch([
      db.prepare(
        "INSERT INTO intake_candidates (id, revision, payload) VALUES ('cand-1', 1, '{}')"
      ),
      db.prepare(
        "INSERT INTO intake_plans (id, candidate_id, revision, action, event_id, payload, evidence, reasons) VALUES ('plan-1', 'cand-1', 1, 'create', 'protected-bg', '{}', '[]', '[]')"
      ),
      db.prepare(
        "INSERT INTO event_intake_protection (event_id, fields, plan_id, authority, observed_at) VALUES ('protected-bg', '[\"name\",\"search_document\"]', 'plan-1', 2, '2030-01-01T00:00:00.000Z')"
      ),
    ]);
    await db
      .prepare(`INSERT INTO event_background (
      event_id, status, match_confidence, match_signals, entity_keys, context_es, context_en,
      structured_facts, sources, search_text, source_fingerprint, enrichment_version, enriched_at, updated_at
    ) VALUES (
      'protected-bg', 'completed', 'confirmed', '["llm_verified"]', '["k1"]',
      'Jazz contemporáneo.', 'Contemporary jazz.',
      '{"genres":["jazz"],"vibeTags":[]}', '[]',
      'Contemporary jazz. Jazz contemporáneo.', 'fp', 'bg-v1',
      '2030-01-01T00:00:00.000Z', '2030-01-01T00:00:00.000Z'
    )`)
      .run();

    const embed = vi.fn(
      async (_event: object, opts?: { backgroundText?: string | null }) => ({
        embedding: [0.55],
        searchDocument: `protected-bg. ${opts?.backgroundText ?? ""}`,
      })
    );
    const res = await reconcileCatalog(db, index, { embed, now: NOW });
    expect(res.reembedded).toBe(1);
    const savedDoc = await db
      .prepare("SELECT search_document FROM events WHERE id = 'protected-bg'")
      .first<string>("search_document");
    expect(savedDoc).toContain("Contemporary jazz");
  });
});

describe("runCatalogTask", () => {
  it("does nothing without a D1 binding", async () => {
    await expect(
      runCatalogTask("mark-past-events", {} as never)
    ).resolves.toEqual({ skipped: "no D1 binding" });
    await expect(
      runCatalogTask("reconcile-vectors", {} as never)
    ).resolves.toEqual({ skipped: "no D1 binding" });
  });

  it("runs bounded background enrichment during mark-past-events and isolates background errors", async () => {
    const { index } = fakeVectorize();
    const env = { DB: db, VECTORIZE: index };
    const okRes = (await runCatalogTask("mark-past-events", env, {
      enrichBackgrounds: vi.fn(async () => ({
        selected: 1,
        completed: 1,
        confirmed: 1,
        unverified: 0,
        noMatch: 0,
        skipped: 0,
        failed: 0,
        unchanged: 0,
        fromEntityCache: 0,
        vectorsUpdated: 1,
      })),
    })) as { background: { completed: number } };
    expect(okRes.background.completed).toBe(1);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failRes = (await runCatalogTask("mark-past-events", env, {
      enrichBackgrounds: vi.fn(async () => {
        throw new Error("Synthetic provider outage");
      }),
    })) as { background: { error: string }; marked: number };
    expect(failRes.marked).toBe(0);
    expect(failRes.background.error).toContain("Synthetic provider outage");
    warn.mockRestore();
  });

  it("runs bounded imminent liveness checks during mark-past-events and isolates errors", async () => {
    const { index } = fakeVectorize();
    const env = { DB: db, VECTORIZE: index };
    const okRes = (await runCatalogTask("mark-past-events", env, {
      checkLiveness: vi.fn(async () => ({
        selected: 2,
        checked: 2,
        ok: 1,
        canceled: 1,
        postponed: 0,
        soldOut: 0,
        notFound: 0,
        blocked: 0,
        errors: 0,
        statusApplied: 1,
        statusKept: 0,
        vectorsUpdated: 1,
      })),
    })) as { liveness: { canceled: number; statusApplied: number } };
    expect(okRes.liveness).toMatchObject({ canceled: 1, statusApplied: 1 });

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failRes = (await runCatalogTask("mark-past-events", env, {
      checkLiveness: vi.fn(async () => {
        throw new Error("Synthetic liveness timeout");
      }),
    })) as { liveness: { error: string }; marked: number };
    expect(failRes.marked).toBe(0);
    expect(failRes.liveness.error).toContain("Synthetic liveness timeout");
    warn.mockRestore();
  });
});

describe("manual embedding repair", () => {
  const startsAt = "2030-02-01T23:00:00.000Z";
  it("checks actual index membership and restores a missing past vector without replacing a present one", async () => {
    const { index, vectors } = fakeVectorize();
    await insert("missing", { starts_at: startsAt, status: "past" });
    await insert("present", { starts_at: startsAt, search_document: null });
    await index.upsert([{ id: "present", values: [0.1] }]);
    const embedText = vi.fn(async () => [0.7]);
    expect(
      await runEmbeddingTask("populate-embeddings", db, index, 1, { embedText })
    ).toEqual({ checked: 2, updated: 1, blocked: 0, more: false });
    expect(embedText).toHaveBeenCalledTimes(1);
    expect(embedText).toHaveBeenCalledWith("doc missing");
    expect(vectors.get("missing")).toMatchObject({
      values: [0.7],
      metadata: { status: "past", starts_at: Date.parse(startsAt) },
    });
    expect(vectors.get("present")?.values).toEqual([0.1]);
  });

  it("skips a manual rebuild if its document inputs changed during preparation", async () => {
    const { index, vectors } = fakeVectorize();
    await insert("renamed", {
      starts_at: startsAt,
      embedding_version: CURRENT_EMBEDDING_VERSION - 1,
    });
    const embed = async () => {
      await db
        .prepare(
          "UPDATE events SET name = 'Nueva función' WHERE id = 'renamed'"
        )
        .run();
      return { embedding: [0.9], searchDocument: "Old name" };
    };
    expect(
      await runEmbeddingTask("reembed-stale", db, index, 1, { embed })
    ).toEqual({ checked: 1, updated: 0, blocked: 1, more: false });
    expect(
      await db
        .prepare("SELECT search_document FROM events WHERE id = 'renamed'")
        .first("search_document")
    ).toBe("doc renamed");
    expect(vectors.has("renamed")).toBe(false);
    expect(
      await db.prepare("SELECT event_id FROM vector_sync").first()
    ).toBeNull();
  });

  it("limits stale repairs in start/id order and queues a failed Vectorize write", async () => {
    const { index, failUpserts } = fakeVectorize();
    await insert("later-id", { starts_at: startsAt, search_document: null });
    await insert("earlier-id", { starts_at: startsAt, embedding_version: 1 });
    await insert("other-status", {
      starts_at: hoursAgo(1),
      status: "canceled",
      embedding_version: 1,
    });
    const embed = vi.fn(async (event: { name: string }) => ({
      embedding: [0.8],
      searchDocument: `rebuilt ${event.name}`,
    }));
    expect(
      await runEmbeddingTask("reembed-stale", db, index, 1, { embed })
    ).toEqual({ checked: 1, updated: 1, blocked: 0, more: true });
    expect(embed.mock.calls[0]?.[0].name).toBe("earlier-id");
    failUpserts(1);
    await expect(
      runEmbeddingTask("reembed-stale", db, index, 1, { embed })
    ).rejects.toThrow("injected");
    expect(
      await db.prepare("SELECT event_id FROM vector_sync").first("event_id")
    ).toBe("later-id");
    expect(
      await db
        .prepare("SELECT search_document FROM events WHERE id = 'later-id'")
        .first("search_document")
    ).toBe("rebuilt later-id");
  });
});
