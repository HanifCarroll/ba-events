// @vitest-environment happy-dom
import { Router } from "@effect/ui";
import { ssr } from "@effect/ui/html/testing";
import { TestHost } from "@effect/ui/testing";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "@effect/vitest";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";

import { ENRICHMENT_VERSION } from "#shared/lib/background/store.server.ts";
import { bindTestRequestBindings } from "#shared/lib/db/request-bindings.server.ts";

import { freshD1 } from "../../tests/support/d1.ts";
import { App, preloadLazyRoutesForTest } from "./App.ts";
import { AppRoute } from "./routes.ts";
import {
  BaEventosBackend,
  BaEventosBackendLive,
  makeRequestCatalogFeedLayer,
} from "./server/BaEventosServerLive.ts";
import { AuthFeed } from "./services/AuthClient.ts";
import { ChatBackend } from "./services/ChatRuntime.ts";
import { GuestChatStore } from "./services/GuestChatStore.ts";
import { PwaController } from "./services/PwaInstall.ts";

const asOf = "2026-11-27T22:00:00.000Z";
const soon = "2026-11-27T23:00:00.000Z";
const started = "2026-11-27T21:00:00.000Z";
const past = "2026-11-26T20:00:00.000Z";

let fixture: Awaited<ReturnType<typeof freshD1>>;

