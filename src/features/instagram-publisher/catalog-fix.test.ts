import { randomUUID } from "node:crypto";

import type { D1Database } from "@cloudflare/workers-types";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  buildSearchDocument,
  CURRENT_EMBEDDING_VERSION,
} from "#shared/lib/ai/embeddings.ts";
import { writeEvent } from "#shared/lib/db/event-write.ts";
import { reconcileCatalog } from "#shared/lib/db/vector-sync.ts";

import { freshD1 } from "../../../tests/support/d1.ts";
import { fakeVectorize } from "../../../tests/support/vectorize.ts";
import {
  applyCatalogFix,
  type CatalogQuery,
  type FixInput,
} from "./catalog-fix.ts";
import { timeLabel } from "./format.ts";

const old = "Entrenamiento canino.";
const corrected = "Un montaje de teatro físico.";
const show = "18 mundos — Montaje anual";
let db: D1Database;
let dispose: () => Promise<void>;
beforeAll(async () => {
  ({ db, dispose } = await freshD1());
}, 60_000);
afterAll(async () => {
  await dispose?.();
});
const query: CatalogQuery = async (sql, params) =>
  (
    await db
      .prepare(sql)
      .bind(...params)
      .all()
  ).results;

async function fixture() {
  const venue = randomUUID(),
    candidate = randomUUID(),
    observation = randomUUID(),
    otherPost = randomUUID(),
    plan = randomUUID(),
    run = randomUUID();
  const ids = Array.from({ length: 8 }, () => randomUUID());
  const unrelated = randomUUID();
  const name = `Café Artigas ${venue.slice(0, 8)}`;
  const document = buildSearchDocument({
    name: show,
    description_es: corrected,
    venue_name: name,
  });
  await db.batch([
    db.prepare("INSERT INTO venues (id, name) VALUES (?, ?)").bind(venue, name),
    db.prepare(
      "INSERT OR IGNORE INTO instagram_sources (username, authority, qualification) VALUES ('synthetic_theatre', 'venue', 'Fixture')"
    ),
    db
      .prepare(
        "INSERT INTO intake_runs (id, local_date, reserved_usd, input) VALUES (?, ?, 0.01, '{}')"
      )
      .bind(run, `2099-01-${String(++fixtureNumber).padStart(2, "0")}`),
    ...[observation, otherPost].map((id) =>
      db
        .prepare(`INSERT INTO intake_observations (id, run_id, post_id, source_username, post_url, caption, content_hash)
      VALUES (?, ?, ?, 'synthetic_theatre', ?, 'Entrenamiento Perro presenta teatro físico.', ?)`)
        .bind(id, run, id, `https://www.instagram.com/p/${id}/`, "a".repeat(64))
    ),
    db
      .prepare(
        "INSERT INTO intake_candidates (id, revision, payload) VALUES (?, 1, '{}')"
      )
      .bind(candidate),
    db
      .prepare(
        "INSERT INTO intake_plans (id, candidate_id, revision, action, event_id, payload, evidence, reasons) VALUES (?, ?, 1, 'create', ?, '{}', '[]', '[]')"
      )
      .bind(plan, candidate, ids[0]),
    ...[...ids, unrelated].flatMap((id, index) => [
      db
        .prepare(`INSERT INTO events (id, name, starts_at, venue_id, source, description_es, description_summary_es, search_document, embedding_version)
        VALUES (?, ?, ?, ?, 'instagram', ?, ?, ?, ?)`)
        .bind(
          id,
          show,
          `2026-12-${String(index + 3).padStart(2, "0")}T00:00:00.000Z`,
          venue,
          corrected,
          old,
          document,
          CURRENT_EMBEDDING_VERSION
        ),
      db
        .prepare(
          "INSERT INTO event_source_evidence (event_id, candidate_id, observation_id, revision) VALUES (?, ?, ?, 1)"
        )
        .bind(id, candidate, index < ids.length ? observation : otherPost),
      db
        .prepare(
          "INSERT INTO event_intake_protection (event_id, fields, plan_id, authority, observed_at) VALUES (?, ?, ?, 1, '2026-11-25T00:00:00.000Z')"
        )
        .bind(
          id,
          '["name","status","starts_at","description_summary_es"]',
          plan
        ),
    ]),
  ]);
  const input: FixInput = {
    id: ids[0]!,
    field: "description_summary_es",
    from: old,
    to: corrected,
    allOccurrences: true,
    evidence: "Synthetic flyer: teatro físico.",
  };
  return { ids, unrelated, input, document, name };
}
let fixtureNumber = 0;

