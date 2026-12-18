import type { D1Database } from "@cloudflare/workers-types";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "@effect/vitest";

import { d1Catalog } from "#features/import/core/catalog-store-d1.ts";
import { CURRENT_EMBEDDING_VERSION } from "#shared/lib/ai/embeddings.ts";

import { freshD1 } from "../../../../tests/support/d1.ts";
import { fakeVectorize } from "../../../../tests/support/vectorize.ts";
import { reconcileCatalog } from "./vector-sync.ts";

let db: D1Database;
let dispose: (() => Promise<void>) | undefined;

beforeAll(async () => {
  ({ db, dispose } = await freshD1());
}, 60_000);

afterAll(async () => {
  await dispose?.();
});

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM vector_metadata_sync"),
    db.prepare("DELETE FROM vector_sync"),
    db.prepare("DELETE FROM events"),
  ]);
});

describe("Vectorize scope and ends_at metadata reconciliation", () => {
  it("backfills scope and ends_at metadata on existing vectors without regenerating embeddings", async () => {
    const id = "99999999-9999-4999-8999-999999999999";
    await db
      .prepare(
        `INSERT INTO events (
           id, name, starts_at, ends_at, status, scope, categories, is_free, source,
           search_document, embedding_version, created_at, updated_at
         ) VALUES (?, 'Concierto Vector', '2027-07-01T23:00:00.000Z', '2027-07-02T01:30:00.000Z',
           'scheduled', 'in', '["music"]', 0, 'instagram', 'Concierto Vector', ?,
           '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
      )
      .bind(id, CURRENT_EMBEDDING_VERSION)
      .run();

    const { index, vectors } = fakeVectorize();
    vectors.set(id, {
      id,
      values: [0.1, 0.2, 0.3],
      metadata: {
        status: "scheduled",
        starts_at: Date.parse("2027-07-01T23:00:00.000Z"),
      },
    });

    let embedCalls = 0;
    const result = await reconcileCatalog(db, index, {
      embed: async () => {
        embedCalls++;
        return {
          embedding: [0.9, 0.9, 0.9],
          searchDocument: "Concierto Vector",
        };
      },
      embedText: async () => {
        embedCalls++;
        return [0.9, 0.9, 0.9];
      },
    });

    expect(embedCalls).toBe(0);
    expect(result.metadataUpdated).toBe(1);
    expect(vectors.get(id)).toEqual({
      id,
      values: [0.1, 0.2, 0.3],
      metadata: {
        status: "scheduled",
        starts_at: Date.parse("2027-07-01T23:00:00.000Z"),
        ends_at: Date.parse("2027-07-02T01:30:00.000Z"),
        scope: "in",
      },
    });
  });

  it("syncs ends_at changes and explicit null clears through CatalogStore and retries failures via metadata-only reconcile", async () => {
    const id = "88888888-8888-4888-8888-888888888888";
    const start = "2027-08-01T23:00:00.000Z";
    const initialEnd = "2027-08-02T01:00:00.000Z";
    const updatedEnd = "2027-08-02T02:30:00.000Z";
    await db
      .prepare(
        `INSERT INTO events (
           id, name, starts_at, ends_at, status, scope, categories, is_free, source,
           search_document, embedding_version, created_at, updated_at
         ) VALUES (?, 'Noche de Jazz', ?, ?, 'scheduled', 'in', '["music"]', 0, 'luma',
           'Noche de Jazz', ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
      )
      .bind(id, start, initialEnd, CURRENT_EMBEDDING_VERSION)
      .run();

    const { index, vectors, failUpserts } = fakeVectorize();
    vectors.set(id, {
      id,
      values: [0.4, 0.5, 0.6],
      metadata: {
        status: "scheduled",
        starts_at: Date.parse(start),
        ends_at: Date.parse(initialEnd),
        scope: "in",
      },
    });

    const catalog = d1Catalog(db, index);

    // Changing only ends_at updates Vectorize metadata immediately and preserves values.
    await catalog.updateEvent(id, { ends_at: updatedEnd });
    expect(vectors.get(id)).toEqual({
      id,
      values: [0.4, 0.5, 0.6],
      metadata: {
        status: "scheduled",
        starts_at: Date.parse(start),
        ends_at: Date.parse(updatedEnd),
        scope: "in",
      },
    });
    expect(
      await db
        .prepare("SELECT event_id FROM vector_sync WHERE event_id = ?")
        .bind(id)
        .first()
    ).toBeNull();
    expect(
      await db
        .prepare("SELECT event_id FROM vector_metadata_sync WHERE event_id = ?")
        .bind(id)
        .first()
    ).toBeNull();

    // Clearing ends_at to null sets Vectorize ends_at metadata to 0 and preserves values.
    await catalog.updateEvent(id, { ends_at: null });
    expect(vectors.get(id)).toEqual({
      id,
      values: [0.4, 0.5, 0.6],
      metadata: {
        status: "scheduled",
        starts_at: Date.parse(start),
        ends_at: 0,
        scope: "in",
      },
    });
    expect(
      await db
        .prepare("SELECT event_id FROM vector_sync WHERE event_id = ?")
        .bind(id)
        .first()
    ).toBeNull();
    expect(
      await db
        .prepare("SELECT event_id FROM vector_metadata_sync WHERE event_id = ?")
        .bind(id)
        .first()
    ).toBeNull();

    // If Vectorize fails on an ends_at-only write, it routes to vector_metadata_sync (not vector_sync)
    // so nightly reconcile repairs metadata without calling the embedding model.
    failUpserts(1);
    const failed = await catalog.updateEvent(id, { ends_at: updatedEnd });
    expect(failed.vectorFailure).toBeDefined();
    expect(
      await db
        .prepare("SELECT event_id FROM vector_sync WHERE event_id = ?")
        .bind(id)
        .first()
    ).toBeNull();
    expect(
      await db
        .prepare("SELECT event_id FROM vector_metadata_sync WHERE event_id = ?")
        .bind(id)
        .first()
    ).toEqual({ event_id: id });

    let embedCalls = 0;
    const reconciled = await reconcileCatalog(db, index, {
      embed: async () => {
        embedCalls++;
        return { embedding: [0.9, 0.9, 0.9], searchDocument: "Noche de Jazz" };
      },
      embedText: async () => {
        embedCalls++;
        return [0.9, 0.9, 0.9];
      },
    });
    expect(embedCalls).toBe(0);
    expect(reconciled.resynced).toBe(0);
    expect(reconciled.metadataUpdated).toBe(1);
    expect(vectors.get(id)).toEqual({
      id,
      values: [0.4, 0.5, 0.6],
      metadata: {
        status: "scheduled",
        starts_at: Date.parse(start),
        ends_at: Date.parse(updatedEnd),
        scope: "in",
      },
    });
    expect(
      await db
        .prepare("SELECT event_id FROM vector_metadata_sync WHERE event_id = ?")
        .bind(id)
        .first()
    ).toBeNull();
  });

  it("skips read-back on re-embedded vectors to avoid stale-read overwrites while keeping newer scope repairs queued", async () => {
    const id = "77777777-7777-4777-8777-777777777777";
    const start = "2027-09-01T23:00:00.000Z";
    await db
      .prepare(
        `INSERT INTO events (
           id, name, starts_at, ends_at, status, scope, categories, is_free, source,
           search_document, embedding_version, created_at, updated_at
         ) VALUES (?, 'Ciclo de Cine', ?, NULL, 'scheduled', NULL, '["film"]', 0, 'passline',
           NULL, 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
      )
      .bind(id, start)
      .run();

    const { index, vectors } = fakeVectorize();
    // Seed an older vector that an eventually consistent getByIds would still return right after step 1.
    const staleSnapshot = {
      id,
      values: [0.1, 0.1, 0.1],
      metadata: {
        status: "scheduled",
        starts_at: Date.parse(start),
      },
    };
    vectors.set(id, staleSnapshot);

    const originalUpsert = index.upsert.bind(index);
    const originalGetByIds = index.getByIds.bind(index);
    let simulateStaleRead = true;
    let scopeUpdated = false;
    vi.spyOn(index, "getByIds").mockImplementation(async (ids) => {
      if (simulateStaleRead && ids.includes(id)) return [staleSnapshot];
      return originalGetByIds(ids);
    });
    vi.spyOn(index, "upsert").mockImplementation(async (items) => {
      const res = await originalUpsert(items);
      // Simulate the hourly scope job writing scope = 'in' right after step 1 upserts the fresh embedding.
      if (!scopeUpdated) {
        scopeUpdated = true;
        await db
          .prepare("UPDATE events SET scope = 'in' WHERE id = ?")
          .bind(id)
          .run();
      }
      return res;
    });

    const first = await reconcileCatalog(db, index, {
      embed: async () => ({
        embedding: [0.2, 0.3, 0.4],
        searchDocument: "Ciclo de Cine",
      }),
    });

    expect(first.reembedded).toBe(1);
    expect(first.checked).toBe(0);
    // Fresh embedding values must survive untouched (no stale getByIds read-back overwrite).
    expect(vectors.get(id)).toEqual({
      id,
      values: [0.2, 0.3, 0.4],
      metadata: {
        status: "scheduled",
        starts_at: Date.parse(start),
        ends_at: 0,
        scope: "unknown",
      },
    });
    // The concurrent scope update remains queued for the next reconcile run.
    expect(
      await db
        .prepare("SELECT event_id FROM vector_metadata_sync WHERE event_id = ?")
        .bind(id)
        .first()
    ).toEqual({ event_id: id });

    // Once Vectorize reflects the fresh vector, the next reconcile syncs scope without re-embedding.
    simulateStaleRead = false;
    let embedCalls = 0;
    const second = await reconcileCatalog(db, index, {
      embed: async () => {
        embedCalls++;
        return { embedding: [0.9, 0.9, 0.9], searchDocument: "Ciclo de Cine" };
      },
      embedText: async () => {
        embedCalls++;
        return [0.9, 0.9, 0.9];
      },
    });

    expect(embedCalls).toBe(0);
    expect(second.metadataUpdated).toBe(1);
    expect(vectors.get(id)).toEqual({
      id,
      values: [0.2, 0.3, 0.4],
      metadata: {
        status: "scheduled",
        starts_at: Date.parse(start),
        ends_at: 0,
        scope: "in",
      },
    });
    expect(
      await db
        .prepare("SELECT event_id FROM vector_metadata_sync WHERE event_id = ?")
        .bind(id)
        .first()
    ).toBeNull();
  });

  it("clears a pre-existing vector_metadata_sync entry when step 1 upserts the same scope snapshot", async () => {
    const id = "66666666-6666-4666-8666-666666666666";
    const start = "2027-09-02T23:00:00.000Z";
    await db
      .prepare(
        `INSERT INTO events (
           id, name, starts_at, ends_at, status, scope, categories, is_free, source,
           search_document, embedding_version, created_at, updated_at
         ) VALUES (?, 'Muestra Fotográfica', ?, NULL, 'scheduled', NULL, '["art"]', 1, 'instagram',
           NULL, 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
      )
      .bind(id, start)
      .run();
    // Scope was judged earlier, queueing vector_metadata_sync before nightly re-embedding runs.
    await db
      .prepare("UPDATE events SET scope = 'in' WHERE id = ?")
      .bind(id)
      .run();
    expect(
      await db
        .prepare("SELECT event_id FROM vector_metadata_sync WHERE event_id = ?")
        .bind(id)
        .first()
    ).toEqual({ event_id: id });

    const { index, vectors } = fakeVectorize();
    const getByIdsSpy = vi.spyOn(index, "getByIds");
    const result = await reconcileCatalog(db, index, {
      embed: async () => ({
        embedding: [0.5, 0.6, 0.7],
        searchDocument: "Muestra Fotográfica",
      }),
    });

    expect(result.reembedded).toBe(1);
    expect(result.checked).toBe(0);
    expect(getByIdsSpy).not.toHaveBeenCalled();
    expect(vectors.get(id)).toEqual({
      id,
      values: [0.5, 0.6, 0.7],
      metadata: {
        status: "scheduled",
        starts_at: Date.parse(start),
        ends_at: 0,
        scope: "in",
      },
    });
    expect(
      await db
        .prepare("SELECT event_id FROM vector_metadata_sync WHERE event_id = ?")
        .bind(id)
        .first()
    ).toBeNull();
  });
});