beforeAll(async () => {
  await preloadLazyRoutesForTest();
  fixture = await freshD1();
  bindTestRequestBindings({ DB: fixture.db });
  await fixture.db.batch([
    fixture.db.prepare(
      `INSERT INTO venues (id, name, neighborhood, address, instagram_handle)
       VALUES
        ('v-1', 'Sala de Ejemplo', 'Palermo', 'Honduras 4800', NULL),
        ('v-2', 'Bar Cultural Ejemplo', 'Villa Crespo', '1200 Julián Álvarez, Buenos Aires, Cdad. Autónoma de Buenos Aires, C1414', NULL),
        ('v-3', '788 Loyola, Buenos Aires, CABA, C1414', 'Palermo', '788 Loyola, Buenos Aires, CABA, C1414', 'loyolademo'),
        ('v-4', '788 Loyola', 'Palermo', '788 Loyola, Buenos Aires, CABA, C1414', NULL),
        ('v-5', '788 Loyola', 'Villa Crespo', '788 Loyola, Buenos Aires, 1414', NULL),
        ('v-6', '788 Loyola, Buenos Aires, 1414', 'Villa Crespo', '788 Loyola, Buenos Aires, 1414', NULL)`
    ),
    fixture.db
      .prepare(
        `INSERT INTO events
        (id, name, source, venue_id, starts_at, ends_at, status, scope, description_display_es, description_display_en, is_free)
       VALUES
        ('upcoming', 'Recital Futuro', 'passline', 'v-1', ?, ?, 'scheduled', 'in', 'Descripción del recital.', 'Concert description.', 1),
        ('ongoing', 'Ciclo en Curso', 'passline', 'v-1', ?, '2026-11-28T06:00:00.000Z', 'scheduled', 'in', 'Ya empezó.', 'Already started.', 0),
        ('hidden-loc', 'Fiesta Secreta', 'luma', 'v-1', ?, NULL, 'scheduled', 'in', 'Lugar al inscribirse.', 'Location after registration.', 0),
        ('past', 'Show Pasado', 'passline', 'v-1', ?, '2026-11-26T22:00:00.000Z', 'past', 'in', 'Ya pasó.', 'Already ended.', 0)`
      )
      .bind(soon, "2026-11-28T01:00:00.000Z", started, soon, past),
    fixture.db
      .prepare(
        `INSERT INTO events
        (id, name, source, venue_id, starts_at, ends_at, status, scope, description_display_es, description_display_en, is_free, price, link, image_url, event_kind)
       VALUES
        ('paid-ig', 'Tributo de Ejemplo', 'instagram', 'v-2', ?, ?, 'scheduled', 'in', 'Show pago.', 'Paid show.', 0, 16000, 'https://www.instagram.com/p/demo/', 'https://example.test/flyer.jpg', 'music'),
        ('paid-ig-ended', 'Tributo Pasado', 'instagram', 'v-2', ?, ?, 'past', 'in', 'Show pasado.', 'Past show.', 0, 16000, 'https://www.instagram.com/p/past/', 'https://example.test/flyer.jpg', 'exhibition'),
        ('raw-addr-exhibition', 'Muestra en Loyola', 'instagram', 'v-3', ?, ?, 'scheduled', 'in', 'Muestra contemporánea.', 'Contemporary exhibition.', 0, 5000, 'https://www.instagram.com/p/exh/', 'https://example.test/flyer2.jpg', 'exhibition'),
        ('abbr-addr-concert', 'Ciclo en Loyola', 'instagram', 'v-4', ?, ?, 'scheduled', 'in', 'Ciclo acústico.', 'Acoustic session.', 1, 0, 'https://www.instagram.com/p/abbr/', 'https://example.test/flyer2.jpg', 'music'),
        ('paid-ig-passline-ended', 'Muestra Pasada Passline', 'instagram', 'v-2', ?, ?, 'past', 'in', 'Muestra pasada.', 'Past exhibition.', 0, 12000, 'https://www.instagram.com/p/past2/', 'https://example.test/flyer2.jpg', 'exhibition'),
        ('paid-ig-canceled', 'Show Cancelado IG', 'instagram', 'v-2', ?, ?, 'canceled', 'in', 'Show cancelado.', 'Canceled show.', 0, 15000, 'https://www.instagram.com/p/canceled/', 'https://example.test/flyer.jpg', 'music'),
        ('numeric-postal-abbr', 'Ciclo Postal Corto', 'instagram', 'v-5', ?, ?, 'scheduled', 'in', 'Show en Villa Crespo.', 'Show in Villa Crespo.', 1, 0, 'https://www.instagram.com/p/p1/', 'https://example.test/flyer.jpg', 'music'),
        ('numeric-postal-full', 'Ciclo Postal Completo', 'instagram', 'v-6', ?, ?, 'scheduled', 'in', 'Show en Villa Crespo.', 'Show in Villa Crespo.', 1, 0, 'https://www.instagram.com/p/p2/', 'https://example.test/flyer.jpg', 'music')`
      )
      .bind(
        soon,
        "2026-11-28T01:00:00.000Z",
        past,
        "2026-11-26T22:00:00.000Z",
        soon,
        "2026-11-28T01:00:00.000Z",
        soon,
        "2026-11-28T01:00:00.000Z",
        past,
        "2026-11-26T22:00:00.000Z",
        soon,
        "2026-11-28T01:00:00.000Z",
        soon,
        "2026-11-28T01:00:00.000Z",
        soon,
        "2026-11-28T01:00:00.000Z"
      ),
    fixture.db.prepare(
      `UPDATE events SET ticket_url = 'https://www.passline.com/eventos/muestra-demo' WHERE id IN ('raw-addr-exhibition', 'paid-ig-passline-ended')`
    ),
    fixture.db.prepare(
      `UPDATE events SET location_hidden = 1 WHERE id = 'hidden-loc'`
    ),
    fixture.db
      .prepare(
        `INSERT INTO event_background
        (event_id, status, match_confidence, match_signals, entity_keys, context_es, context_en, structured_facts, sources, search_text, source_fingerprint, enrichment_version, enriched_at, updated_at)
       VALUES
        ('upcoming', 'completed', 'confirmed', '["title"]', '[]', ?, ?, ?, '[]', 'Recital Futuro jazz intimate', 'fp-upcoming', ?, ?, ?)`
      )
      .bind(
        "Contexto cultural de ejemplo.",
        "Sample cultural background.",
        JSON.stringify({ genres: ["jazz"], vibeTags: ["intimate"] }),
        ENRICHMENT_VERSION,
        asOf,
        asOf
      ),
  ]);
}, 60_000);

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  bindTestRequestBindings({});
  await fixture?.dispose();
});