describe("catalog-fix on real D1", () => {
  it("reuses vector values for a metadata-only correction without downgrading a queued document repair", async () => {
    const { ids, unrelated, input, document } = await fixture();
    const { index, vectors, failUpserts } = fakeVectorize();
    for (const [day, id] of [...ids, unrelated].entries()) {
      vectors.set(id, {
        id,
        values: [0.7],
        metadata: {
          status: "scheduled",
          starts_at: Date.UTC(2026, 11, day + 3),
          ends_at: 0,
          scope: "unknown",
        },
      });
    }
    const { id } = input;
    const embed = vi.fn(async () => {
      throw new Error("Unexpected document rebuild");
    });
    const embedText = vi.fn(async (_document: string) => [0.8]);
    await applyCatalogFix(
      query,
      {
        ...input,
        field: "status",
        from: "scheduled",
        to: "canceled",
        allOccurrences: false,
      },
      () => randomUUID()
    );
    expect(
      await query("SELECT event_id FROM vector_sync WHERE event_id = ?", [id])
    ).toEqual([]);
    expect(
      await query(
        "SELECT event_id FROM vector_metadata_sync WHERE event_id = ?",
        [id]
      )
    ).toEqual([{ event_id: id }]);
    // The canceled event falls outside the regular recent-change scan. Only its metadata queue can select it.
    const now = new Date(Date.now() + 3 * 86_400_000);
    failUpserts(1);
    await expect(
      reconcileCatalog(db, index, { embed, embedText, now })
    ).rejects.toThrow("injected");
    expect(
      await query(
        "SELECT event_id FROM vector_metadata_sync WHERE event_id = ?",
        [id]
      )
    ).toEqual([{ event_id: id }]);
    expect(
      await reconcileCatalog(db, index, { embed, embedText, now })
    ).toMatchObject({ metadataUpdated: 1, resynced: 0 });
    expect(embed).not.toHaveBeenCalled();
    expect(embedText).not.toHaveBeenCalled();
    expect(vectors.get(id)).toEqual({
      id,
      values: [0.7],
      metadata: {
        status: "canceled",
        starts_at: Date.UTC(2026, 11, 3),
        ends_at: 0,
        scope: "unknown",
      },
    });
    expect(
      await query(
        "SELECT event_id FROM vector_metadata_sync WHERE event_id = ?",
        [id]
      )
    ).toEqual([]);

    const repairId = ids[1]!;
    const queuedAt = "2026-01-01T00:00:00.000Z";
    await db
      .prepare("INSERT INTO vector_sync (event_id, queued_at) VALUES (?, ?)")
      .bind(repairId, queuedAt)
      .run();
    await applyCatalogFix(
      query,
      {
        ...input,
        id: repairId,
        field: "status",
        from: "scheduled",
        to: "canceled",
        allOccurrences: false,
      },
      () => randomUUID()
    );
    expect(
      await query("SELECT queued_at FROM vector_sync WHERE event_id = ?", [
        repairId,
      ])
    ).toEqual([{ queued_at: queuedAt }]);
    expect(
      await reconcileCatalog(db, index, { embed, embedText, now })
    ).toMatchObject({ resynced: 1 });
    expect(embedText).toHaveBeenCalledExactlyOnceWith(document);
    expect(vectors.get(repairId)).toMatchObject({
      values: [0.8],
      metadata: { status: "canceled" },
    });
  }, 15_000);
  it("corrects the eight 18 mundos summaries, bypasses intake protection only in the guarded operation, and leaves the unrelated same-title show alone", async () => {
    const { ids, input, unrelated, document } = await fixture();
    const operation = randomUUID();
    expect(await applyCatalogFix(query, input, () => operation)).toHaveLength(
      8
    );
    for (const id of [...ids, unrelated]) {
      expect(
        await query(
          "SELECT description_summary_es, search_document, embedding_version FROM events WHERE id = ?",
          [id]
        )
      ).toEqual([
        {
          description_summary_es: id === unrelated ? old : corrected,
          search_document: document,
          embedding_version: CURRENT_EMBEDDING_VERSION,
        },
      ]);
    }
    expect(
      await query(
        "SELECT operation FROM publisher_catalog_fixes WHERE operation = ?",
        [operation]
      )
    ).toEqual([{ operation }]);
    expect(await query("SELECT * FROM write_context", [])).toEqual([]);
    expect(
      await query("SELECT event_id FROM vector_sync WHERE event_id = ?", [
        input.id,
      ])
    ).toEqual([]);
    expect(
      await query(
        "SELECT event_id FROM publisher_field_lock WHERE operation = ? ORDER BY event_id",
        [operation]
      )
    ).toEqual(ids.toSorted().map((event_id) => ({ event_id })));
    await expect(
      db
        .prepare("UPDATE events SET description_summary_es = ? WHERE id = ?")
        .bind(old, ids[0])
        .run()
    ).rejects.toThrow("Publisher-corrected event field is locked");
    expect(
      await query("SELECT description_summary_es FROM events WHERE id = ?", [
        ids[0]!,
      ])
    ).toEqual([{ description_summary_es: corrected }]);
    await expect(
      applyCatalogFix(query, input, () => randomUUID())
    ).rejects.toThrow("stale --from");
  });

  it("refuses the entire set if another writer changes a protected input between planning and the write", async () => {
    const { ids, input } = await fixture();
    const operation = randomUUID();
    await expect(
      applyCatalogFix(query, input, async () => {
        await db
          .prepare("UPDATE events SET categories = ? WHERE id = ?")
          .bind('["theatre"]', ids[7])
          .run();
        return operation;
      })
    ).rejects.toThrow("catalog changed before the write");
    expect(
      await query("SELECT description_summary_es FROM events WHERE id = ?", [
        input.id,
      ])
    ).toEqual([{ description_summary_es: old }]);
    expect(
      await query(
        "SELECT operation FROM publisher_catalog_fixes WHERE operation = ?",
        [operation]
      )
    ).toEqual([]);
  });

  it("marks a publisher correction stale and refreshes its existing vector on reconcile", async () => {
    const { ids, input, name } = await fixture();
    const { index, vectors } = fakeVectorize();
    const id = input.id;
    const metadata = {
      status: "scheduled",
      starts_at: Date.parse("2026-12-03T00:00:00.000Z"),
      ends_at: 0,
      scope: "unknown",
    };
    vectors.set(id, { id, values: [0.1], metadata });
    const title = "18 mundos de teatro físico";
    const document = buildSearchDocument({
      name: title,
      description_es: corrected,
      venue_name: name,
    });
    await applyCatalogFix(
      query,
      { ...input, field: "name", from: show, to: title, allOccurrences: false },
      () => randomUUID()
    );
    expect(
      await query(
        "SELECT name, search_document, embedding_version FROM events WHERE id = ?",
        [id]
      )
    ).toEqual([
      {
        name: title,
        search_document: document,
        embedding_version: CURRENT_EMBEDDING_VERSION - 1,
      },
    ]);
    expect(
      await query("SELECT name FROM events WHERE id = ?", [ids[1]!])
    ).toEqual([{ name: show }]);
    expect(vectors.get(id)?.values).toEqual([0.1]);
    expect(
      await query("SELECT event_id FROM vector_sync WHERE event_id = ?", [id])
    ).toEqual([{ event_id: id }]);
    const embed = vi.fn(async () => ({
      embedding: [0.9],
      searchDocument: document,
    }));
    expect(
      await reconcileCatalog(db, index, { embed, maxEmbeds: 1 })
    ).toMatchObject({ reembedded: 1 });
    expect(embed).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: title, venue_name: name })
    );
    expect(vectors.get(id)).toEqual({ id, values: [0.9], metadata });
    expect(
      await query("SELECT embedding_version FROM events WHERE id = ?", [id])
    ).toEqual([{ embedding_version: CURRENT_EMBEDDING_VERSION }]);
    expect(
      await query("SELECT event_id FROM vector_sync WHERE event_id = ?", [id])
    ).toEqual([]);
  });

  it("applies a shared start-clock correction to different dates, but refuses a date shift", async () => {
    const { ids, input } = await fixture();
    const correction: FixInput = {
      ...input,
      field: "starts_at",
      from: "2026-12-03T00:00:00.000Z",
      to: "2026-12-03T00:30:00.000Z",
    };
    await expect(
      applyCatalogFix(
        query,
        { ...correction, to: "2026-12-04T00:30:00.000Z" },
        () => randomUUID()
      )
    ).rejects.toThrow("original local date");
    await applyCatalogFix(query, correction, () => randomUUID());
    expect(
      await query("SELECT starts_at FROM events WHERE id = ?", [ids[7]!])
    ).toEqual([{ starts_at: "2026-12-10T00:30:00.000Z" }]);
    expect(
      await query(
        "SELECT event_id FROM vector_metadata_sync WHERE event_id = ?",
        [ids[7]!]
      )
    ).toEqual([{ event_id: ids[7] }]);
  });

  it("clears just the flagged end time, locks it, and keeps the start and search data", async () => {
    const { ids, input, document } = await fixture();
    const start = "2026-12-03T00:00:00.000Z",
      end = "2026-12-03T02:30:00.000Z";
    const evidence =
      "https://venue.example/program — “La función empieza a las 21:00.” No end time listed.";
    const setEnd = (id: string, value: string) =>
      db
        .prepare("UPDATE events SET ends_at = ? WHERE id = ?")
        .bind(value, id)
        .run();
    await setEnd(input.id, end);
    await setEnd(ids[1]!, "2026-12-04T02:30:00.000Z");
    const operation = randomUUID();
    const correction = {
      ...input,
      field: "ends_at",
      from: end,
      to: null,
      allOccurrences: false,
      evidence,
    } satisfies FixInput;
    const beforeCommit = vi.fn(() => operation);
    await expect(
      applyCatalogFix(
        query,
        { ...correction, to: "2026-12-03T02:00:00.000Z" },
        beforeCommit
      )
    ).rejects.toThrow("only be cleared");
    await expect(
      applyCatalogFix(query, { ...correction, from: null }, beforeCommit)
    ).rejects.toThrow("current end time");
    await expect(
      applyCatalogFix(query, { ...correction, evidence: "" }, beforeCommit)
    ).rejects.toThrow("evidence");
    expect(beforeCommit).not.toHaveBeenCalled();
    expect(timeLabel(start, end)).toBe("21:00 a 23:30");
    expect(await applyCatalogFix(query, correction, beforeCommit)).toEqual([
      { id: input.id, from: end, to: null },
    ]);
    const row = await db
      .prepare(
        "SELECT starts_at, ends_at, search_document, embedding_version FROM events WHERE id = ?"
      )
      .bind(input.id)
      .first<{
        starts_at: string;
        ends_at: string | null;
        search_document: string;
        embedding_version: number;
      }>();
    expect(row).toEqual({
      starts_at: start,
      ends_at: null,
      search_document: document,
      embedding_version: CURRENT_EMBEDDING_VERSION,
    });
    expect(timeLabel(row!.starts_at, row!.ends_at)).toBe("21:00");
    expect(
      await query("SELECT ends_at FROM events WHERE id = ?", [ids[1]!])
    ).toEqual([{ ends_at: "2026-12-04T02:30:00.000Z" }]);
    expect(
      await query(
        "SELECT field FROM publisher_field_lock WHERE event_id = ? AND operation = ?",
        [input.id, operation]
      )
    ).toEqual([{ field: "ends_at" }]);
    await expect(setEnd(input.id, end)).rejects.toThrow(
      "Publisher-corrected event field is locked"
    );
    expect(
      await writeEvent(db, null, {
        id: input.id,
        writer: "importer",
        patch: { ends_at: end },
      })
    ).toMatchObject({ applied: [], kept: ["ends_at"] });
    expect(
      await query("SELECT event_id FROM vector_sync WHERE event_id = ?", [
        input.id,
      ])
    ).toEqual([]);
    expect(
      await query(
        "SELECT event_id FROM vector_metadata_sync WHERE event_id = ?",
        [input.id]
      )
    ).toEqual([{ event_id: input.id }]);
    await expect(
      applyCatalogFix(query, correction, () => randomUUID())
    ).rejects.toThrow("stale --from");
  });

  it("clears matching scheduled occurrences atomically and refuses any differing end clock or local day", async () => {
    const { ids, unrelated, input } = await fixture();
    const end = (i: number) =>
      `2026-12-${String(i + 3).padStart(2, "0")}T02:30:00.000Z`;
    const read = (id: string) =>
      db
        .prepare("SELECT ends_at FROM events WHERE id = ?")
        .bind(id)
        .first("ends_at");
    const set = (id: string, value: string) =>
      db
        .prepare("UPDATE events SET ends_at = ? WHERE id = ?")
        .bind(value, id)
        .run();
    await db.batch(
      [...ids, unrelated].map((id, i) =>
        db
          .prepare("UPDATE events SET ends_at = ? WHERE id = ?")
          .bind(end(i), id)
      )
    );
    const correction = {
      ...input,
      field: "ends_at",
      from: end(0),
      to: null,
    } satisfies FixInput;
    for (const different of [
      "2026-12-10T03:30:00.000Z",
      "2026-12-11T02:30:00.000Z",
    ]) {
      await set(ids[7]!, different);
      await expect(
        applyCatalogFix(query, correction, () => randomUUID())
      ).rejects.toThrow("same old end clock and local day offset");
      expect(await read(ids[0]!)).toBe(end(0));
    }
    await set(ids[7]!, end(7));
    const race = randomUUID();
    await expect(
      applyCatalogFix(query, correction, async () => {
        await set(ids[7]!, "2026-12-10T02:20:00.000Z");
        return race;
      })
    ).rejects.toThrow("catalog changed before the write");
    expect(await read(ids[0]!)).toBe(end(0));
    expect(
      await query(
        "SELECT operation FROM publisher_catalog_fixes WHERE operation = ?",
        [race]
      )
    ).toEqual([]);
    await set(ids[7]!, end(7));
    expect(
      await applyCatalogFix(query, correction, () => randomUUID())
    ).toHaveLength(ids.length);
    for (const id of ids) expect(await read(id)).toBeNull();
    expect(await read(unrelated)).toBe(end(ids.length));
  });
});
