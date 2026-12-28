import type {
  D1Database,
  D1PreparedStatement,
} from "@cloudflare/workers-types";
/**
 * The public catalog reads on real Miniflare D1, through the same `client.server.ts` functions the routes call, with
 * the env's `DB` recorded by `bindTestRequestBindings` as the SvelteKit hook and the MCP Worker do.
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "@effect/vitest";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import { readDiscoveryAgenda } from "#features/discovery/api/read-agenda.server.ts";
import { getStandaloneEventDetailDataEffect } from "#features/discovery/api/standalone-event-detail.server.ts";
import { selectRelatedEventCards } from "#features/discovery/lib/place-pages.ts";
import { serveArtwork } from "#features/events/api/artwork.server.ts";
import { getEventDetailDataEffect } from "#features/events/api/detail.server.ts";
import { homeWindow, selectHomeView } from "#features/events/lib/home-feed.ts";
import { runWindow } from "#features/instagram-publisher/formats.ts";
import {
  catalogSql,
  toCatalogEvent,
} from "#features/instagram-publisher/runtime.ts";

import { freshD1 } from "../../../../tests/support/d1.ts";
import { createWorkerHandler } from "../../../mcp-worker/index.ts";
import { toPublicEvent } from "../../../mcp-worker/public.ts";
import {
  getDisplayableEventById,
  getEventArtwork,
  getEventFactsByIds,
  getPinnedEventById,
  getEventsWithVenues,
  getEventWithVenue,
  getHomeAgendaEvents,
  getVenueById,
} from "./client.server.ts";
import { discoveryAgendaD1, eventsByIdsD1 } from "./event-reads-d1.server.ts";
import { intakePriceAdvance } from "./intake-admission.ts";
import {
  bindTestRequestBindings,
  withRequestBindingsEffect,
} from "./request-bindings.server.ts";
let db: D1Database;
let dispose: () => Promise<void>;
beforeAll(async () => {
  ({ db, dispose } = await freshD1());
  bindTestRequestBindings({ DB: db });
}, 60_000);
afterAll(async () => {
  bindTestRequestBindings({});
  await dispose();
});

let counter = 0;
const id = () =>
  `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;
const inDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString();

async function venue(
  name: string,
  fields: { neighborhood?: string; address?: string } = {}
) {
  const venueId = id();
  await db
    .prepare(
      "INSERT INTO venues (id, name, neighborhood, address) VALUES (?, ?, ?, ?)"
    )
    .bind(venueId, name, fields.neighborhood ?? null, fields.address ?? null)
    .run();
  return venueId;
}

type EventFields = Partial<{
  starts_at: string;
  ends_at: string;
  status: string;
  venue_id: string | null;
  image_url: string | null;
  description_es: string;
  description_summary_es: string | null;
  location_tba: boolean;
  location_hidden: boolean;
  categories: string[];
  price: number | null;
  is_free: boolean;
  ticket_url: string;
  facets: Record<string, unknown>;
  scope: "in" | "out" | null;
}>;
async function event(name: string, fields: EventFields = {}) {
  const eventId = id();
  await db
    .prepare(`INSERT INTO events (id, name, starts_at, status, venue_id, image_url, image_width, image_height,
      description_es, description_summary_es, location_tba, location_hidden, categories, is_free, price, facets, source, search_document, scope, ends_at, ticket_url)
    VALUES (?, ?, ?, ?, ?, ?, 800, 600, ?, ?, ?, ?, ?, ?, ?, ?, 'luma', 'secreto', ?, ?, ?)`)
    .bind(
      eventId,
      name,
      fields.starts_at ?? inDays(2),
      fields.status ?? "scheduled",
      fields.venue_id ?? null,
      fields.image_url === undefined
        ? "https://images.lumacdn.com/uploads/a.png"
        : fields.image_url,
      fields.description_es ?? null,
      fields.description_summary_es === undefined
        ? "Una noche de jazz"
        : fields.description_summary_es,
      fields.location_tba ? 1 : 0,
      fields.location_hidden ? 1 : 0,
      JSON.stringify(fields.categories ?? ["music"]),
      fields.is_free === false ? 0 : 1,
      fields.price ?? null,
      JSON.stringify(fields.facets ?? { genres: ["jazz"] }),
      fields.scope ?? null,
      fields.ends_at ?? null,
      fields.ticket_url ?? null
    )
    .run();
  return eventId;
}

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM intake_plans"),
    db.prepare("DELETE FROM event_source_evidence"),
    db.prepare("DELETE FROM events"),
    db.prepare("DELETE FROM venues"),
  ]);
});

async function linkIntakeEvidence(
  eventIds: string[],
  intent: "create" | "link" = "create"
) {
  await db.batch([
    db.prepare(
      "INSERT OR IGNORE INTO instagram_sources (username, authority, qualification) VALUES ('fixture', 'venue', 'synthetic')"
    ),
    db.prepare(
      "INSERT OR IGNORE INTO intake_runs (id, local_date, reserved_usd, input) VALUES ('run', '2026-11-01', 1, '{}')"
    ),
    db
      .prepare(`INSERT OR IGNORE INTO intake_observations (id, run_id, post_id, source_username, post_url, caption, content_hash)
      VALUES ('post', 'run', 'post', 'fixture', 'https://www.instagram.com/p/fixture/', 'Synthetic post', ?)`)
      .bind("0".repeat(64)),
    db.prepare(
      "INSERT OR IGNORE INTO intake_candidates (id, revision, payload) VALUES ('candidate', 1, '{}')"
    ),
    db
      .prepare(
        "INSERT OR IGNORE INTO intake_candidate_revisions (candidate_id, revision, payload) VALUES ('candidate', 1, ?)"
      )
      .bind(
        JSON.stringify({
          intent,
          price_kind: "conditional",
          price_note: "A la gorra",
        })
      ),
    ...eventIds.map((eventId) =>
      db
        .prepare(
          "INSERT INTO event_source_evidence VALUES (?, 'candidate', 'post', 1)"
        )
        .bind(eventId)
    ),
  ]);
}

describe("public event reads on D1", () => {
  it.effect("does not read the full Agenda for each event detail", () =>
    Effect.gen(function* () {
      const now = Date.parse("2026-11-27T20:00:00.000Z");
      yield* TestClock.setTime(now);
      const current = yield* Effect.promise(() =>
        event("Actual", { starts_at: new Date(now).toISOString() })
      );
      const related = yield* Effect.promise(() =>
        event("Hoy", { starts_at: "2026-11-27T22:00:00.000Z", scope: "in" })
      );
      yield* Effect.promise(() =>
        db
          .prepare(`WITH RECURSIVE later(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM later WHERE n<500)
          INSERT INTO events (id, name, source, starts_at, scope, image_url)
          SELECT 'later-'||n, 'Otra semana', 'luma', '2027-03-01T18:00:00.000Z', 'in', 'flyer' FROM later`)
          .run()
      );
      const statements: D1PreparedStatement[] = [];
      const DB = {
        batch: db.batch.bind(db),
        prepare(sql: string) {
          const statement = db.prepare(sql);
          return {
            bind(...values: unknown[]) {
              const bound = statement.bind(...values);
              statements.push(bound);
              return bound;
            },
          };
        },
      };
      const detail = yield* withRequestBindingsEffect(
        { DB },
        getStandaloneEventDetailDataEffect(current)
      );
      expect(statements).toHaveLength(3);
      // Replay the exact reads together because D1's first() omits row counts.
      const results = yield* Effect.promise(() => db.batch(statements));
      expect(results.reduce((n, r) => n + r.meta.rows_read, 0)).toBeLessThan(
        100
      );
      expect(detail.relatedAgenda?.cards.map((card) => card.id)).toEqual([
        related,
      ]);
    })
  );

  it.effect.each([
    { scenario: "fewer than four", barrio: "Núñez", extra: 0, count: 2 },
    { scenario: "same barrio", barrio: "Núñez", extra: 6, count: 4 },
    { scenario: "adjacent barrios", barrio: "Belgrano", extra: 6, count: 4 },
    { scenario: "city fallback", barrio: "San Telmo", extra: 6, count: 4 },
    { scenario: "hidden location", barrio: null, extra: 6, count: 4 },
  ])("matches the full Agenda for $scenario", ({ barrio, extra, count }) =>
    Effect.gen(function* () {
      const now = new Date("2026-11-27T20:00:00.000Z");
      yield* TestClock.setTime(now.getTime());
      const current = yield* Effect.promise(async () => {
        const room = await venue("Sala", { neighborhood: "Núñez" });
        const fields = {
          starts_at: "2026-11-27T23:00:00.000Z",
          scope: "in",
          venue_id: room,
        } as const;
        const currentId = await event("Señal", {
          ...fields,
          location_hidden: !barrio,
        });
        const other = await venue("Otro espacio", { neighborhood: "Núñez" });
        const show = (name: string, venue_id: string, start: string) =>
          event(name, {
            ...fields,
            venue_id,
            starts_at: `2026-11-${start}:00.000Z`,
          });
        await show("SENAL!", room, "28T01:00");
        await show("Señal", room, "28T23:00");
        // The first slot has started. Four future slots still yield only one card.
        await show("Función", other, "27T19:00");
        const slot = await show("FUNCION", other, "28T01:00");
        await show("Función", other, "28T01:30");
        await show("Función", other, "28T02:00");
        await show("Función", other, "28T02:30");
        await linkIntakeEvidence([slot]);
        await db
          .prepare("UPDATE events SET scope = 'in' WHERE id = ?")
          .bind(slot)
          .run();
        const early = { ...fields, starts_at: "2026-11-27T21:00:00.000Z" };
        await event("Cancelado", { ...early, status: "canceled" });
        await event("Postergado", { ...early, status: "postponed" });
        await event("Oculto", { ...early, location_hidden: true });
        await event("Sin confirmar", { ...early, location_tba: true });
        await show("Terminado", room, "27T17:00");
        if (extra) {
          await event("Muestra en curso", {
            ...fields,
            starts_at: "2026-11-25T12:00:00.000Z",
            ends_at: "2026-11-28T23:00:00.000Z",
          });
        }
        await event("Sin foto", { ...early, image_url: null });
        await event("Fuera", { ...early, scope: "out" });
        const ties = Array.from({ length: extra }, (_, i) => {
          const venueId = id();
          return [
            db
              .prepare(
                "INSERT INTO venues (id, name, neighborhood) VALUES (?, ?, ?)"
              )
              .bind(venueId, `Sala ${i}`, barrio ?? "San Telmo"),
            db
              .prepare(`INSERT INTO events (id, name, source, starts_at, scope, venue_id, image_url)
              VALUES (?, ?, 'luma', ?, 'in', ?, 'flyer')`)
              .bind(id(), `Empate ${i}`, fields.starts_at, venueId),
          ];
        });
        if (ties.length) await db.batch(ties.flat());
        return currentId;
      });
      const previous = yield* Effect.promise(() => readDiscoveryAgenda(now));
      const detail = yield* getStandaloneEventDetailDataEffect(current);
      const expected = selectRelatedEventCards(previous, detail.event, 4);
      expect(expected?.cards).toHaveLength(count);
      expect(detail.relatedAgenda).toEqual(expected);
    })
  );

  it("looks up the agenda price qualifier by event ID instead of scanning intake plans per event", async () => {
    const { results } = await db
      .prepare(
        `EXPLAIN QUERY PLAN SELECT ${intakePriceAdvance("e")} FROM events e`
      )
      .all<{ detail: string }>();
    const steps = results.map((row) => row.detail);
    expect(steps).toContainEqual(
      expect.stringMatching(
        /^SEARCH (?:p|intake_plans) USING INDEX intake_plans_event_id \(event_id=\?\)$/u
      )
    );
    expect(steps).not.toContainEqual(
      expect.stringMatching(/^SCAN (?:p|intake_plans)\b/u)
    );
  });

  it.live.each([
    { scenario: "explicit link", linkIntent: "link" },
    {
      scenario: "exact-match create proposal committed as a link",
      linkIntent: "create",
    },
  ])(
    "qualifies only the current amount backed by committed advance price evidence: $scenario",
    ({ linkIntent }) =>
      Effect.gen(function* () {
        const date = "2026-11-19";
        const window = homeWindow(new Date(`${date}T08:00:00.000Z`));
        const room = yield* Effect.promise(() =>
          venue("Sala Ficticia", { neighborhood: "Palermo" })
        );
        const fields = {
          venue_id: room,
          starts_at: `${date}T23:00:00.000Z`,
          scope: "in",
          is_free: false,
          price: 10000,
        } as const;
        const advance = yield* Effect.promise(() =>
          event("Anticipada respaldada", fields)
        );
        const legacy = yield* Effect.promise(() =>
          event("Nota sin señal", fields)
        );
        const changed = yield* Effect.promise(() =>
          event("Monto corregido", {
            ...fields,
            price: 12000,
          })
        );
        const replaced = yield* Effect.promise(() =>
          event("Precio general posterior", fields)
        );
        const linked = yield* Effect.promise(() =>
          event("Evidencia adjunta sin corrección", fields)
        );
        yield* Effect.promise(() => linkIntakeEvidence([]));
        yield* Effect.promise(() =>
          db
            .prepare(`INSERT OR IGNORE INTO intake_observations (id, run_id, post_id, source_username, post_url, caption, content_hash)
      VALUES ('post-new', 'run', 'post-new', 'fixture', 'https://www.instagram.com/p/post-new/', 'Second synthetic post', ?)`)
            .bind("1".repeat(64))
            .run()
        );
        const fixed = {
          intent: "update",
          price_kind: "fixed",
          price_ars: 10000,
          price_note: "Anticipada con reserva",
        };
        const setPrices = async (
          eventId: string,
          payloads: Record<string, unknown>[],
          committed = payloads.length,
          action: "update" | "link" = "update"
        ) => {
          const candidate = id();
          const timestamp = (index: number) =>
            `2026-11-${(action === "link" ? 12 : 10) + index}T12:00:00.000Z`;
          await db.batch([
            db
              .prepare(
                "INSERT INTO intake_candidates (id, revision, payload) VALUES (?, ?, ?)"
              )
              .bind(
                candidate,
                payloads.length,
                JSON.stringify(payloads.at(-1))
              ),
            ...payloads.map((payload, index) =>
              db
                .prepare(`INSERT INTO intake_candidate_revisions (candidate_id, revision, payload, created_at)
          VALUES (?, ?, ?, ?)`)
                .bind(
                  candidate,
                  index + 1,
                  JSON.stringify(payload),
                  timestamp(index)
                )
            ),
            ...payloads.map((_, index) =>
              db
                .prepare(`INSERT INTO intake_plans (id, candidate_id, revision, action, event_id, payload, evidence, reasons, receipt)
          VALUES (?, ?, ?, ?, ?, '{}', '[]', '[]', ?)`)
                .bind(
                  id(),
                  candidate,
                  index + 1,
                  action,
                  eventId,
                  index < committed
                    ? JSON.stringify({ committed_at: timestamp(index) })
                    : null
                )
            ),
            ...payloads
              .slice(0, committed)
              .map((_, index) =>
                db
                  .prepare(
                    "INSERT INTO event_source_evidence VALUES (?, ?, ?, ?)"
                  )
                  .bind(
                    eventId,
                    candidate,
                    index === 0 ? "post" : "post-new",
                    index + 1
                  )
              ),
          ]);
        };
        const advancePrice = { ...fixed, price_advance: true };
        yield* Effect.promise(() =>
          setPrices(advance, [advancePrice, fixed], 1)
        );
        yield* Effect.promise(() =>
          setPrices(advance, [{ ...fixed, intent: linkIntent }], 1, "link")
        );
        yield* Effect.promise(() => setPrices(legacy, [fixed]));
        yield* Effect.promise(() => setPrices(changed, [advancePrice]));
        yield* Effect.promise(() => setPrices(replaced, [advancePrice, fixed]));
        yield* Effect.promise(() =>
          setPrices(
            linked,
            [{ ...advancePrice, intent: linkIntent }],
            1,
            "link"
          )
        );
        yield* Effect.promise(() =>
          db.prepare("UPDATE events SET scope = 'in'").run()
        );
        const qualifying = (
          rows: Array<{ id: string; priceAdvance?: boolean }>
        ) => rows.filter((row) => row.priceAdvance).map((row) => row.id);
        const { results } = yield* Effect.promise(() =>
          db.prepare(catalogSql(runWindow("hoy", date))).all()
        );
        expect(results).toHaveLength(5);
        expect(qualifying(results.map(toCatalogEvent))).toEqual([advance]);
        expect(
          qualifying(yield* Effect.promise(() => getHomeAgendaEvents(window)))
        ).toEqual([advance]);
        expect(
          qualifying(yield* Effect.promise(() => discoveryAgendaD1(db, window)))
        ).toEqual([advance]);
        for (const eventId of [advance, legacy, changed, replaced, linked]) {
          const detail = yield* getEventDetailDataEffect(eventId);
          expect(detail.event.priceAdvance).toBe(eventId === advance);
          expect(detail.meta.jsonLd.offers).toMatchObject({
            price: eventId === changed ? 12000 : 10000,
            priceCurrency: "ARS",
          });
        }
      })
  );

  it("home agenda: only eligible events, including ongoing ones and complete fallback dates", async () => {
    const window = homeWindow(new Date("2026-11-19T08:00:00.000Z"));
    const bar = await venue("Bar Sintético", {
      neighborhood: "Palermo",
      address: "Calle Falsa 123",
    });
    const exhibition = await event("Muestra de varios días", {
      starts_at: "2026-11-15T12:00:00.000Z",
      ends_at: window.tomorrow,
      venue_id: bar,
    });
    const finished = await event("Muestra cerrada", {
      starts_at: "2026-11-15T12:00:00.000Z",
      ends_at: window.start,
    });
    const older = await event("Ayer en Buenos Aires", {
      starts_at: "2026-11-19T02:59:59.999Z",
    });
    const first = await event("Empieza hoy a medianoche", {
      starts_at: window.start,
    });
    const missingImage = await event("Sin foto", {
      starts_at: window.start,
      image_url: null,
    });
    const emptyImage = await event("Foto vacía", {
      starts_at: window.start,
      image_url: "",
    });
    const laterMissingImage = await event("Sin foto después de la semana", {
      starts_at: window.end,
      image_url: null,
    });
    const linked = await event("Jazz a la gorra", {
      venue_id: bar,
      starts_at: window.tomorrow,
      is_free: false,
      facets: { eventType: ["concert"] },
    });
    const hidden = await event("Lugar privado", {
      venue_id: bar,
      location_hidden: true,
      starts_at: "2026-11-21T20:00:00.000Z",
    });
    const unconfirmed = await event("Lugar por confirmar", {
      venue_id: bar,
      location_tba: true,
      starts_at: "2026-11-22T20:00:00.000Z",
    });
    const canceled = await event("Cancelado", {
      status: "canceled",
      starts_at: window.start,
    });
    const out = await event("Fuera de alcance", { starts_at: window.start });
    await event("Sin clasificar", { starts_at: window.start });
    const tail = [];
    for (let day = 26; day <= 30; day++) {
      tail.push(
        await event(`Próximo ${day}`, {
          starts_at: `2026-11-${day}T03:00:00.000Z`,
        })
      );
    }
    const lateOnFourthDate = await event("Otro horario del cuarto día", {
      starts_at: "2026-11-30T02:59:59.999Z",
    });
    await linkIntakeEvidence([linked, out]);
    await db.batch([
      ...[
        exhibition,
        finished,
        older,
        first,
        linked,
        hidden,
        unconfirmed,
        canceled,
        missingImage,
        emptyImage,
        laterMissingImage,
        lateOnFourthDate,
        ...tail,
      ].map((eventId) =>
        db.prepare("UPDATE events SET scope = 'in' WHERE id = ?").bind(eventId)
      ),
      db.prepare("UPDATE events SET scope = 'out' WHERE id = ?").bind(out),
    ]);

    const cards = await getHomeAgendaEvents(window);
    expect(cards.map((card) => card.id)).toEqual([
      exhibition,
      older,
      first,
      linked,
      hidden,
      unconfirmed,
      ...tail.slice(0, 4),
      lateOnFourthDate,
    ]);
    expect(cards[0]).toMatchObject({
      ends_at: window.tomorrow,
      venue_id: bar,
      sourceUrl: null,
      music: false,
    });
    expect(
      selectHomeView(
        { window, events: cards, asOf: Date.parse("2026-11-19T08:00:00.000Z") },
        "hoy"
      ).events.map(({ id }) => id)
    ).toEqual([exhibition]);
    expect(cards[3]).toMatchObject({
      sourceUrl: "https://www.instagram.com/p/fixture/",
      price: null,
      is_free: false,
      payWhatYouCan: true,
      music: true,
      venue_name: "Bar Sintético",
      venue_neighborhood: "Palermo",
      venue_id: bar,
    });
    expect(cards[3]).not.toHaveProperty("venue_address");
    expect(cards[4]).toMatchObject({
      location_hidden: true,
      venue_name: null,
      venue_neighborhood: null,
      venue_id: null,
    });
    expect(cards[5]).toMatchObject({
      location_tba: true,
      venue_name: null,
      venue_neighborhood: null,
      venue_id: null,
    });
  });

  it.live(
    "projects catalog artwork as public URLs but authorizes the original with raw displayable rows",
    () =>
      Effect.gen(function* () {
        const window = homeWindow(new Date("2026-11-19T08:00:00.000Z"));
        const fields = { starts_at: window.start, scope: "in" } as const;
        const key = `${"a".repeat(64)}.png`;
        const reference = `r2:image/png:${key}`;
        const stored = yield* Effect.promise(() =>
          event("Imagen retenida", {
            ...fields,
            image_url: reference,
          })
        );
        const legacy = yield* Effect.promise(() =>
          event("Imagen anterior", fields)
        );
        const external =
          "https://images.lumacdn.com/uploads/flyer.png?sig=fixture";
        const scraped = yield* Effect.promise(() =>
          event("Imagen del CDN", {
            ...fields,
            image_url: external,
          })
        );
        const canceled = yield* Effect.promise(() =>
          event("No visible", {
            ...fields,
            status: "canceled",
            image_url: reference,
          })
        );
        const url = (eventId: string) =>
          `https://baeventos.com/api/event-artwork/${eventId}/${key}`;
        yield* Effect.promise(() =>
          db
            .prepare("UPDATE events SET image_url = ? WHERE id = ?")
            .bind(url(legacy), legacy)
            .run()
        );
        const expected = [
          [stored, url(stored)],
          [legacy, url(legacy)],
          [scraped, external],
        ];
        expect(
          (yield* Effect.promise(() => getHomeAgendaEvents(window))).map(
            (card) => [card.id, card.image_url]
          )
        ).toEqual(expected);
        const payloads = yield* Effect.promise(() =>
          eventsByIdsD1(
            db,
            expected.map(([eventId]) => eventId)
          )
        );
        for (const [index, [eventId, imageUrl]] of expected.entries()) {
          const detail = yield* getEventDetailDataEffect(eventId);
          expect(detail.meta.imageUrl).toBe(imageUrl);
          const payload = payloads[index]!;
          expect(payload.image_url).toBe(imageUrl);
          expect(toPublicEvent(payload).imageUrl).toBe(imageUrl);
        }
        expect(yield* Effect.promise(() => getEventArtwork(stored))).toEqual({
          image_url: reference,
        });
        const reads: string[] = [];
        const bucket = {
          get: async (objKey: string) => {
            reads.push(objKey);
            return {
              body: new Response("local artwork bytes").body!,
              httpMetadata: { contentType: "image/png" },
            };
          },
        };
        const original = (eventId: string) =>
          serveArtwork({
            request: new Request(url(eventId)),
            id: eventId,
            variant: key,
            lookup: getEventArtwork,
            bucket,
          });
        expect((yield* Effect.promise(() => original(canceled))).status).toBe(
          404
        );
        expect(reads).toEqual([]);
        for (const eventId of [stored, legacy])
          expect(
            yield* Effect.promise(async () => (await original(eventId)).text())
          ).toBe("local artwork bytes");
        expect(reads).toEqual([key, key]);
      })
  );

  it.live(
    "keeps pay-what-you-can events out of Gratis when D1 also marks them free",
    () =>
      Effect.gen(function* () {
        const window = homeWindow(new Date("2026-11-19T08:00:00.000Z"));
        const fields = {
          starts_at: window.start,
          scope: "in",
          is_free: true,
        } as const;
        const ticketUrl = "https://tickets.example/cuerdas";
        const fromNote = yield* Effect.promise(() =>
          event("Dúo de cuerdas", {
            ...fields,
            price: 0,
            ticket_url: ticketUrl,
          })
        );
        const fromTitle = yield* Effect.promise(() =>
          event("Cuarteto — Á LA GÓRRA", fields)
        );
        const fromDescription = yield* Effect.promise(() =>
          event("Taller de grabado", {
            ...fields,
            description_es: "Entrada a la go\u0301rra.",
          })
        );
        const free = yield* Effect.promise(() =>
          event("Muestra gratuita", fields)
        );
        yield* Effect.promise(() => linkIntakeEvidence([fromNote], "link"));
        yield* Effect.promise(() =>
          db
            .prepare("UPDATE events SET scope = 'in' WHERE id = ?")
            .bind(fromNote)
            .run()
        );

        const events = yield* Effect.promise(() => getHomeAgendaEvents(window));
        expect(
          events.map(({ id: eventId, is_free, payWhatYouCan }) => [
            eventId,
            is_free,
            payWhatYouCan,
          ])
        ).toEqual([
          [fromNote, true, true],
          [fromTitle, true, true],
          [fromDescription, true, true],
          [free, true, false],
        ]);
        expect(events[2]).not.toHaveProperty("description_es");
        expect(
          selectHomeView(
            { window, events, asOf: Date.parse(window.start) },
            "gratis"
          ).events.map(({ id: eventId }) => eventId)
        ).toEqual([free]);
        const detail = yield* getEventDetailDataEffect(fromNote);
        expect(detail.meta.jsonLd.isAccessibleForFree).toBeUndefined();
        expect(detail.meta.jsonLd.offers).toEqual({
          "@type": "Offer",
          url: ticketUrl,
        });
        expect(detail.event).not.toHaveProperty("priceNote");
      })
  );

  it("chat tools: any status, decoded like events_with_venues, missing ids throw", async () => {
    const bar = await venue("Bar Sintético", { address: "Calle Falsa 123" });
    const past = await event("Ya pasó", { venue_id: bar, status: "past" });
    const row = await getEventWithVenue(past);
    expect(row).toMatchObject({
      id: past,
      status: "past",
      venue_name: "Bar Sintético",
      venue_address: "Calle Falsa 123",
      categories: ["music"],
      is_free: true,
      location_hidden: false,
      facets: { genres: ["jazz"] },
    });
    expect(row).not.toHaveProperty("search_document");
    const pending = await event("En revisión", { status: "pending_review" });
    expect((await getEventWithVenue(pending)).status).toBe("pending_review");
    await expect(getEventWithVenue(id())).rejects.toThrow("not found");
  });

  it.live(
    "does not substitute a venue with a website for an unstated organizer",
    () =>
      Effect.gen(function* () {
        const bar = yield* Effect.promise(() =>
          venue("Bar Sintético", { address: "Calle Falsa 123" })
        );
        const website = "https://barsintetico.example";
        yield* Effect.promise(() =>
          db
            .prepare("UPDATE venues SET website = ? WHERE id = ?")
            .bind(website, bar)
            .run()
        );
        const visible = yield* Effect.promise(() =>
          event("Concierto", { venue_id: bar })
        );
        const hidden = yield* Effect.promise(() =>
          event("Lugar privado", {
            venue_id: bar,
            location_hidden: true,
          })
        );
        const detail = yield* getEventDetailDataEffect(visible);
        expect(detail.meta.jsonLd).not.toHaveProperty("organizer");
        expect(detail.meta.jsonLd.location.name).toBe("Bar Sintético");
        const hiddenJson = JSON.stringify(
          yield* getEventDetailDataEffect(hidden)
        );
        expect(hiddenJson).not.toContain(website);
        expect(hiddenJson).not.toContain("Bar Sintético");
        expect(hiddenJson).not.toContain("Calle Falsa 123");
        const tba = yield* Effect.promise(() =>
          event("Lugar por confirmar", {
            venue_id: bar,
            location_tba: true,
          })
        );
        const tbaJson = JSON.stringify(yield* getEventDetailDataEffect(tba));
        expect(tbaJson).not.toContain("Bar Sintético");
        expect(tbaJson).not.toContain("Calle Falsa 123");
      })
  );

  it.live(
    "reads a previous advertised night whose doors are still ahead and exposes stated detail credits",
    () =>
      Effect.gen(function* () {
        const window = homeWindow(new Date("2026-11-21T03:15:00.000Z"));
        const eventId = yield* Effect.promise(() =>
          event("Noche sintética", {
            starts_at: "2026-11-20T03:00:00.000Z",
            scope: "in",
            ticket_url: "https://example.com/event",
          })
        );
        const doorsAt = "2026-11-21T03:30:00.000Z",
          validFrom = "2026-11-17T18:00:00.000Z";
        yield* Effect.promise(() =>
          db
            .prepare(
              "UPDATE events SET time_tba = 1, doors_at = ?, organizer_name = ?, performers = ?, offers_valid_from = ? WHERE id = ?"
            )
            .bind(
              doorsAt,
              "Asociación Sur",
              JSON.stringify([{ name: "Trío Sol" }]),
              validFrom,
              eventId
            )
            .run()
        );
        expect(
          (yield* Effect.promise(() => getHomeAgendaEvents(window))).find(
            (row) => row.id === eventId
          )
        ).toMatchObject({ time_tba: true, doors_at: doorsAt });
        const detail = yield* getEventDetailDataEffect(eventId);
        expect(detail.meta.jsonLd).toMatchObject({
          startDate: "2026-11-20",
          doorTime: doorsAt,
          organizer: { name: "Asociación Sur" },
          performer: [{ name: "Trío Sol" }],
          offers: { validFrom },
        });
      })
  );

  it("keeps a previous-night event after doors and carries its doors clock in shared and MCP reads", async () => {
    const now = new Date("2026-11-21T04:15:00.000Z");
    const window = homeWindow(now);
    const starts_at = "2026-11-20T03:00:00.000Z",
      doorsAt = "2026-11-21T02:00:00.000Z";
    const eventId = await event("Noche anterior", { starts_at, scope: "in" });
    await db
      .prepare("UPDATE events SET time_tba = 1, doors_at = ? WHERE id = ?")
      .bind(doorsAt, eventId)
      .run();
    const events = await getHomeAgendaEvents(window);
    expect(
      selectHomeView({ window, asOf: now.getTime(), events }, "hoy").events.map(
        (event) => event.id
      )
    ).toContain(eventId);
    expect((await eventsByIdsD1(db, [eventId]))[0]).toMatchObject({
      starts_at,
      time_tba: true,
      doors_at: doorsAt,
    });
    const publicEvent = await getDisplayableEventById(eventId);
    expect(publicEvent && toPublicEvent(publicEvent)).toMatchObject({
      startsAt: starts_at,
      timeTba: true,
      doorsAt,
    });
  });

  it("MCP get_event: displayable events only, with the public columns", async () => {
    const live = await event("Público", { scope: "out" });
    const hidden = await event("Cancelado", { status: "canceled" });
    const record = await getDisplayableEventById(live);
    expect(record).toMatchObject({
      id: live,
      name: "Público",
      status: "scheduled",
      is_free: true,
    });
    expect(record).not.toHaveProperty("source");
    expect(record).not.toHaveProperty("facets");
    expect(await getDisplayableEventById(hidden)).toBeNull();
    expect(await getDisplayableEventById(id())).toBeNull();

    // Through the MCP Worker's own entry point, which records the env's DB binding.
    const handler = createWorkerHandler();
    const response = await handler(
      new Request("https://mcp.test/mcp", {
        method: "POST",
        headers: {
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
          origin: "https://claude.ai",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "get_event", arguments: { eventId: live } },
        }),
      }),
      {
        DB: db,
        MCP_RATE_LIMIT: { limit: async () => ({ success: true }) },
      },
      {} as Parameters<typeof handler>[2]
    );
    const text = await response.text();
    const body = JSON.parse(
      text.startsWith("event:")
        ? text
            .split("\n")
            .find((line) => line.startsWith("data: "))!
            .slice(6)
        : text
    );
    expect(
      body.result.structuredContent.events.map(
        (item: { id: string }) => item.id
      )
    ).toEqual([live]);
  });

  it("artwork lookup: the image of a scheduled or past event only", async () => {
    const live = await event("Con foto");
    const gone = await event("Cancelado", { status: "canceled" });
    expect(await getEventArtwork(live)).toEqual({
      image_url: "https://images.lumacdn.com/uploads/a.png",
    });
    expect(await getEventArtwork(gone)).toBeNull();
  });

  it("event facts: only the fact columns, with the venue withheld when the location is hidden or unconfirmed", async () => {
    const bar = await venue("Bar Sintético");
    const shown = await event("Visible", { venue_id: bar });
    const tba = await event("A confirmar", {
      venue_id: bar,
      location_tba: true,
    });
    const hidden = await event("Oculto", {
      venue_id: bar,
      location_hidden: true,
    });
    const facts = await getEventFactsByIds([shown, tba, hidden, shown, id()]);
    expect(facts.sort((a, b) => a.id.localeCompare(b.id))).toEqual(
      [
        {
          id: shown,
          name: "Visible",
          venue_id: bar,
          venue_name: "Bar Sintético",
          status: "scheduled",
        },
        {
          id: tba,
          name: "A confirmar",
          venue_id: null,
          venue_name: null,
          status: "scheduled",
        },
        {
          id: hidden,
          name: "Oculto",
          venue_id: null,
          venue_name: null,
          status: "scheduled",
        },
      ].sort((a, b) => a.id.localeCompare(b.id))
    );
    expect(await getEventFactsByIds([])).toEqual([]);
  });

  it("pinned event lookup: returns neighborhood, categories, and summaries while masking hidden/TBA locations", async () => {
    const bar = await venue("Bar Sintético", { neighborhood: "Palermo" });
    const shown = await event("Visible", {
      venue_id: bar,
      description_es: "Noche acústica.",
    });
    const hidden = await event("Secreto", {
      venue_id: bar,
      location_hidden: true,
    });
    expect(await getPinnedEventById(shown)).toMatchObject({
      id: shown,
      name: "Visible",
      venue_id: bar,
      venue_name: "Bar Sintético",
      venue_neighborhood: "Palermo",
      categories: ["music"],
      status: "scheduled",
    });
    expect(await getPinnedEventById(hidden)).toMatchObject({
      id: hidden,
      name: "Secreto",
      venue_id: null,
      venue_name: null,
      venue_neighborhood: null,
      status: "scheduled",
    });
    expect(await getPinnedEventById(id())).toBeNull();
  });

  it("venue details: the venue row, and a missing id throws as PostgREST .single() did", async () => {
    const bar = await venue("Bar Sintético", {
      neighborhood: "Almagro",
      address: "Calle Falsa 123",
    });
    expect(await getVenueById(bar)).toMatchObject({
      id: bar,
      name: "Bar Sintético",
      neighborhood: "Almagro",
      address: "Calle Falsa 123",
    });
    await expect(getVenueById(id())).rejects.toThrow("not found");
  });

  it("GET /api/events: every status by start, with the admin columns and no search document", async () => {
    const second = await event("Segundo", { starts_at: inDays(3) });
    const first = await event("Primero", {
      starts_at: inDays(-3),
      status: "past",
    });
    const events = await getEventsWithVenues(10);
    expect(events.map((row) => row.id)).toEqual([first, second]);
    expect(events[0]).toMatchObject({
      status: "past",
      is_free: true,
      categories: ["music"],
      venue_name: null,
    });
    expect(events[0]).not.toHaveProperty("facets");
    expect(events[0]).not.toHaveProperty("search_document");
    expect(await getEventsWithVenues(1)).toHaveLength(1);
  });

  it.effect(
    "bounds related-event D1 reads on a dense current-week catalog with repeated performances and hidden venues",
    () =>
      Effect.gen(function* () {
        const now = Date.parse("2026-11-27T20:00:00.000Z");
        yield* TestClock.setTime(now);
        const current = yield* Effect.promise(async () => {
          const room = await venue("Sala Central", { neighborhood: "Palermo" });
          const other = await venue("Espacio Norte", {
            neighborhood: "Palermo",
          });
          const fallback = await venue("Centro Sur", {
            neighborhood: "San Telmo",
          });
          const currentId = await event("Show Principal", {
            starts_at: "2026-11-27T23:00:00.000Z",
            scope: "in",
            venue_id: room,
          });
          // Dense same-week events, repeated performances, ongoing exhibitions, hidden venues, and sparse fallback barrio.
          const writes: D1PreparedStatement[] = [];
          for (let i = 0; i < 40; i++) {
            const starts = `2026-11-28T${String((i % 12) + 10).padStart(2, "0")}:00:00.000Z`;
            writes.push(
              db
                .prepare(
                  `INSERT INTO events (id, name, source, starts_at, scope, venue_id, image_url)
                   VALUES (?, ?, 'luma', ?, 'in', ?, 'flyer')`
                )
                .bind(
                  `dense-${i}`,
                  i < 10 ? "Ciclo Repetido" : `Evento ${i}`,
                  starts,
                  i % 3 === 0 ? room : other
                )
            );
          }
          for (let i = 0; i < 8; i++) {
            writes.push(
              db
                .prepare(
                  `INSERT INTO events (id, name, source, starts_at, ends_at, scope, venue_id, image_url)
                   VALUES (?, ?, 'luma', '2026-11-20T12:00:00.000Z', '2026-12-05T23:00:00.000Z', 'in', ?, 'flyer')`
                )
                .bind(`expo-${i}`, `Muestra ${i}`, other)
            );
          }
          for (let i = 0; i < 6; i++) {
            writes.push(
              db
                .prepare(
                  `INSERT INTO events (id, name, source, starts_at, scope, venue_id, image_url, location_hidden)
                   VALUES (?, ?, 'luma', '2026-11-28T20:00:00.000Z', 'in', ?, 'flyer', 1)`
                )
                .bind(`hidden-${i}`, `Secreto ${i}`, room)
            );
          }
          writes.push(
            db
              .prepare(
                `INSERT INTO events (id, name, source, starts_at, scope, venue_id, image_url)
                 VALUES ('fallback-1', 'San Telmo Vivo', 'luma', '2026-11-28T22:00:00.000Z', 'in', ?, 'flyer')`
              )
              .bind(fallback)
          );
          // 200 out-of-week future events (Jan-Jun 2027) must not be scanned by the current-week query.
          for (let i = 0; i < 200; i++) {
            const month = String((i % 6) + 1).padStart(2, "0");
            const day = String((i % 28) + 1).padStart(2, "0");
            writes.push(
              db
                .prepare(
                  `INSERT INTO events (id, name, source, starts_at, scope, venue_id, image_url)
                   VALUES (?, ?, 'luma', ?, 'in', ?, 'flyer')`
                )
                .bind(
                  `future-${i}`,
                  `Futuro ${i}`,
                  `2027-${month}-${day}T21:00:00.000Z`,
                  other
                )
            );
          }
          await db.batch(writes);
          return currentId;
        });

        const statements: D1PreparedStatement[] = [];
        const DB = {
          batch: db.batch.bind(db),
          prepare(sql: string) {
            const statement = db.prepare(sql);
            return {
              bind(...values: unknown[]) {
                const bound = statement.bind(...values);
                statements.push(bound);
                return bound;
              },
            };
          },
        };
        const fullAgenda = yield* Effect.promise(() =>
          readDiscoveryAgenda(new Date(now))
        );
        const detail = yield* withRequestBindingsEffect(
          { DB },
          getStandaloneEventDetailDataEffect(current)
        );
        const expected = selectRelatedEventCards(fullAgenda, detail.event, 4);
        expect(detail.relatedAgenda).toEqual(expected);
        expect(detail.relatedAgenda?.cards).toHaveLength(4);
        expect(statements).toHaveLength(3);
        const results = yield* Effect.promise(() => db.batch(statements));
        const rowsRead = results.reduce((sum, r) => sum + r.meta.rows_read, 0);
        // Measured 509 rows_read with 40 current-week + 8 ongoing expos + 6 hidden + 1 fallback + 200 out-of-week future events.
        expect(rowsRead).toBeLessThan(650);
      })
  );
});
