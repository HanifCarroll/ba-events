/** Executes cultural_entities, event_background, and venue_profiles queries against Miniflare D1. */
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

import { freshD1 } from "../../../../tests/support/d1.ts";
import {
  CULTURAL_ENTITY_WORK_TTL_MS,
  VENUE_PROFILE_TTL_MS,
  buildCulturalEntityKey,
  readConfirmedEventBackgrounds,
  readCulturalEntity,
  readEventBackground,
  readVenueProfile,
  upsertCulturalEntity,
  upsertEventBackground,
  upsertVenueProfile,
} from "./store.server.ts";

let db: D1Database;
let dispose: () => Promise<void>;

beforeAll(async () => {
  ({ db, dispose } = await freshD1());
}, 60_000);

afterAll(async () => {
  await dispose();
});

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM event_background"),
    db.prepare("DELETE FROM cultural_entities"),
    db.prepare("DELETE FROM venue_profiles"),
    db.prepare("DELETE FROM events"),
    db.prepare("DELETE FROM venues"),
  ]);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("background store on D1", () => {
  it("stores, reads, expires, and prunes cultural_entities", async () => {
    const t0 = Date.UTC(2026, 11, 8, 12, 0, 0);
    const key = buildCulturalEntityKey({
      entityKind: "work",
      workType: "film",
      canonicalName: "Los inútiles",
      creator: "Federico Fellini",
    });

    await upsertCulturalEntity(
      db,
      {
        entityKey: key,
        entityKind: "work",
        workType: "film",
        canonicalName: "I Vitelloni",
        creator: "Federico Fellini",
        year: 1953,
        country: "Italy",
        originalTitle: "I vitelloni",
        runtimeMinutes: 103,
        originalLanguage: "it",
        genres: ["Drama"],
        summaryEs: "Cinco jóvenes ociosos en una ciudad costera italiana.",
        summaryEn: "Five aimless young men in a small Italian coastal town.",
        externalLinks: {
          youtubeTrailerUrl: "https://www.youtube.com/watch?v=demo123",
        },
        sources: [
          {
            title: "I Vitelloni",
            domain: "themoviedb.org",
            url: "https://www.themoviedb.org/movie/10347",
          },
        ],
        matchConfidence: "confirmed",
      },
      t0
    );

    const loaded = await readCulturalEntity(db, key, t0 + 1_000);
    expect(loaded).toMatchObject({
      canonicalName: "I Vitelloni",
      year: 1953,
      runtimeMinutes: 103,
      matchConfidence: "confirmed",
    });

    expect(
      await readCulturalEntity(db, key, t0 + CULTURAL_ENTITY_WORK_TTL_MS + 1)
    ).toBeNull();

    const freshKey = buildCulturalEntityKey({
      entityKind: "artist",
      workType: "music",
      canonicalName: "Trio Sintético",
      creator: null,
    });
    await upsertCulturalEntity(
      db,
      {
        entityKey: freshKey,
        entityKind: "artist",
        workType: "music",
        canonicalName: "Trio Sintético",
        creator: null,
        year: null,
        country: "Argentina",
        originalTitle: null,
        runtimeMinutes: null,
        originalLanguage: null,
        genres: ["jazz"],
        summaryEs: "Trío instrumental porteño.",
        summaryEn: "Buenos Aires instrumental trio.",
        externalLinks: {},
        sources: [],
        matchConfidence: "confirmed",
      },
      t0 + CULTURAL_ENTITY_WORK_TTL_MS + 10_000
    );

    const prunedCount = await db
      .prepare(
        "SELECT count(*) AS n FROM cultural_entities WHERE entity_key = ?"
      )
      .bind(key)
      .first<number>("n");
    expect(prunedCount).toBe(0);
  });

  it("never persists search_text for unverified_title and cascades on event/venue delete", async () => {
    await db
      .prepare(
        "INSERT INTO venues (id, name, neighborhood) VALUES ('v-1', 'Sala Demo', 'Almagro')"
      )
      .run();
    await db
      .prepare(
        "INSERT INTO events (id, name, starts_at, venue_id, source, status) VALUES ('e-conf', 'Obra Confirmada', '2030-01-10T23:00:00.000Z', 'v-1', 'instagram', 'scheduled')"
      )
      .run();
    await db
      .prepare(
        "INSERT INTO events (id, name, starts_at, venue_id, source, status) VALUES ('e-unver', 'Título Genérico', '2030-01-11T23:00:00.000Z', 'v-1', 'instagram', 'scheduled')"
      )
      .run();

    await upsertEventBackground(db, {
      eventId: "e-conf",
      status: "completed",
      matchConfidence: "confirmed",
      matchSignals: ["alternativa_venue_match", "llm_verified"],
      entityKeys: ["k1"],
      contextEs: "Comedia dramática independiente.",
      contextEn: "Independent dramedy.",
      structuredFacts: { genres: ["drama"], vibeTags: ["intimate"] },
      sources: [
        {
          title: "Obra Confirmada",
          domain: "alternativateatral.com",
          url: "https://www.alternativateatral.com/obra1-demo",
        },
      ],
      searchText: "Independent dramedy. Comedia dramática independiente.",
      sourceFingerprint: "fp-1",
    });

    await upsertEventBackground(db, {
      eventId: "e-unver",
      status: "completed",
      matchConfidence: "unverified_title",
      matchSignals: [],
      entityKeys: ["k2"],
      contextEs: "Posible coincidencia sin confirmar.",
      contextEn: "Possible unconfirmed match.",
      structuredFacts: { genres: [], vibeTags: [] },
      sources: [
        {
          title: "Título Genérico",
          domain: "es.wikipedia.org",
          url: "https://es.wikipedia.org/wiki/Demo",
        },
      ],
      searchText:
        "Should be stripped because matchConfidence is unverified_title",
      sourceFingerprint: "fp-2",
    });

    const unverified = await readEventBackground(db, "e-unver");
    expect(unverified?.searchText).toBeNull();

    const confirmedMap = await readConfirmedEventBackgrounds(db, [
      "e-conf",
      "e-unver",
    ]);
    expect(confirmedMap.size).toBe(1);
    expect(confirmedMap.get("e-conf")?.contextEn).toBe("Independent dramedy.");

    const t0 = Date.UTC(2026, 11, 8, 12, 0, 0);
    await upsertVenueProfile(
      db,
      {
        venueId: "v-1",
        status: "completed",
        summaryEs: "Sala independiente en Almagro.",
        summaryEn: "Independent theater room in Almagro.",
        spaceType: "independent_theater",
        logistics: { seating: "seated", vibeTags: ["intimate"] },
        sources: [
          {
            title: "Sala Demo",
            domain: "alternativateatral.com",
            url: "https://www.alternativateatral.com/espacio1-sala-demo",
          },
        ],
      },
      t0
    );
    expect(await readVenueProfile(db, "v-1", t0 + 1_000)).toMatchObject({
      spaceType: "independent_theater",
    });
    expect(
      await readVenueProfile(db, "v-1", t0 + VENUE_PROFILE_TTL_MS + 1)
    ).toBeNull();

    await db.prepare("DELETE FROM events WHERE id = 'e-conf'").run();
    expect(await readEventBackground(db, "e-conf")).toBeNull();

    await db.prepare("DELETE FROM venues WHERE id = 'v-1'").run();
    expect(await readVenueProfile(db, "v-1", t0 + 1_000)).toBeNull();
  });

  it("skips writes when DB_READ_ONLY=1", async () => {
    vi.stubEnv("DB_READ_ONLY", "1");
    await db
      .prepare("INSERT INTO venues (id, name) VALUES ('v-ro', 'Sala RO')")
      .run();
    await upsertVenueProfile(db, {
      venueId: "v-ro",
      status: "completed",
      summaryEs: "Texto.",
      summaryEn: "Text.",
      spaceType: "other",
      logistics: { vibeTags: [] },
      sources: [],
    });
    expect(await readVenueProfile(db, "v-ro")).toBeNull();
  });
});
