/** Exercise real import, settlement, and storage on local D1, with synthetic catalogs and no network. */
import assert from "node:assert/strict";

import { afterAll, beforeAll, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { vi } from "vitest";

import { freshD1 } from "../../../../tests/support/d1.ts";
import { fakeVectorize } from "../../../../tests/support/vectorize.ts";
import { d1Catalog } from "./catalog-store-d1.ts";
import type { CatalogStore } from "./catalog-store.ts";

const day = (offset: number, hour = 20) =>
  new Date(Date.UTC(2030, 0, 10 + offset, hour + 3)).toISOString();
let embeds = 0;
vi.mock("#shared/lib/ai/embeddings.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#shared/lib/ai/embeddings.ts")>()),
  CURRENT_EMBEDDING_VERSION: 2,
  generateEmbedding: async () => {
    throw new Error("not in this fixture");
  },
  embedEventWithDocument: async (event: { name: string }) => {
    embeds++;
    return { embedding: [embeds, 0.5], searchDocument: `doc ${event.name}` };
  },
}));
vi.mock("#features/events/lib/description-presentation.server.ts", () => ({
  buildDescriptionPresentationFields: async () => ({
    description_display_es: "Texto.",
    description_display_en: "Text.",
    description_summary_es: null,
    description_summary_en: null,
  }),
}));
vi.mock("#features/import/scrapers/ai-categorizer.ts", () => ({
  categorizeEventsBatchWithStats: async (events: unknown[]) => ({
    categories: events.map(() => "music"),
    stats: { successful: events.length, fallback: 0 },
  }),
}));
vi.mock("#features/import/core/nominatim.ts", () => ({
  delayEffect: () => Effect.void,
  isAddressLikeVenueName: () => false,
  lookupBusinessAtAddressEffect: () =>
    Effect.succeed({ name: null, neighborhood: null, fullAddress: null }),
  lookupNeighborhoodTieredEffect: (input: { neighborhood?: string | null }) =>
    Effect.succeed({
      neighborhood: input.neighborhood ?? null,
      method: "direct",
    }),
}));