function renderEventDetail(id: string, locale: "es" | "en", pathSuffix = "") {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(asOf));
  return Effect.gen(function* () {
    const backend = yield* BaEventosBackend;
    const url = `/events/${id}${pathSuffix}`;
    const preloaded = yield* backend.getFullEventDetail(id);
    const feedLayer = makeRequestCatalogFeedLayer(
      {
        ...backend,
        getFullEventDetail: () => Effect.succeed(preloaded),
      },
      {
        request: new Request(`https://baeventos.com${url}`),
        locale,
        session: null,
      }
    );
    return yield* ssr(App, Router.props(AppRoute), {
      budget: "1000 millis",
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Router.memory({ routes: AppRoute, url }),
          TestHost.layer(),
          TestClock.layer(),
          feedLayer,
          AuthFeed.layerSample,
          ChatBackend.layerSample,
          GuestChatStore.layerSample,
          PwaController.layerSample
        )
      )
    );
  }).pipe(Effect.provide(BaEventosBackendLive));
}

describe("Effect UI EventDetailPage SSR", () => {
  it.live(
    "renders event details, cultural background card, and localized from=chat back link",
    () =>
      Effect.gen(function* () {
        const resEs = yield* renderEventDetail("upcoming", "es", "?from=chat");
        expect(resEs.html).toContain("Recital Futuro");
        expect(resEs.html).toContain("Sala de Ejemplo");
        expect(resEs.html).toContain("Honduras 4800");
        expect(resEs.html).toContain("Contexto cultural de ejemplo.");
        expect(resEs.html).toContain('href="/chat"');

        const resEsMetaDesc = resEs.head.meta.find(
          (m) => m.name === "description"
        )?.content;
        expect(resEsMetaDesc).toBe("Descripción del recital.");
        expect(JSON.stringify(resEs.head.jsonLd)).toContain(
          "Descripción del recital."
        );

        const resEn = yield* renderEventDetail("upcoming", "en");
        expect(resEn.html).toContain("Sample cultural background.");
        expect(resEn.html).toContain('href="/"');
        const resEnMetaDesc = resEn.head.meta.find(
          (m) => m.name === "description"
        )?.content;
        expect(resEnMetaDesc).toBe("Concert description.");
      })
  );

  it.live("hides private location details when location_hidden is set", () =>
    Effect.gen(function* () {
      const res = yield* renderEventDetail("hidden-loc", "es");
      expect(res.html).toContain("Fiesta Secreta");
      expect(res.html).not.toContain("Honduras 4800");
    })
  );

  it.live(
    "renders bilingual report-issue trigger on upcoming standalone pages and omits it on ended pages",
    () =>
      Effect.gen(function* () {
        const resEs = yield* renderEventDetail("upcoming", "es");
        expect(resEs.html).toContain('data-section="report-event-issue"');
        expect(resEs.html).toContain("Reportar un cambio o cancelación");

        const resEn = yield* renderEventDetail("upcoming", "en");
        expect(resEn.html).toContain('data-section="report-event-issue"');
        expect(resEn.html).toContain("Report a change or cancellation");

        expect(resEs.head.meta.some((m) => m.name === "robots")).toBe(false);

        const resEnded = yield* renderEventDetail("past", "es");
        expect(resEnded.html).not.toContain(
          'data-section="report-event-issue"'
        );
        expect(
          resEnded.head.meta.some(
            (m) => m.name === "robots" && m.content === "noindex, follow"
          )
        ).toBe(true);
      })
  );

  it.live(
    "renders destination-accurate paid CTAs, AI chat label-in-name, flyer trigger, formatted addresses, and grammatical localized browse links",
    () =>
      Effect.gen(function* () {
        const resEs = yield* renderEventDetail("paid-ig", "es");
        expect(resEs.html).toContain("Entradas e info en Instagram");
        expect(resEs.html).toContain("Preguntar al chat IA");
        expect(resEs.html).toContain(
          'aria-label="Preguntar al chat IA sobre Tributo de Ejemplo"'
        );
        expect(resEs.html).toContain("Ampliar el flyer de Tributo de Ejemplo");
        expect(resEs.html).toContain("Julián Álvarez 1200");
        expect(resEs.html).not.toContain("1200 Julián Álvarez");
        expect(resEs.html).toContain('data-section="event-explore-links"');
        expect(resEs.html).toContain("Ver qué hay en Villa Crespo");
        expect(resEs.html).toContain("Más música en vivo");

        const resEn = yield* renderEventDetail("paid-ig", "en");
        expect(resEn.html).toContain("Tickets &amp; info on Instagram");
        expect(resEn.html).toContain("Ask AI chat");
        expect(resEn.html).toContain(
          'aria-label="Ask AI chat about Tributo de Ejemplo"'
        );
        expect(resEn.html).toContain("Enlarge flyer for Tributo de Ejemplo");
        expect(resEn.html).toContain('href="/en/live-music"');
        expect(resEn.html).toContain('href="/en/villa-crespo"');
        expect(resEn.html).toContain("More live music");

        // Paid Instagram event with a Passline ticket_url must not say Instagram,
        // must use grammatical plural "Más muestras" / "More exhibitions",
        // and must format a raw Google address stored as venue_name.
        const resPasslineEs = yield* renderEventDetail(
          "raw-addr-exhibition",
          "es"
        );
        expect(resPasslineEs.html).toContain("Conseguir entradas en Passline");
        expect(resPasslineEs.html).not.toContain(
          "Entradas e info en Instagram"
        );
        expect(resPasslineEs.html).toContain("Más muestras");
        expect(resPasslineEs.html).toContain("Loyola 788");
        expect(resPasslineEs.html).toContain(
          'aria-label="Instagram de Loyola 788: @loyolademo"'
        );
        expect(resPasslineEs.html).not.toContain("788 Loyola");
        expect(resPasslineEs.head.jsonLd[0]?.value).toMatchObject({
          location: {
            name: "Loyola 788",
            address: { streetAddress: "Loyola 788" },
          },
        });

        // Related-event cards on a same-barrio event format both full and abbreviated raw-address venue names.
        const resUpcomingPalermo = yield* renderEventDetail("upcoming", "es");
        expect(resUpcomingPalermo.html).toContain("Ciclo en Loyola");
        expect(resUpcomingPalermo.html).toContain("Loyola 788");
        expect(resUpcomingPalermo.html).not.toContain("788 Loyola");

        const resPasslineEn = yield* renderEventDetail(
          "raw-addr-exhibition",
          "en"
        );
        expect(resPasslineEn.html).toContain("Get tickets on Passline");
        expect(resPasslineEn.html).toContain("More exhibitions");
        expect(resPasslineEn.html).toContain('href="/en/art-exhibitions"');
        expect(resPasslineEn.html).toContain('href="/en/palermo"');

        // Ended and canceled events use informational labels without purchase prompts in both locales.
        const resEndedIg = yield* renderEventDetail("paid-ig-ended", "es");
        expect(resEndedIg.html).toContain("Ver en Instagram");
        expect(resEndedIg.html).not.toContain("Entradas e info en Instagram");

        const resEndedPasslineEs = yield* renderEventDetail(
          "paid-ig-passline-ended",
          "es"
        );
        expect(resEndedPasslineEs.html).toContain("Ver en Passline");
        expect(resEndedPasslineEs.html).not.toContain("Conseguir entradas");

        const resEndedPasslineEn = yield* renderEventDetail(
          "paid-ig-passline-ended",
          "en"
        );
        expect(resEndedPasslineEn.html).toContain("View on Passline");
        expect(resEndedPasslineEn.html).not.toContain("Get tickets");

        const resCanceledEs = yield* renderEventDetail(
          "paid-ig-canceled",
          "es"
        );
        expect(resCanceledEs.html).toContain("Ver en Instagram");
        expect(resCanceledEs.html).not.toContain("Entradas e info");

        const resCanceledEn = yield* renderEventDetail(
          "paid-ig-canceled",
          "en"
        );
        expect(resCanceledEn.html).toContain("View on Instagram");
        expect(resCanceledEn.html).not.toContain("Tickets &amp; info");

        // Trailing numeric postal codes ("..., Buenos Aires, 1414") format and deduplicate
        // identically in HTML and JSON-LD for both abbreviated and identical full venue names.
        for (const id of ["numeric-postal-abbr", "numeric-postal-full"]) {
          const resPostal = yield* renderEventDetail(id, "es");
          expect(resPostal.html).toContain("Loyola 788");
          expect(resPostal.html).not.toContain("788 Loyola");
          expect(resPostal.head.jsonLd[0]?.value).toMatchObject({
            location: {
              name: "Loyola 788",
              address: { streetAddress: "Loyola 788" },
            },
          });
        }
      })
  );
});
