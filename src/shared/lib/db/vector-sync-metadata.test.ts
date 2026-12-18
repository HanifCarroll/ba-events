import type { D1Database, Vectorize } from "@cloudflare/workers-types";
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";

import { freshD1 } from "../../../../tests/support/d1.ts";
import { reconcileCatalog } from "./vector-sync.ts";

let db: D1Database;
let dispose: (() => Promise<void>) | undefined;

beforeAll(async () => {
  ({ db, dispose } = await freshD1());
}, 60_000);

afterAll(async () => {
  await dispose?.();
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
           'scheduled', 'in', '["music"]', 0, 'instagram', 'Concierto Vector', 5,
           '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
      )
      .bind(id)
      .run();

    const stored = new Map<
      string,
      { id: string; values: number[]; metadata: Record<string, unknown> }
    >([
      [
        id,
        {
          id,
          values: [0.1, 0.2, 0.3],
          metadata: {
            status: "scheduled",
            starts_at: Date.parse("2027-07-01T23:00:00.000Z"),
          },
        },
      ],
    ]);

    const vectors = {
      getByIds: async (ids: string[]) =>
        ids.flatMap((key) => {
          const hit = stored.get(key);
          return hit ? [hit] : [];
        }),
      upsert: async (
        items: Array<{
          id: string;
          values: number[];
          metadata?: Record<string, unknown>;
        }>
      ) => {
        for (const item of items) {
          stored.set(item.id, {
            id: item.id,
            values: [...item.values],
            metadata: item.metadata ?? {},
          });
        }
        return { count: items.length };
      },
      deleteByIds: async () => ({ count: 0 }),
    } as unknown as Vectorize;

    let embedCalls = 0;
    const result = await reconcileCatalog(db, vectors, {
      embed: async () => {
        embedCalls++;
        return {
          embedding: [0.1, 0.2, 0.3],
          searchDocument: "Concierto Vector",
        };
      },
      embedText: async () => {
        embedCalls++;
        return [0.1, 0.2, 0.3];
      },
    });

    expect(embedCalls).toBe(0);
    expect(result.metadataUpdated).toBe(1);
    expect(stored.get(id)?.metadata).toEqual({
      status: "scheduled",
      starts_at: Date.parse("2027-07-01T23:00:00.000Z"),
      ends_at: Date.parse("2027-07-02T01:30:00.000Z"),
      scope: "in",
    });
  });
});