// Synthetic catalogs: a public venue, a hidden-location event, a barrio-named venue with and without an address, a
// blocklisted event. Each source maps them to its own shape.
const luma = (hiddenNow: boolean) => [
  {
    api_id: "evt-public",
    url: "https://luma.com/public",
    name: "Noche Sintética",
    description: "Jazz.",
    start_at: day(0),
    end_at: null,
    timezone: "America/Argentina/Buenos_Aires",
    venue: {
      name: "Sala Sintética",
      address: "Calle Norte 100",
      city: "Palermo",
      latitude: null,
      longitude: null,
      full_address: "Calle Norte 100, CABA",
    },
    location_hidden: false,
    cover_url: null,
    is_free: true,
    price: null,
    host: null,
    guest_count: 1,
  },
  {
    api_id: "evt-hidden",
    url: "https://luma.com/hidden",
    name: "Cena Privada Sintética",
    description: "Cena.",
    start_at: day(1),
    end_at: null,
    timezone: "America/Argentina/Buenos_Aires",
    venue: hiddenNow
      ? null
      : {
          name: "Sala Sintética",
          address: "Calle Norte 100",
          city: "Palermo",
          latitude: null,
          longitude: null,
          full_address: "Calle Norte 100, CABA",
        },
    location_hidden: hiddenNow,
    cover_url: null,
    is_free: true,
    price: null,
    host: null,
    guest_count: 1,
  },
  {
    api_id: "evt-barrio",
    url: "https://luma.com/barrio",
    name: "Feria Sintética",
    description: "Feria.",
    start_at: day(2),
    end_at: null,
    timezone: "America/Argentina/Buenos_Aires",
    venue: {
      name: "San Telmo",
      address: null,
      city: "San Telmo",
      latitude: null,
      longitude: null,
      full_address: null,
    },
    location_hidden: false,
    cover_url: null,
    is_free: true,
    price: null,
    host: null,
    guest_count: 1,
  },
  {
    api_id: "evt-blocked",
    url: "https://luma.com/blocked",
    name: "Gran PROMO Sintética",
    description: "x",
    start_at: day(3),
    end_at: null,
    timezone: "America/Argentina/Buenos_Aires",
    venue: null,
    location_hidden: null,
    cover_url: null,
    is_free: true,
    price: null,
    host: null,
    guest_count: 1,
  },
];
const meetupEvent = (
  id: string,
  name: string,
  offset: number,
  venue: { name: string; address: string | null } | null
) => ({
  id,
  name,
  description: "Meetup sintético.",
  dateTime: day(offset),
  endTime: null,
  timezone: "America/Argentina/Buenos_Aires",
  eventUrl: `https://www.meetup.com/synthetic/events/${id}/`,
  imageUrl: null,
  isOnline: false,
  status: "scheduled",
  venue: venue && { ...venue, city: "Buenos Aires", lat: null, lng: null },
  group: { name: "Synthetic", urlname: "synthetic", rating: null },
  attendeeCount: 1,
  category: null,
  isRecurring: false,
  recurrencePattern: null,
  price: null,
  currency: null,
});
const meetup = (hiddenNow: boolean) => [
  meetupEvent("101", "Noche Sintética", 0, {
    name: "Sala Sintética",
    address: "Calle Norte 100",
  }),
  meetupEvent(
    "102",
    "Cena Privada Sintética",
    1,
    hiddenNow
      ? { name: "Register to See Address", address: null }
      : { name: "Sala Sintética", address: "Calle Norte 100" }
  ),
  meetupEvent("103", "Feria Sintética", 2, {
    name: "San Telmo",
    address: null,
  }),
  meetupEvent("104", "Gran PROMO Sintética", 3, null),
];
const tourismEvent = (
  name: string,
  whenText: string,
  venueName: string,
  address: string | null,
  neighborhood = "Palermo"
) => ({
  name,
  category: "Música",
  isFree: true,
  whenText,
  venueName,
  neighborhood,
  address,
  coordinates: null,
  description: "Turismo sintético.",
  moreInfoUrl: `https://turismo.buenosaires.gob.ar/es/${encodeURIComponent(name)}`,
});
const tourism = (hiddenNow: boolean) => [
  tourismEvent(
    "Noche Sintética",
    "Lunes 10, 20:30 h.",
    "Sala Sintética",
    "Calle Norte 100"
  ),
  tourismEvent(
    "Cena Privada Sintética",
    "Martes 11, 20:30 h.",
    hiddenNow ? "TBA" : "Sala Sintética",
    hiddenNow ? null : "Calle Norte 100"
  ),
  tourismEvent(
    "Feria Sintética",
    "Miércoles 12, 20:30 h.",
    "San Telmo",
    null,
    "San Telmo"
  ),
  tourismEvent(
    "Gran PROMO Sintética",
    "Jueves 13, 20:30 h.",
    "Sala Sintética",
    "Calle Norte 100"
  ),
];

let hiddenNow = false;
vi.mock("#features/import/scrapers/luma/api.ts", () => ({
  fetchLumaEvents: async () => luma(hiddenNow),
}));
vi.mock("#features/import/scrapers/meetup/browser-scraper.ts", () => ({
  scrapeMeetupCatalog: async () => ({
    events: meetup(hiddenNow),
    observedAt: null,
  }),
  filterInPersonEvents: <T extends { isOnline: boolean }>(events: T[]) =>
    events.filter((event) => !event.isOnline),
  filterByDateRange: <T>(events: T[]) => events,
}));
vi.mock("#features/import/scrapers/meetup/detail.ts", () => ({
  enrichMeetupEventsWithDetails: async () => {},
}));
vi.mock("#features/import/scrapers/ba-tourism/browser-scraper.ts", () => ({
  scrapeBATourismEventsWithBrowser: async () => ({
    events: tourism(hiddenNow),
    weekContext: {
      startDate: new Date(2030, 0, 10),
      endDate: new Date(2030, 0, 16),
    },
  }),
}));

