/** Executes ingest-time event background enrichment against Miniflare D1 + fakeVectorize. */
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

import { CURRENT_EMBEDDING_VERSION } from "#shared/lib/ai/embeddings.ts";

import { freshD1 } from "../../../../tests/support/d1.ts";
import { fakeVectorize } from "../../../../tests/support/vectorize.ts";
import {
  enrichScheduledEventBackgrounds,
  enrichSingleEventBackground,
  type EventBackgroundCandidate,
} from "./enrich-event.ts";
import { EXA_CONTENTS_URL } from "./providers/exa-contents.ts";
import { ENRICHMENT_VERSION, readEventBackground } from "./store.server.ts";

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
    db.prepare("DELETE FROM vector_sync"),
    db.prepare("DELETE FROM event_background"),
    db.prepare("DELETE FROM cultural_entities"),
    db.prepare("DELETE FROM events"),
    db.prepare("DELETE FROM venues"),
  ]);
});

function htmlResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

async function seedEvent(
  id: string,
  overrides: Partial<EventBackgroundCandidate> = {}
): Promise<EventBackgroundCandidate> {
  const row: EventBackgroundCandidate = {
    id,
    name: overrides.name ?? "La Pilarcita",
    event_kind: overrides.event_kind ?? "theater",
    venue_id: overrides.venue_id ?? "v-camarin",
    venue_name: overrides.venue_name ?? "El Camarín de las Musas",
    venue_neighborhood: overrides.venue_neighborhood ?? "Almagro",
    location_hidden: overrides.location_hidden ?? 0,
    location_tba: overrides.location_tba ?? 0,
    ticket_url: overrides.ticket_url ?? null,
    organizer_name: overrides.organizer_name ?? null,
    performers: overrides.performers ?? null,
    description_es:
      overrides.description_es ?? "Últimas funciones de la temporada.",
    description_en:
      overrides.description_en ?? "Final performances of the season.",
    categories: overrides.categories ?? '["arts"]',
    facets: overrides.facets ?? "{}",
    price: overrides.price ?? 12000,
    is_free: overrides.is_free ?? 0,
    search_document:
      overrides.search_document ??
      "La Pilarcita. Últimas funciones de la temporada.",
    embedding_version: overrides.embedding_version ?? CURRENT_EMBEDDING_VERSION,
  };

  await db
    .prepare(
      "INSERT OR IGNORE INTO venues (id, name, neighborhood) VALUES (?, ?, ?)"
    )
    .bind(
      row.venue_id ?? "v-camarin",
      row.venue_name ?? "El Camarín de las Musas",
      row.venue_neighborhood ?? "Almagro"
    )
    .run();

  await db
    .prepare(
      `INSERT INTO events (
         id, name, starts_at, venue_id, categories, price, is_free, ticket_url,
         source, status, scope, event_kind, extended_event_kind, organizer_name, performers,
         description_es, description_en, facets, search_document, embedding_version
       ) VALUES (?, ?, '2030-02-10T23:00:00.000Z', ?, ?, ?, ?, ?, 'instagram', 'scheduled', 'in', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      row.id,
      row.name,
      row.venue_id,
      row.categories,
      row.price,
      row.is_free,
      row.ticket_url,
      row.event_kind === "guided_visit" ? null : row.event_kind,
      row.event_kind === "guided_visit" ? row.event_kind : null,
      row.organizer_name,
      row.performers,
      row.description_es,
      row.description_en,
      row.facets,
      row.search_document,
      row.embedding_version
    )
    .run();

  return row;
}

describe("enrichSingleEventBackground & enrichScheduledEventBackgrounds", () => {
  it("enriches confirmed event into search_document + Vectorize and reuses cultural_entities on a second performance with zero external fetches", async () => {
    const { index, vectors } = fakeVectorize();
    const event1 = await seedEvent("evt-pilarcita-1");
    const event2 = await seedEvent("evt-pilarcita-2");

    const fetchFn = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("alternativateatral.com/buscar.asp")) {
        return htmlResponse(
          '<a href="/obra36093-la-pilarcita">La Pilarcita</a>'
        );
      }
      if (url.endsWith("/obra36093-la-pilarcita")) {
        return htmlResponse(`
          <html>
            <head>
              <title>La Pilarcita - Alternativa Teatral</title>
              <meta property="og:description" content="Selva y Horacio llegan desde la ciudad a un pueblo correntino en busca de un milagro.">
            </head>
            <body><div>Sala: El Camarín de las Musas. Duración: 70 minutos.</div></body>
          </html>
        `);
      }
      return new Response("{}", { status: 404 });
    });

    const synthesize = vi.fn(async () => ({
      usable: true,
      confirmed: true,
      context_es:
        "Obra porteña de humor y costumbrismo sobre una pareja que viaja a un pueblo correntino.",
      context_en:
        "Buenos Aires dark comedy about a couple visiting a small town in Corrientes.",
      genres_es: ["comedia", "drama"],
      genres_en: ["comedy", "drama"],
      vibeTags: ["intimate" as const],
      originalLanguage: "es",
    }));

    const embedText = vi.fn(async () => [0.11, 0.22, 0.33]);

    const first = await enrichSingleEventBackground(db, index, event1, {
      fetchFn,
      synthesize,
      embedText,
    });

    expect(first).toEqual({
      eventId: "evt-pilarcita-1",
      status: "completed",
      matchConfidence: "confirmed",
      fromEntityCache: false,
      vectorUpdated: true,
    });
    expect(fetchFn).toHaveBeenCalled();
    expect(synthesize).toHaveBeenCalledTimes(1);

    const dbEvent1 = await db
      .prepare("SELECT search_document FROM events WHERE id = ?")
      .bind("evt-pilarcita-1")
      .first<{ search_document: string }>();
    expect(dbEvent1?.search_document).toContain("Buenos Aires dark comedy");
    expect(vectors.get("evt-pilarcita-1")?.values).toEqual([0.11, 0.22, 0.33]);

    fetchFn.mockClear();
    synthesize.mockClear();

    const second = await enrichSingleEventBackground(db, index, event2, {
      fetchFn,
      synthesize,
      embedText,
    });

    expect(second).toEqual({
      eventId: "evt-pilarcita-2",
      status: "completed",
      matchConfidence: "confirmed",
      fromEntityCache: true,
      vectorUpdated: true,
    });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(synthesize).not.toHaveBeenCalled();
  });

  it("completes guided visit enrichment with reusable source evidence without caching the visit as a work", async () => {
    const event = await seedEvent("evt-guided-visit", {
      name: "Recorrido entre grabados",
      event_kind: "guided_visit",
      venue_name: "Museo del Patio",
      organizer_name: "Archivo del Patio",
      description_es: "Un recorrido guiado por una colección de grabados.",
    });
    const outcome = await enrichScheduledEventBackgrounds(db, null, {
      nowMs: Date.parse("2030-02-10T15:00:00.000Z"),
      serperApiKey: "serper-test",
      fetchFn: async (input) =>
        String(input).includes("google.serper.dev")
          ? Response.json({
              organic: [
                {
                  title: "Recorrido entre grabados en el Museo del Patio",
                  link: "https://arteinformado.com/agenda/recorrido-sintetico",
                  snippet:
                    "El Archivo del Patio guía un recorrido por los grabados del Museo del Patio en Buenos Aires.",
                },
              ],
            })
          : Response.json({}, { status: 404 }),
      synthesize: async ({ workType }) => {
        expect(workType).toBe("guided_visit");
        return {
          usable: true,
          confirmed: true,
          context_es: "Recorrido guiado por una colección de grabados.",
          context_en: "A guided tour of a print collection.",
          genres_es: [],
          genres_en: [],
          vibeTags: [],
        };
      },
    });

    expect(await readEventBackground(db, event.id)).toMatchObject({
      status: "completed",
      error: null,
      entityKeys: [],
      contextEn: "A guided tour of a print collection.",
      sources: [expect.objectContaining({ domain: "arteinformado.com" })],
    });
    expect(outcome).toMatchObject({ selected: 1, completed: 1, failed: 0 });
  });

  it("keeps unverified_title matches out of search_document and Vectorize", async () => {
    const { index, vectors } = fakeVectorize();
    const event = await seedEvent("evt-generic", {
      name: "Fuego",
      search_document: "Fuego. Noche especial.",
    });

    const res = await enrichSingleEventBackground(db, index, event, {
      fetchFn: async (input) => {
        const url = String(input);
        if (url.includes("alternativateatral.com/buscar.asp")) {
          return htmlResponse('<a href="/obra999-fuego">Fuego</a>');
        }
        if (url.endsWith("/obra999-fuego")) {
          return htmlResponse(`
            <html>
              <head>
                <title>Fuego - Alternativa Teatral</title>
                <meta property="og:description" content="Una obra distinta sobre un cuartel de bomberos en otra ciudad.">
              </head>
            </html>
          `);
        }
        return new Response("{}", { status: 404 });
      },
      synthesize: async () => ({
        usable: true,
        confirmed: false,
        context_es: "Posible coincidencia con otra obra homónima.",
        context_en: "Possible match with another play of the same name.",
        genres_es: [],
        genres_en: [],
        vibeTags: [],
      }),
      embedText: async () => [0.5],
    });

    expect(res).toEqual({
      eventId: "evt-generic",
      status: "completed",
      matchConfidence: "unverified_title",
      fromEntityCache: false,
      vectorUpdated: false,
    });

    const stored = await readEventBackground(db, "evt-generic");
    expect(stored?.searchText).toBeNull();
    expect(vectors.has("evt-generic")).toBe(false);

    const unchanged = await db
      .prepare("SELECT search_document FROM events WHERE id = ?")
      .bind("evt-generic")
      .first<{ search_document: string }>();
    expect(unchanged?.search_document).toBe("Fuego. Noche especial.");
  });

  it("skips fair/workshop events without ticket_url and batch-processes eligible scheduled events", async () => {
    const { index } = fakeVectorize();
    await seedEvent("evt-fair", {
      name: "Feria del Parque",
      event_kind: "fair",
      ticket_url: null,
    });

    const fetchFn = vi.fn(async () => new Response("", { status: 404 }));
    const batch = await enrichScheduledEventBackgrounds(db, index, {
      limit: 10,
      startsAfter: "2030-01-01T00:00:00.000Z",
      fetchFn,
    });

    expect(batch).toMatchObject({ selected: 1, skipped: 1 });
    expect(fetchFn).not.toHaveBeenCalled();
    expect((await readEventBackground(db, "evt-fair"))?.status).toBe("skipped");
  });

  it("isolates venue-scoped entity cache across different venues for generic titles without creator", async () => {
    const { index } = fakeVectorize();
    const eVenueA = await seedEvent("evt-a", {
      name: "La Casa",
      venue_id: "v-a",
      venue_name: "Teatro Almagro",
      venue_neighborhood: "Almagro",
    });
    const eVenueB = await seedEvent("evt-b", {
      name: "La Casa",
      venue_id: "v-b",
      venue_name: "Centro Palermo",
      venue_neighborhood: "Palermo",
    });

    const fetchFn = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("alternativateatral.com/buscar.asp")) {
        return htmlResponse('<a href="/obra1-la-casa">La Casa</a>');
      }
      if (url.endsWith("/obra1-la-casa")) {
        return htmlResponse(`
          <html>
            <head>
              <title>La Casa - Alternativa Teatral</title>
              <meta property="og:description" content="Obra experimental estrenada en Teatro Almagro sobre tres generaciones.">
            </head>
            <body><div>Sala: Teatro Almagro</div></body>
          </html>
        `);
      }
      return new Response("{}", { status: 404 });
    });

    const resA = await enrichSingleEventBackground(db, index, eVenueA, {
      fetchFn,
      synthesize: async () => ({
        usable: true,
        confirmed: true,
        context_es: "Obra experimental en Teatro Almagro.",
        context_en: "Experimental play at Teatro Almagro.",
        genres_es: ["drama"],
        genres_en: ["drama"],
        vibeTags: [],
      }),
      embedText: async () => [0.2],
    });
    expect(resA.matchConfidence).toBe("confirmed");
    expect(fetchFn).toHaveBeenCalled();

    fetchFn.mockClear();
    const resB = await enrichSingleEventBackground(db, index, eVenueB, {
      fetchFn,
      synthesize: async () => ({
        usable: true,
        confirmed: false,
        context_es: "Posible coincidencia con otra obra.",
        context_en: "Possible match with another play.",
        genres_es: [],
        genres_en: [],
        vibeTags: [],
      }),
      embedText: async () => [0.2],
    });
    expect(resB.fromEntityCache).toBe(false);
    expect(resB.matchConfidence).toBe("unverified_title");
    expect(fetchFn).toHaveBeenCalled();
  });

  it("respects 24h failed-retry cooldown, handles no_match/unchanged, and aborts search_document update if event cancels mid-flight", async () => {
    const { index, vectors } = fakeVectorize();
    const evtFailed = await seedEvent("evt-failed", { name: "Obra Fallida" });
    const evtNoMatch = await seedEvent("evt-nomatch", {
      name: "Obra Sin Match",
    });
    const evtCanceled = await seedEvent("evt-cancel", { name: "La Pilarcita" });

    const t0 = Date.UTC(2030, 0, 10, 12, 0, 0);
    const emptyFetch = async () => new Response("{}", { status: 404 });

    const noMatchOutcome = await enrichSingleEventBackground(
      db,
      index,
      evtNoMatch,
      {
        nowMs: t0,
        fetchFn: emptyFetch,
      }
    );
    expect(noMatchOutcome.status).toBe("no_match");
    const unchangedOutcome = await enrichSingleEventBackground(
      db,
      index,
      evtNoMatch,
      {
        nowMs: t0 + 1_000,
        fetchFn: emptyFetch,
      }
    );
    expect(unchangedOutcome.status).toBe("unchanged");

    // Mark evt-failed as failed at t0
    await db
      .prepare(
        `INSERT INTO event_background (
           event_id, status, match_confidence, match_signals, entity_keys,
           structured_facts, sources, source_fingerprint, enrichment_version, error, enriched_at, updated_at
         ) VALUES ('evt-failed', 'failed', NULL, '[]', '[]', '{}', '[]', 'fp', ?, 'err', ?, ?)`
      )
      .bind(
        ENRICHMENT_VERSION,
        new Date(t0).toISOString(),
        new Date(t0).toISOString()
      )
      .run();

    // Concurrent cancellation during synthesis/embedding blocks search_document update
    const cancelRes = await enrichSingleEventBackground(
      db,
      index,
      evtCanceled,
      {
        nowMs: t0,
        fetchFn: async (input) => {
          const url = String(input);
          if (url.includes("alternativateatral.com/buscar.asp")) {
            return htmlResponse(
              '<a href="/obra36093-la-pilarcita">La Pilarcita</a>'
            );
          }
          if (url.endsWith("/obra36093-la-pilarcita")) {
            return htmlResponse(`
            <html>
              <head><title>La Pilarcita - Alternativa Teatral</title>
              <meta property="og:description" content="Selva y Horacio llegan desde la ciudad a un pueblo correntino."></head>
              <body><div>Sala: El Camarín de las Musas</div></body>
            </html>
          `);
          }
          return new Response("{}", { status: 404 });
        },
        synthesize: async () => {
          await db
            .prepare(
              "UPDATE events SET status = 'canceled' WHERE id = 'evt-cancel'"
            )
            .run();
          return {
            usable: true,
            confirmed: true,
            context_es: "Obra porteña.",
            context_en: "Buenos Aires play.",
            genres_es: [],
            genres_en: [],
            vibeTags: [],
          };
        },
        embedText: async () => [0.99],
      }
    );
    expect(cancelRes.vectorUpdated).toBe(false);
    expect(vectors.has("evt-cancel")).toBe(false);

    // Before 24h cooldown expires, evt-failed is NOT selected
    const beforeCooldown = await enrichScheduledEventBackgrounds(db, index, {
      nowMs: t0 + 3_600_000,
      startsAfter: "2030-01-01T00:00:00.000Z",
      fetchFn: emptyFetch,
    });
    expect(beforeCooldown.selected).toBe(0);

    // After 24h cooldown expires, evt-failed IS retried
    const afterCooldown = await enrichScheduledEventBackgrounds(db, index, {
      nowMs: t0 + 25 * 3_600_000,
      startsAfter: "2030-01-01T00:00:00.000Z",
      fetchFn: emptyFetch,
    });
    expect(afterCooldown.selected).toBe(1);
    expect(evtFailed.id).toBe("evt-failed");
  });

  it("persists no_match when synthesizer sets usable=false, and confirms matching multi-provider film hits", async () => {
    const { index, vectors } = fakeVectorize();
    const homonymFilm = await seedEvent("evt-la-cena", {
      name: "La cena",
      event_kind: "film",
      venue_id: "v-gaumont",
      venue_name: "Cine Gaumont",
    });
    const agreedFilm = await seedEvent("evt-recen", {
      name: "Recen por mí: La historia de Francisco",
      event_kind: "film",
      venue_id: "v-gaumont",
      venue_name: "Cine Gaumont",
    });

    const noMatchRes = await enrichSingleEventBackground(
      db,
      index,
      homonymFilm,
      {
        tmdbApiKey: "synthetic-tmdb",
        fetchFn: async (input) => {
          const url = String(input);
          if (url.includes("cinenacional.com/pelicula/la-cena")) {
            return htmlResponse(`
            <html><head><title>La cena (2005) — cinenacional.com</title>
            <meta name="description" content="Largometraje argentino de animación estrenado en 2005.">
            </head></html>
          `);
          }
          return new Response("{}", { status: 404 });
        },
        synthesize: async () => ({
          usable: false,
          confirmed: false,
          context_es: null,
          context_en: null,
          genres_es: [],
          genres_en: [],
          vibeTags: [],
        }),
      }
    );
    expect(noMatchRes.status).toBe("no_match");
    expect(noMatchRes.vectorUpdated).toBe(false);
    const storedHomonym = await readEventBackground(db, "evt-la-cena");
    expect(storedHomonym?.status).toBe("no_match");
    expect(storedHomonym?.sources).toEqual([]);

    const agreedRes = await enrichSingleEventBackground(db, index, agreedFilm, {
      tmdbApiKey: "synthetic-tmdb",
      fetchFn: async (input) => {
        const url = String(input);
        if (
          url.includes(
            "cinenacional.com/pelicula/recen-por-mi-la-historia-de-francisco"
          )
        ) {
          return htmlResponse(`
            <html><head><title>Recen por mí: La historia de Francisco (2025) — cinenacional.com</title>
            <meta name="description" content="Documental argentino dirigido por Facundo Bartucci sobre el Papa Francisco.">
            </head></html>
          `);
        }
        if (url.includes("/3/search/movie")) {
          return new Response(
            JSON.stringify({
              results: [
                {
                  id: 1510295,
                  title: "Recen por mí: la historia de Francisco",
                  release_date: "2025-04-01",
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        if (url.includes("/3/movie/1510295")) {
          return new Response(
            JSON.stringify({
              id: 1510295,
              title: "Recen por mí: la historia de Francisco",
              release_date: "2025-04-01",
              runtime: 110,
              original_language: "es",
              overview:
                "Documental argentino sobre el recorrido humano y espiritual del Papa Francisco.",
              genres: [{ name: "Documental" }],
            }),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        return new Response("{}", { status: 404 });
      },
      synthesize: async () => ({
        usable: true,
        confirmed: true,
        context_es:
          "Documental argentino sobre el recorrido vital y humanitario del Papa Francisco.",
        context_en:
          "Argentine documentary tracing the life and humanitarian journey of Pope Francis.",
        genres_es: ["documental", "presencial"],
        genres_en: ["documentary"],
        vibeTags: ["historical" as const],
      }),
      embedText: async () => [0.42, 0.58],
    });
    expect(agreedRes).toEqual({
      eventId: "evt-recen",
      status: "completed",
      matchConfidence: "confirmed",
      fromEntityCache: false,
      vectorUpdated: true,
    });
    expect(vectors.has("evt-recen")).toBe(true);
    const storedAgreed = await readEventBackground(db, "evt-recen");
    expect(storedAgreed?.matchSignals).toContain(
      "multi_provider_film_agreement"
    );
    expect(storedAgreed?.structuredFacts.genres).toEqual(["documental"]);
    expect(storedAgreed?.structuredFacts.genresEn).toEqual(["documentary"]);
    expect(storedAgreed?.structuredFacts.vibeTags).toEqual(["historical"]);
    expect(storedAgreed?.searchText).toContain("historical");
    expect(storedAgreed?.searchText).toContain("histórico");
  });

  it("prioritizes stale-version event_background rows ahead of pending NULL rows", async () => {
    const { index } = fakeVectorize();
    await seedEvent("evt-stale-v1", { name: "Obra Vieja" });
    await seedEvent("evt-brand-new", { name: "Obra Nueva" });

    await db
      .prepare(
        `INSERT INTO event_background (
           event_id, status, match_confidence, match_signals, entity_keys,
           structured_facts, sources, source_fingerprint, enrichment_version, enriched_at, updated_at
         ) VALUES ('evt-stale-v1', 'completed', 'unverified_title', '[]', '[]', '{}', '[]', 'old-fp', 'bg-v1', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
      )
      .run();

    const batch = await enrichScheduledEventBackgrounds(db, index, {
      limit: 1,
      startsAfter: "2030-01-01T00:00:00.000Z",
      fetchFn: async () => new Response("{}", { status: 404 }),
    });

    expect(batch.selected).toBe(1);
    expect(batch.noMatch).toBe(1);
    const staleNow = await readEventBackground(db, "evt-stale-v1");
    expect(staleNow?.enrichmentVersion).toBe(ENRICHMENT_VERSION);
    const untouchedNew = await readEventBackground(db, "evt-brand-new");
    expect(untouchedNew).toBeNull();
  });

  it("upgrades an unconfirmed Serper music/exhibition event to confirmed when Exa Contents corroborates the venue", async () => {
    const { index, vectors } = fakeVectorize();
    const event = await seedEvent("evt-exa-upgrade", {
      name: "Muestra Horizonte Sur",
      event_kind: "exhibition",
      venue_id: "ven-proa",
      venue_name: "Fundación Proa",
    });

    const outcome = await enrichSingleEventBackground(db, index, event, {
      serperApiKey: "serper-test",
      exaApiKey: "exa-test",
      embedText: async () => [0.11, 0.22, 0.33],
      fetchFn: async (input) => {
        const url = String(input);
        if (url.includes("wikidata.org") || url.includes("wikipedia.org")) {
          return new Response(
            JSON.stringify({ search: [], query: { search: [] } }),
            { status: 200 }
          );
        }
        if (url.includes("google.serper.dev")) {
          return new Response(
            JSON.stringify({
              organic: [
                {
                  title: "Muestra Horizonte Sur — Reseña",
                  link: "https://arteinformado.com/agenda/muestra-horizonte-sur",
                  snippet: "Exhibición contemporánea de fotografía argentina.",
                },
              ],
            }),
            { status: 200 }
          );
        }
        if (url === EXA_CONTENTS_URL) {
          return new Response(
            JSON.stringify({
              results: [
                {
                  url: "https://arteinformado.com/agenda/muestra-horizonte-sur",
                  title: "Muestra Horizonte Sur — Reseña",
                  text: "Inaugurada en Fundación Proa, Muestra Horizonte Sur reúne fotografías documentales del Atlántico Sur.",
                },
              ],
            }),
            { status: 200 }
          );
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
      synthesize: async () => ({
        usable: true,
        confirmed: true,
        context_es:
          "Exhibición fotográfica documental sobre el Atlántico Sur presentada en Fundación Proa.",
        context_en:
          "Documentary photography exhibition about the South Atlantic at Fundación Proa.",
        genres_es: ["fotografía"],
        genres_en: ["photography"],
        vibeTags: ["historical" as const],
      }),
    });

    expect(outcome.status).toBe("completed");
    expect(outcome.matchConfidence).toBe("confirmed");
    expect(outcome.vectorUpdated).toBe(true);
    expect(vectors.get("evt-exa-upgrade")?.values).toEqual([0.11, 0.22, 0.33]);

    const stored = await readEventBackground(db, "evt-exa-upgrade");
    expect(stored?.matchSignals).toContain("exa_contents_corroborated");
    expect(stored?.sources[0]?.domain).toBe("arteinformado.com");
  });

  it("halts remaining Exa calls in a batch on 402/429 and records retryable failed instead of locking unverified_title", async () => {
    const { index } = fakeVectorize();
    await seedEvent("evt-exa-429-a", {
      name: "Ciclo Uno",
      event_kind: "music",
      venue_id: "v-a",
      venue_name: "Sala A",
    });
    await seedEvent("evt-exa-429-b", {
      name: "Ciclo Dos",
      event_kind: "music",
      venue_id: "v-b",
      venue_name: "Sala B",
    });

    let exaCalls = 0;
    const batch = await enrichScheduledEventBackgrounds(db, index, {
      startsAfter: "2030-01-01T00:00:00.000Z",
      serperApiKey: "serper-test",
      exaApiKey: "exa-test",
      fetchFn: async (input) => {
        const url = String(input);
        if (
          url.includes("wikidata.org") ||
          url.includes("wikipedia.org") ||
          url.includes("musicbrainz.org") ||
          url.includes("itunes.apple.com")
        ) {
          return new Response(
            JSON.stringify({
              search: [],
              artists: [],
              results: [],
              query: { search: [] },
            }),
            { status: 200 }
          );
        }
        if (url.includes("google.serper.dev")) {
          return new Response(
            JSON.stringify({
              organic: [
                {
                  title: "Ciclo Cultural",
                  link: "https://indiehoy.com/ciclo-test/",
                  snippet: "Ciclo de música independiente en escena.",
                },
              ],
            }),
            { status: 200 }
          );
        }
        if (url === EXA_CONTENTS_URL) {
          exaCalls++;
          return new Response(JSON.stringify({ error: "quota exceeded" }), {
            status: 402,
          });
        }
        return new Response("{}", { status: 404 });
      },
      synthesize: async () => ({
        usable: true,
        confirmed: false,
        context_es: "Ciclo musical independiente.",
        context_en: "Independent music series.",
        genres_es: [],
        genres_en: [],
        vibeTags: [],
      }),
    });

    expect(exaCalls).toBe(1);
    expect(batch.failed).toBe(1);
    const first = await readEventBackground(db, "evt-exa-429-a");
    expect(first?.status).toBe("failed");
    expect(first?.error).toBe("exa_quota_or_rate_limited");
  });

  it("invalidates event_background on fingerprint column updates, re-enriches via enrichScheduledEventBackgrounds, and ignores non-fingerprint updates", async () => {
    const { index } = fakeVectorize();
    const event = await seedEvent("evt-invalidation-1", {
      name: "Ciclo Inicial",
      event_kind: "theater",
      description_es: "Descripción inicial de la obra.",
    });

    const fetchFn = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("alternativateatral.com/buscar.asp")) {
        return url.includes("Actualizado")
          ? htmlResponse(
              '<a href="/obra1000-ciclo-actualizado">Ciclo Actualizado</a>'
            )
          : htmlResponse('<a href="/obra999-ciclo-inicial">Ciclo Inicial</a>');
      }
      if (url.endsWith("/obra999-ciclo-inicial")) {
        return htmlResponse(`
          <html>
            <head>
              <title>Ciclo Inicial - Alternativa Teatral</title>
              <meta property="og:description" content="Obra contemporánea independiente en Almagro.">
            </head>
            <body><div>Sala: El Camarín de las Musas.</div></body>
          </html>
        `);
      }
      if (url.endsWith("/obra1000-ciclo-actualizado")) {
        return htmlResponse(`
          <html>
            <head>
              <title>Ciclo Actualizado - Alternativa Teatral</title>
              <meta property="og:description" content="Nueva temporada actualizada en Almagro.">
            </head>
            <body><div>Sala: El Camarín de las Musas.</div></body>
          </html>
        `);
      }
      return new Response("{}", { status: 404 });
    });

    let synthVersion = 1;
    const synthesize = vi.fn(async () => ({
      usable: true,
      confirmed: true,
      context_es: `Contexto enriquecido versión ${synthVersion} en Almagro.`,
      context_en: `Enriched cultural context version ${synthVersion} in Almagro.`,
      genres_es: ["drama"],
      genres_en: ["drama"],
      vibeTags: ["intimate" as const],
    }));
    const embedText = vi.fn(async () => [0.21, 0.34, 0.55]);

    const initial = await enrichSingleEventBackground(db, index, event, {
      fetchFn,
      synthesize,
      embedText,
    });
    expect(initial.status).toBe("completed");
    expect((await readEventBackground(db, event.id))?.invalidatedAt).toBeNull();

    // Non-fingerprint updates (starts_at, min_age, image_url) must NOT invalidate background.
    await db
      .prepare(
        "UPDATE events SET starts_at = '2030-02-11T01:00:00.000Z', min_age = 18, image_url = 'https://images.lumacdn.com/new.png' WHERE id = ?"
      )
      .bind(event.id)
      .run();
    expect((await readEventBackground(db, event.id))?.invalidatedAt).toBeNull();

    const noOpBatch = await enrichScheduledEventBackgrounds(db, index, {
      startsAfter: "2030-01-01T00:00:00.000Z",
      fetchFn,
      synthesize,
      embedText,
    });
    expect(noOpBatch.selected).toBe(0);

    // Updating a fingerprint column (performers / organizer_name / ticket_url / location_hidden / location_tba)
    // sets invalidated_at and re-queues the event in enrichScheduledEventBackgrounds.
    synthVersion = 2;
    await db
      .prepare(
        "UPDATE events SET performers = '[{\"name\":\"Ana Pérez\"}]', organizer_name = 'Ciclo Porteño' WHERE id = ?"
      )
      .bind(event.id)
      .run();
    const invalidated = await readEventBackground(db, event.id);
    expect(invalidated?.invalidatedAt).toEqual(expect.any(String));

    const refreshBatch = await enrichScheduledEventBackgrounds(db, index, {
      startsAfter: "2030-01-01T00:00:00.000Z",
      fetchFn,
      synthesize,
      embedText,
    });
    expect(refreshBatch.selected).toBe(1);
    expect(refreshBatch.completed).toBe(1);

    const refreshed = await readEventBackground(db, event.id);
    expect(refreshed?.invalidatedAt).toBeNull();
    expect(refreshed?.contextEn).toBe(
      "Enriched cultural context version 2 in Almagro."
    );
  });

  it("clears invalidated_at with zero provider calls when sourceFingerprint still matches", async () => {
    const { index } = fakeVectorize();
    const event = await seedEvent("evt-invalidation-noop", {
      name: "Obra Estable",
      event_kind: "theater",
    });

    const fetchFn = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("alternativateatral.com/buscar.asp")) {
        return htmlResponse('<a href="/obra777-estable">Obra Estable</a>');
      }
      if (url.endsWith("/obra777-estable")) {
        return htmlResponse(`
          <html>
            <head>
              <title>Obra Estable - Alternativa Teatral</title>
              <meta property="og:description" content="Obra teatral estable en Almagro.">
            </head>
            <body><div>Sala: El Camarín de las Musas.</div></body>
          </html>
        `);
      }
      return new Response("{}", { status: 404 });
    });
    const synthesize = vi.fn(async () => ({
      usable: true,
      confirmed: true,
      context_es: "Obra estable en Almagro.",
      context_en: "Stable play in Almagro.",
      genres_es: ["drama"],
      genres_en: ["drama"],
      vibeTags: ["intimate" as const],
    }));
    const embedText = vi.fn(async () => [0.5, 0.5, 0.5]);

    await enrichSingleEventBackground(db, index, event, {
      fetchFn,
      synthesize,
      embedText,
    });
    fetchFn.mockClear();
    synthesize.mockClear();
    embedText.mockClear();

    // Simulate a reverted edit or trigger firing with unchanged effective fingerprint.
    await db
      .prepare(
        "UPDATE event_background SET invalidated_at = '2030-01-02T00:00:00.000Z' WHERE event_id = ?"
      )
      .bind(event.id)
      .run();

    const outcome = await enrichSingleEventBackground(db, index, event, {
      fetchFn,
      synthesize,
      embedText,
    });
    expect(outcome).toEqual({
      eventId: event.id,
      status: "unchanged",
      matchConfidence: "confirmed",
      fromEntityCache: false,
      vectorUpdated: false,
    });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(synthesize).not.toHaveBeenCalled();
    expect(embedText).not.toHaveBeenCalled();
    expect((await readEventBackground(db, event.id))?.invalidatedAt).toBeNull();
  });
});
