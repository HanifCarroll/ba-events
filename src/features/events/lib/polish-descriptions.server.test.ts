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

import { freshD1 } from "../../../../tests/support/d1.ts";
import { polishEventDescriptionsBatch } from "./polish-descriptions.server.ts";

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
      "publisher_field_lock",
      "publisher_catalog_fixes",
      "event_intake_protection",
      "intake_plans",
      "intake_candidates",
      "events",
      "venues",
    ].map((table) => db.prepare(`DELETE FROM ${table}`))
  );
});

const FUTURE = "2030-05-10T22:00:00.000Z";
const NOW = new Date("2030-05-01T12:00:00.000Z");

describe("polishEventDescriptionsBatch", () => {
  it("formats intake-protected Spanish descriptions into paragraphs and backfills full English text", async () => {
    const rawEs =
      "Inauguración de muestra fotográfica sobre el agua. Artistas: Ana Uno y Sol Dos. Curaduría: Luz Tres. Sala del primer piso.";
    await db
      .prepare(
        `INSERT INTO events (id, name, source, starts_at, status, description_es, description_display_es, description_summary_es)
         VALUES ('evt-ig', 'Muestra Agua', 'instagram', ?, 'scheduled', ?, ?, 'Muestra fotográfica sobre el agua.')`
      )
      .bind(FUTURE, rawEs, rawEs)
      .run();
    await db
      .prepare(
        `INSERT INTO intake_candidates (id, revision, payload) VALUES ('cand-1', 1, '{}')`
      )
      .run();
    await db
      .prepare(
        `INSERT INTO intake_plans (id, candidate_id, revision, action, event_id, payload, evidence, reasons)
         VALUES ('plan-1', 'cand-1', 1, 'create', 'evt-ig', '{}', '[]', '[]')`
      )
      .run();
    await db
      .prepare(
        `INSERT INTO event_intake_protection (event_id, fields, plan_id, authority, observed_at)
         VALUES ('evt-ig', '["name","description_es","description_display_es","description_en","description_display_en"]', 'plan-1', 2, '2030-05-01T00:00:00.000Z')`
      )
      .run();

    const formatParagraphs = vi.fn(async () => null);
    const translate = vi.fn(async (text: string) =>
      text.includes("\n\n")
        ? "Opening of a photography show about water.\n\nArtists: Ana Uno and Sol Dos. Curated by: Luz Tres.\n\nFirst-floor gallery."
        : "Photography show about water."
    );
    const generateSummary = vi.fn(async () => "Unused summary.");

    const result = await polishEventDescriptionsBatch(db, {
      now: NOW,
      formatParagraphs,
      translate,
      generateSummary,
    });

    expect(result).toEqual({
      scanned: 1,
      updated: 1,
      formatted: 1,
      translated: 1,
      skippedLocked: 0,
      failed: 0,
      lastId: "evt-ig",
      hasMore: false,
    });

    const saved = await db
      .prepare(
        `SELECT description_es, description_en, description_display_es, description_display_en, description_summary_en
         FROM events WHERE id = 'evt-ig'`
      )
      .first<Record<string, string | null>>();

    expect(saved).toEqual({
      description_es: rawEs,
      description_en:
        "Opening of a photography show about water.\n\nArtists: Ana Uno and Sol Dos. Curated by: Luz Tres.\n\nFirst-floor gallery.",
      description_display_es:
        "Inauguración de muestra fotográfica sobre el agua.\n\nArtistas: Ana Uno y Sol Dos. Curaduría: Luz Tres.\n\nSala del primer piso.",
      description_display_en:
        "Opening of a photography show about water.\n\nArtists: Ana Uno and Sol Dos. Curated by: Luz Tres.\n\nFirst-floor gallery.",
      description_summary_en: "Photography show about water.",
    });
  });

  it("respects publisher_field_lock without aborting and skips already-polished rows on repeat", async () => {
    const rawEs =
      "Primera oración de concierto acústico en sala íntima. Artistas: Trío Sur. Sala Principal.";
    await db
      .prepare(
        `INSERT INTO events (id, name, source, starts_at, status, description_es, description_display_es, description_summary_es)
         VALUES ('evt-locked', 'Concierto Sur', 'passline', ?, 'scheduled', ?, ?, 'Concierto acústico.')`
      )
      .bind(FUTURE, rawEs, rawEs)
      .run();
    await db
      .prepare(
        `INSERT INTO publisher_field_lock (event_id, field, operation)
         VALUES ('evt-locked', 'description_display_es', 'op-1')`
      )
      .run();

    const translate = vi.fn(async (text: string) =>
      text === "Concierto acústico."
        ? "Acoustic concert."
        : "First sentence of acoustic concert."
    );

    const first = await polishEventDescriptionsBatch(db, {
      now: NOW,
      formatParagraphs: vi.fn(async () => null),
      translate,
      generateSummary: vi.fn(async () => null),
    });

    expect(first).toMatchObject({
      scanned: 1,
      updated: 1,
      translated: 1,
      failed: 0,
    });

    const saved = await db
      .prepare(
        "SELECT description_display_es, description_display_en FROM events WHERE id = ?"
      )
      .bind("evt-locked")
      .first<{
        description_display_es: string;
        description_display_en: string;
      }>();
    expect(saved?.description_display_es).toBe(rawEs);
    expect(saved?.description_display_en).toBe(
      "First sentence of acoustic concert."
    );

    const secondTranslate = vi.fn(async () => "Should not run.");
    const second = await polishEventDescriptionsBatch(db, {
      now: NOW,
      formatParagraphs: vi.fn(async () => null),
      translate: secondTranslate,
      generateSummary: vi.fn(async () => null),
    });
    expect(second).toMatchObject({ scanned: 1, updated: 0, translated: 0 });
    expect(secondTranslate).not.toHaveBeenCalled();
  });

  it("supports keyset pagination across batches without revisiting rows", async () => {
    for (const id of ["evt-1", "evt-2", "evt-3"]) {
      await db
        .prepare(
          `INSERT INTO events (id, name, source, starts_at, status, description_es, description_display_es, description_summary_es)
           VALUES (?, ?, 'instagram', ?, 'scheduled', 'Noche de jazz.', 'Noche de jazz.', 'Noche de jazz.')`
        )
        .bind(id, id, FUTURE)
        .run();
    }

    const translate = vi.fn(async () => "Jazz night.");
    const page1 = await polishEventDescriptionsBatch(db, {
      now: NOW,
      limit: 2,
      translate,
      formatParagraphs: vi.fn(async () => null),
      generateSummary: vi.fn(async () => null),
    });
    expect(page1).toMatchObject({
      scanned: 2,
      updated: 2,
      lastId: "evt-2",
      hasMore: true,
    });

    const page2 = await polishEventDescriptionsBatch(db, {
      now: NOW,
      limit: 2,
      afterId: page1.lastId ?? undefined,
      translate,
      formatParagraphs: vi.fn(async () => null),
      generateSummary: vi.fn(async () => null),
    });
    expect(page2).toMatchObject({
      scanned: 1,
      updated: 1,
      lastId: "evt-3",
      hasMore: false,
    });
  });
});