const coordinators = {
  luma: (catalog: CatalogStore) =>
    Effect.promise(() => import("./luma.ts")).pipe(
      Effect.flatMap((mod) =>
        mod.processLumaImportEffect(catalog, {
          scrapeRunId: null,
        })
      )
    ),
  meetup: (catalog: CatalogStore) =>
    Effect.promise(() => import("./meetup.ts")).pipe(
      Effect.flatMap((mod) =>
        mod.processMeetupImportEffect(catalog, {
          startDate: "2030-01-01",
          endDate: "2030-02-01",
          expandRecurringWeeks: 0,
          openBrowser: () => Promise.reject(new Error("mocked")),
        })
      )
    ),
  "ba-tourism": (catalog: CatalogStore) =>
    Effect.promise(() => import("./ba-tourism.ts")).pipe(
      Effect.flatMap((mod) =>
        mod.processBATourismImportEffect(catalog, {
          referenceDate: new Date(2030, 0, 10),
          openBrowser: () => Promise.reject(new Error("mocked")),
        })
      )
    ),
};

let fixture: Awaited<ReturnType<typeof freshD1>>;
beforeAll(async () => {
  fixture = await freshD1();
}, 60_000);
afterAll(async () => {
  await fixture?.dispose();
});

it.live.each(Object.entries(coordinators))(
  "imports and updates %s on D1 and Vectorize without duplicating events",
  ([source, run]) =>
    Effect.gen(function* () {
      const { db } = fixture;
      hiddenNow = false;
      yield* Effect.promise(() =>
        db.batch(
          ["venue_review_queue", "events", "venues", "import_blocklist"].map(
            (table) => db.prepare(`DELETE FROM ${table}`)
          )
        )
      );
      const { index, vectors } = fakeVectorize();
      yield* Effect.promise(() =>
        db
          .prepare(
            "INSERT INTO import_blocklist (id, pattern, target_field, source) VALUES ('b', 'promo', 'event_name', 'all')"
          )
          .run()
      );
      const events = () =>
        Effect.promise(() =>
          db
            .prepare(`SELECT e.id, e.name, e.venue_id, e.location_hidden, e.location_tba,
    e.description_es, e.description_en, e.categories, e.facets, e.enrichment_status, e.search_document,
    e.embedding_version, e.status, v.name AS venue_name FROM events e LEFT JOIN venues v ON v.id = e.venue_id
    ORDER BY e.starts_at`)
            .all<Record<string, unknown>>()
            .then((r) => r.results)
        );

      const first = yield* run(d1Catalog(db, index));
      let rows = yield* events();
      expect(first).toMatchObject({ eventsInserted: 3, eventsSkipped: 0 });
      assert.deepEqual(
        rows.map((row) => row.name),
        ["Noche Sintética", "Cena Privada Sintética", "Feria Sintética"],
        "the blocklisted event is filtered out"
      );
      const [publicEvent, hiddenEvent, barrioEvent] = rows;
      assert.equal(publicEvent.venue_name, "Sala Sintética");
      assert.equal(
        hiddenEvent.venue_id,
        publicEvent.venue_id,
        "same name and address share one venue"
      );
      assert.equal(
        barrioEvent.venue_id,
        null,
        "a barrio name without its own street address gets no venue (PR #48)"
      );
      assert.equal(
        yield* Effect.promise(() =>
          db.prepare("SELECT count(*) AS n FROM venues").first("n")
        ),
        1
      );
      for (const row of rows) {
        assert.equal(row.enrichment_status, "pending");
        assert.equal(row.embedding_version, 2);
        assert.equal(row.categories, '["music"]');
        const vector = vectors.get(row.id as string);
        assert(vector, `vector for ${String(row.name)}`);
        const startsAt = yield* Effect.promise(() =>
          db
            .prepare("SELECT starts_at FROM events WHERE id = ?")
            .bind(row.id)
            .first<string>("starts_at")
        );
        const endsAt = yield* Effect.promise(() =>
          db
            .prepare("SELECT ends_at FROM events WHERE id = ?")
            .bind(row.id)
            .first<string | null>("ends_at")
        );
        assert.deepEqual(vector.metadata, {
          status: "scheduled",
          starts_at: Date.parse(startsAt!),
          ends_at: endsAt ? Date.parse(endsAt) : 0,
          scope: "unknown",
        });
      }

      const enriched = {
        description_es: "Resumen enriquecido.",
        description_en: "Enriched summary.",
        categories: '["arts"]',
        facets: '{"genres":["jazz"]}',
        enrichment_status: "completed",
      };
      yield* Effect.promise(() =>
        db
          .prepare(
            "UPDATE events SET description_es = ?, description_en = ?, categories = ?, facets = ?, enrichment_status = ? WHERE id = ?"
          )
          .bind(
            enriched.description_es,
            enriched.description_en,
            enriched.categories,
            enriched.facets,
            enriched.enrichment_status,
            hiddenEvent.id
          )
          .run()
      );

      // Each import starts with a fresh catalog, as the jobs Worker does.
      const embedsBefore = embeds;
      const second = yield* run(d1Catalog(db, index));
      assert.equal(second.eventsInserted, 0);
      assert.equal(second.eventsUpdated, 0);
      assert.equal(
        embeds,
        embedsBefore,
        "an unchanged event is not re-embedded"
      );

      hiddenNow = true;
      yield* run(d1Catalog(db, index));
      rows = yield* events();
      assert.equal(rows.length, 3, "still one row per event");
      const hidden = rows[1];
      expect(hidden).toMatchObject(enriched);
      if (source === "luma") {
        // Luma says the address is shared after registration: hidden, and the venue goes (PR #48).
        assert.equal(hidden.location_hidden, 1);
        assert.equal(hidden.venue_id, null);
      } else {
        // Meetup and BA Tourism show a placeholder: the event keeps its venue (an empty scrape never clears one) and is TBA.
        assert.equal(hidden.location_tba, 1);
        assert.equal(hidden.venue_id, publicEvent.venue_id);
      }
      assert.equal(
        yield* Effect.promise(() =>
          db.prepare("SELECT count(*) AS n FROM venues").first("n")
        ),
        1,
        "a placeholder never becomes a venue"
      );
    }),
  30_000
);

it.live(
  "counts a committed Luma update even when its Vectorize write fails",
  () =>
    Effect.gen(function* () {
      const { db } = fixture;
      hiddenNow = false;
      yield* Effect.promise(() =>
        db.batch(
          ["venue_review_queue", "events", "venues", "import_blocklist"].map(
            (table) => db.prepare(`DELETE FROM ${table}`)
          )
        )
      );
      const { index, vectors, failUpserts } = fakeVectorize();
      const run = () => coordinators.luma(d1Catalog(db, index));
      yield* run();
      const id = (yield* Effect.promise(() =>
        db
          .prepare("SELECT id FROM events WHERE external_id = 'evt-public'")
          .first<string>("id")
      ))!;
      const original = vectors.get(id);
      yield* Effect.promise(() =>
        db
          .prepare("UPDATE events SET name = 'Previous title' WHERE id = ?")
          .bind(id)
          .run()
      );
      failUpserts(1);

      const result = yield* run();
      expect(result).toMatchObject({ eventsUpdated: 1, eventsSkipped: 0 });
      expect(
        yield* Effect.promise(() =>
          db
            .prepare("SELECT name, search_document FROM events WHERE id = ?")
            .bind(id)
            .first()
        )
      ).toEqual({
        name: "Noche Sintética",
        search_document: "doc Noche Sintética",
      });
      expect(vectors.get(id)).toEqual(original);
      expect(
        yield* Effect.promise(() =>
          db
            .prepare("SELECT event_id FROM vector_sync WHERE event_id = ?")
            .bind(id)
            .first("event_id")
        )
      ).toBe(id);
    }),
  30_000
);

it.live(
  "does not embed or count a Luma update refused by a publisher lock",
  () =>
    Effect.gen(function* () {
      const { db } = fixture;
      hiddenNow = false;
      yield* Effect.promise(() =>
        db.batch(
          ["venue_review_queue", "events", "venues", "import_blocklist"].map(
            (table) => db.prepare(`DELETE FROM ${table}`)
          )
        )
      );
      const { index, vectors } = fakeVectorize();
      const run = () => coordinators.luma(d1Catalog(db, index));
      yield* run();
      const id = yield* Effect.promise(() =>
        db
          .prepare("SELECT id FROM events WHERE external_id = 'evt-public'")
          .first<string>("id")
      );
      assert(id);
      const original = vectors.get(id);
      yield* Effect.promise(() =>
        db
          .prepare(
            "INSERT INTO publisher_catalog_fixes (operation, field, changes) VALUES ('luma-fixture', 'name', ?)"
          )
          .bind(
            JSON.stringify([
              {
                id,
                to: "Nombre corregido",
                document: "doc Nombre corregido",
                version: 2,
              },
            ])
          )
          .run()
      );
      const before = embeds;
      expect(yield* run()).toMatchObject({
        eventsUpdated: 0,
        eventsInserted: 0,
        eventsSkipped: 0,
      });
      expect(embeds).toBe(before);
      expect(
        yield* Effect.promise(() =>
          db
            .prepare("SELECT name, search_document FROM events WHERE id = ?")
            .bind(id)
            .first()
        )
      ).toEqual({
        name: "Nombre corregido",
        search_document: "doc Nombre corregido",
      });
      expect(vectors.get(id)).toEqual(original);
    }),
  30_000
);

it.live(
  "does not count a protected-only Luma update in eventsUpdated",
  () =>
    Effect.gen(function* () {
      const { db } = fixture;
      hiddenNow = false;
      yield* Effect.promise(() =>
        db.batch(
          ["venue_review_queue", "events", "venues", "import_blocklist"].map(
            (table) => db.prepare(`DELETE FROM ${table}`)
          )
        )
      );
      const { index, vectors } = fakeVectorize();
      const run = () => coordinators.luma(d1Catalog(db, index));
      yield* run();
      const id = yield* Effect.promise(() =>
        db
          .prepare("SELECT id FROM events WHERE external_id = 'evt-public'")
          .first<string>("id")
      );
      const original = vectors.get(id!);
      yield* Effect.promise(() =>
        db.batch([
          db
            .prepare(
              "UPDATE events SET name = 'Nombre confirmado' WHERE id = ?"
            )
            .bind(id),
          db.prepare(
            "INSERT INTO intake_candidates (id, revision, payload) VALUES ('protected', 1, '{}')"
          ),
          db
            .prepare(
              "INSERT INTO intake_plans (id, candidate_id, revision, action, event_id, payload, evidence, reasons) VALUES ('protected', 'protected', 1, 'update', ?, '{}', '[]', '[]')"
            )
            .bind(id),
          db
            .prepare(`INSERT INTO event_intake_protection (event_id, fields, plan_id, authority, observed_at)
      VALUES (?, '["name"]', 'protected', 2, '2026-11-01T00:00:00.000Z')`)
            .bind(id),
        ])
      );
      const outcome = yield* run();
      expect(outcome).toMatchObject({
        eventsUpdated: 0,
        eventsInserted: 0,
        eventsSkipped: 0,
      });
      expect(
        yield* Effect.promise(() =>
          db
            .prepare("SELECT name FROM events WHERE id = ?")
            .bind(id)
            .first("name")
        )
      ).toBe("Nombre confirmado");
      expect(vectors.get(id!)).toEqual(original);
    }),
  30_000
);
