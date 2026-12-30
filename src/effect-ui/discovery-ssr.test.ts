// @vitest-environment happy-dom
import { Router } from "@effect/ui";
import { HtmlLocator, HtmlPlay, ssr } from "@effect/ui/html/testing";
import { TestHost } from "@effect/ui/testing";
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";

import { guidePages, guidePaths } from "#features/discovery/lib/guide-pages.ts";
import { bindTestRequestBindings } from "#shared/lib/db/request-bindings.server.ts";

import { freshD1 } from "../../tests/support/d1.ts";
import { App, preloadLazyRoutesForTest } from "./App.ts";
import { MainLayoutChrome } from "./components/MainLayout.ts";
import { AppRoute } from "./routes.ts";
import {
  BaEventosBackend,
  BaEventosBackendLive,
  makeRequestCatalogFeedLayer,
} from "./server/BaEventosServerLive.ts";
import { AuthFeed } from "./services/AuthClient.ts";
import { CatalogFeed } from "./services/CatalogFeed.ts";
import { ChatBackend } from "./services/ChatRuntime.ts";
import { GuestChatStore } from "./services/GuestChatStore.ts";
import { PwaController } from "./services/PwaInstall.ts";

let fixture: Awaited<ReturnType<typeof freshD1>>;

beforeAll(async () => {
  await preloadLazyRoutesForTest();
  fixture = await freshD1();
  bindTestRequestBindings({ DB: fixture.db });
  const futureStart = new Date(Date.now() + 2 * 3600_000).toISOString();
  const futureEnd = new Date(Date.now() + 5 * 3600_000).toISOString();
  const laterStart = new Date(Date.now() + 12 * 86_400_000).toISOString();
  const laterEnd = new Date(
    Date.now() + 12 * 86_400_000 + 3 * 3600_000
  ).toISOString();
  await fixture.db.batch([
    fixture.db.prepare(
      `INSERT INTO venues (id, name, neighborhood, address) VALUES ('fixture-sala', 'Sala de Ejemplo', 'Almagro', '788 Loyola, Buenos Aires, CABA, C1414'), ('raw-addr-sala', '788 Loyola, Buenos Aires, CABA, C1414', 'Villa Crespo', '788 Loyola, Buenos Aires, CABA, C1414'), ('abbr-addr-sala', '788 Loyola', 'Palermo', '788 Loyola, Buenos Aires, CABA, C1414'), ('plain-title-sala', '5 a La Cara', 'Almagro', '5 a La Cara'), ('paused-sala', 'Sala En Pausa', 'Palermo', NULL)`
    ),
    fixture.db
      .prepare(
        `INSERT INTO events
        (id, name, source, starts_at, ends_at, status, scope, image_url, venue_id, is_free, facets, description_summary_es, description_summary_en)
       VALUES
        ('ongoing-exhibition', 'Muestra de ejemplo', 'luma', ?, ?, 'scheduled', 'in', 'https://example.test/exhibition.png', 'fixture-sala', 1, '{"eventType":["exhibition"]}', 'Muestra gratuita en Almagro.', 'Free exhibition in Almagro.'),
        ('later-concert', 'Recital del mes próximo', 'luma', ?, ?, 'scheduled', 'in', 'https://example.test/concert.png', 'fixture-sala', 0, '{"eventType":["music"]}', 'Recital futuro en Almagro.', 'Future concert in Almagro.'),
        ('raw-venue-card', 'Noche en Loyola', 'luma', ?, ?, 'scheduled', 'in', 'https://example.test/concert.png', 'raw-addr-sala', 1, '{"eventType":["music"]}', 'Música en Villa Crespo.', 'Music in Villa Crespo.'),
        ('abbr-venue-card', 'Acústico en Palermo', 'luma', ?, ?, 'scheduled', 'in', 'https://example.test/concert.png', 'abbr-addr-sala', 1, '{"eventType":["music"]}', 'Acústico en Palermo.', 'Acoustic in Palermo.'),
        ('plain-title-card', 'Peña en 5 a La Cara', 'luma', ?, ?, 'scheduled', 'in', 'https://example.test/concert.png', 'plain-title-sala', 1, '{"eventType":["music"]}', 'Peña en Almagro.', 'Music in Almagro.')`
      )
      .bind(
        futureStart,
        futureEnd,
        laterStart,
        laterEnd,
        futureStart,
        futureEnd,
        futureStart,
        futureEnd,
        futureStart,
        futureEnd
      ),
  ]);
}, 60_000);

afterAll(async () => {
  bindTestRequestBindings({});
  await fixture?.dispose();
});

const renderDiscovery = Effect.fnUntraced(function* (
  path: string,
  locale: "es" | "en"
) {
  const backend = yield* BaEventosBackend;
  const isBarrioIndex =
    path === "/agenda/barrios" || path === "/en/neighborhoods";
  const isVenueIndex = path === "/lugares" || path === "/en/venues";
  const isVenueDetail = path.startsWith("/lugares/");
  const isEnBarrio = [
    "/en/palermo",
    "/en/recoleta",
    "/en/san-telmo",
    "/en/villa-crespo",
    "/en/la-boca",
    "/en/puerto-madero",
  ].includes(path);
  const isEventsList = path === "/events";
  const isGuide = path.startsWith("/guia/") || path.startsWith("/en/guides/");
  const shouldPreloadAgenda =
    !isBarrioIndex && !isVenueIndex && !isEventsList && !isGuide;
  const preloadedAgenda = shouldPreloadAgenda
    ? yield* backend.getDiscoveryAgenda(
        isVenueDetail
          ? { kind: "venue", slug: path.slice("/lugares/".length) }
          : isEnBarrio
            ? { kind: "en-barrio", slug: path.slice("/en/".length) }
            : { kind: "agenda", slug: path }
      )
    : null;
  const preloadedBarrios = isBarrioIndex
    ? yield* backend.getBarrioIndex({
        lang: path === "/en/neighborhoods" ? "en" : "es",
      })
    : null;
  const preloadedVenues = isVenueIndex
    ? yield* backend.getVenueIndex({
        lang: path === "/en/venues" ? "en" : "es",
      })
    : null;
  let notFoundTriggered = false;
  const feedLayer = makeRequestCatalogFeedLayer(
    {
      ...backend,
      ...(shouldPreloadAgenda
        ? { getDiscoveryAgenda: () => Effect.succeed(preloadedAgenda) }
        : {}),
      ...(preloadedBarrios !== null
        ? { getBarrioIndex: () => Effect.succeed(preloadedBarrios) }
        : {}),
      ...(preloadedVenues !== null
        ? { getVenueIndex: () => Effect.succeed(preloadedVenues) }
        : {}),
    },
    {
      request: new Request(`https://baeventos.com${path}`, {
        headers: { cookie: `PARAGLIDE_LOCALE=${locale}` },
      }),
      locale,
      session: null,
      onNotFound: () => {
        notFoundTriggered = true;
      },
    }
  );
  const result = yield* ssr(App, Router.props(AppRoute), {
    budget: "1000 millis",
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        Router.memory({ routes: AppRoute, url: path }),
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

  return { ...result, notFoundTriggered };
}, Effect.provide(BaEventosBackendLive));

describe("Effect UI discovery SSR", () => {
  it.live(
    "renders Spanish agenda in Spanish even when cookie locale is en",
    () =>
      Effect.gen(function* () {
        const rendered = yield* renderDiscovery("/agenda/gratis", "en");
        expect(rendered.head.html.lang).toBe("es");
        expect(rendered.html).toContain("Muestra de ejemplo");
        expect(rendered.html).toContain("Gratis");
        const serializedJsonLd = JSON.stringify(rendered.head.jsonLd);
        expect(serializedJsonLd).toContain("Muestra gratuita en Almagro.");
        expect(serializedJsonLd).not.toContain("Free exhibition in Almagro.");
      })
  );

  it.live("renders English discovery route with <html lang='en'>", () =>
    Effect.gen(function* () {
      const rendered = yield* renderDiscovery(
        "/en/free-events-this-week",
        "es"
      );
      expect(rendered.head.html.lang).toBe("en");
      expect(rendered.html).toContain("Muestra de ejemplo");
      expect(rendered.html).toContain('id="main-content"');
      expect(rendered.html).toContain('aria-label="ES: En castellano"');
      const serializedJsonLd = JSON.stringify(rendered.head.jsonLd);
      expect(serializedJsonLd).toContain("CollectionPage");
      expect(serializedJsonLd).toContain("BreadcrumbList");
      expect(serializedJsonLd).toContain("FAQPage");
      expect(serializedJsonLd).toContain("Free exhibition in Almagro.");
      expect(serializedJsonLd).not.toContain("Muestra gratuita en Almagro.");
    })
  );

  it.live(
    "renders all 48 CABA barrio links in SSR HTML on /agenda/barrios including quiet barrios",
    () =>
      Effect.gen(function* () {
        const rendered = yield* renderDiscovery("/agenda/barrios", "es");
        const links = new Set(
          [
            ...rendered.html.matchAll(/href="(\/agenda\/barrio\/[a-z0-9-]+)"/g),
          ].map((m) => m[1])
        );
        expect(links.size).toBe(48);
        expect(links.has("/agenda/barrio/parque-avellaneda")).toBe(true);
        expect(JSON.stringify(rendered.head.jsonLd)).toContain(
          "CollectionPage"
        );
      })
  );

  it.live("emits noindex, nofollow on the legacy /events list route", () =>
    Effect.gen(function* () {
      const rendered = yield* renderDiscovery("/events", "es");
      expect(
        rendered.head.meta.some(
          (m) => m.name === "robots" && m.content === "noindex, nofollow"
        )
      ).toBe(true);
    })
  );

  it.live(
    "renders /lugares and /en/venues directories linking active venues with bidirectional hreflang",
    () =>
      Effect.gen(function* () {
        const es = yield* renderDiscovery("/lugares", "es");
        expect(es.head.html.lang).toBe("es");
        expect(es.html).toContain('href="/lugares/sala-de-ejemplo"');
        expect(es.html).not.toContain('href="/lugares/sala-en-pausa"');
        expect(JSON.stringify(es.head.jsonLd)).toContain("CollectionPage");
        const esLinks = JSON.stringify(es.head.links);
        expect(esLinks).toContain('"hreflang":"en"');
        expect(esLinks).toContain("/en/venues");

        const en = yield* renderDiscovery("/en/venues", "en");
        expect(en.head.html.lang).toBe("en");
        expect(en.html).toContain('href="/lugares/sala-de-ejemplo"');
        const enLinks = JSON.stringify(en.head.links);
        expect(enLinks).toContain('"hreflang":"es"');
        expect(enLinks).toContain("/lugares");
      })
  );

  it.live(
    "keeps paused known venues at 200 with nearby fallback events while unknown slugs fail",
    () =>
      Effect.gen(function* () {
        const paused = yield* renderDiscovery("/lugares/sala-en-pausa", "es");
        expect(paused.notFoundTriggered).toBe(false);
        expect(paused.html).toContain("Sala En Pausa");
        expect(paused.html).toContain("Muestra de ejemplo");
        expect(paused.html).not.toContain("No encontramos esa sala");
        expect(JSON.stringify(paused.head.jsonLd)).toContain('"Place"');

        const unknown = yield* renderDiscovery(
          "/lugares/sala-inexistente",
          "es"
        );
        expect(unknown.notFoundTriggered).toBe(true);
        expect(unknown.html).toContain("No encontramos esa sala");
      })
  );

  it.live(
    "renders new English topic and barrio hubs with bidirectional hreflang",
    () =>
      Effect.gen(function* () {
        const exhibitions = yield* renderDiscovery("/en/art-exhibitions", "es");
        expect(exhibitions.head.html.lang).toBe("en");
        expect(exhibitions.html).toContain("Muestra de ejemplo");
        const exLinks = JSON.stringify(exhibitions.head.links);
        expect(exLinks).toContain('"hreflang":"es"');
        expect(exLinks).toContain("/agenda/muestras");

        const villaCrespo = yield* renderDiscovery("/en/villa-crespo", "es");
        expect(villaCrespo.head.html.lang).toBe("en");
        const vcLinks = JSON.stringify(villaCrespo.head.links);
        expect(vcLinks).toContain('"hreflang":"es"');
        expect(vcLinks).toContain("/agenda/barrio/villa-crespo");
      })
  );

  it.effect(
    "exposes all new English topic, venue, and barrio shortcuts inside the open English navigation drawer",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(MainLayoutChrome, {
          route: AppRoute.EnThisWeek(),
          locale: "en",
          user: null,
        });
        yield* play.click(HtmlLocator.role("button", { name: "Open menu" }));

        const expectedLabels = [
          "Live music",
          "Jazz",
          "Markets",
          "Theater",
          "Art exhibitions",
          "Venues",
          "Villa Crespo",
          "La Boca",
          "Puerto Madero",
        ];
        let verified = 0;
        for (const label of expectedLabels) {
          yield* play
            .expect(HtmlLocator.role("link", { name: label }))
            .toExist();
          verified += 1;
        }
        expect(verified).toBe(expectedLabels.length);
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            Router.memory({ routes: AppRoute, url: "/en/this-week" }),
            TestHost.layer(),
            TestClock.layer(),
            CatalogFeed.layerSample,
            PwaController.layerSample
          )
        )
      )
  );

  it.live(
    "renders all six bilingual Content Capsule guides with Article/FAQ schema, hreflang, and two-way hub links",
    () =>
      Effect.gen(function* () {
        const extractBlock = (
          html: string,
          marker: string,
          closingTag: string
        ) => {
          const startIdx = html.indexOf(marker);
          expect(startIdx).toBeGreaterThan(-1);
          const endIdx = html.indexOf(closingTag, startIdx);
          expect(endIdx).toBeGreaterThan(startIdx);
          return html.slice(startIdx, endIdx);
        };

        for (const path of guidePaths) {
          const guide = guidePages[path];
          const oppositeLocale = guide.lang === "es" ? "en" : "es";
          const rendered = yield* renderDiscovery(guide.path, oppositeLocale);
          expect(rendered.head.html.lang).toBe(guide.lang);

          const article = extractBlock(
            rendered.html,
            'data-section="guide-article"',
            "</article>"
          );
          expect(article).toContain('data-capsule="true"');
          expect(article).toContain(`href="${guide.parentHub.href}"`);
          const firstVenue = guide.sections.flatMap(
            (sec) => sec.venues ?? []
          )[0];
          expect(firstVenue).toBeDefined();
          if (firstVenue) {
            expect(article).toContain(`href="${firstVenue.href}"`);
          }

          const links = JSON.stringify(rendered.head.links);
          expect(links).toContain(`"hreflang":"${oppositeLocale}"`);
          expect(links).toContain(guide.alternatePath);

          const jsonLd = JSON.stringify(rendered.head.jsonLd);
          expect(jsonLd).toContain('"WebPage"');
          expect(jsonLd).toContain('"Article"');
          expect(jsonLd).toContain('"BreadcrumbList"');
          expect(jsonLd).toContain('"FAQPage"');

          const parentHub = yield* renderDiscovery(
            guide.parentHub.href,
            oppositeLocale
          );
          const callout = extractBlock(
            parentHub.html,
            'data-section="related-guide-callout"',
            "</section>"
          );
          expect(callout).toContain(`href="${guide.path}"`);
        }
      })
  );

  it.effect(
    "renders horizontal topic switcher pills on agenda pages and splits venue events into this week vs later",
    () =>
      Effect.gen(function* () {
        const agendaEs = yield* renderDiscovery("/agenda/teatro", "es");
        expect(agendaEs.html).toContain('data-section="agenda-topic-pills"');
        expect(agendaEs.html).toContain('href="/agenda/jazz"');
        expect(agendaEs.html).toContain('aria-current="page"');

        const agendaEn = yield* renderDiscovery("/en/jazz", "en");
        expect(agendaEn.html).toContain('data-section="agenda-topic-pills"');
        expect(agendaEn.html).toContain('href="/en/theater"');

        const venue = yield* renderDiscovery("/lugares/sala-de-ejemplo", "es");
        expect(venue.html).toContain("Loyola 788");
        expect(venue.html).not.toContain("788 Loyola");
        expect(venue.html).toContain("Esta semana");
        expect(venue.html).toContain("Próximas semanas");

        // Venue whose stored name & address are both a raw Google address renders
        // formatted "Loyola 788" in both heading and agenda cards.
        const rawVenue = yield* renderDiscovery(
          "/lugares/788-loyola-buenos-aires-caba-c1414",
          "es"
        );
        expect(rawVenue.html).toContain("Loyola 788");
        expect(rawVenue.html).toContain("Noche en Loyola");
        expect(rawVenue.html).not.toContain("788 Loyola, Buenos Aires");
        expect(JSON.stringify(rawVenue.head.jsonLd)).toContain(
          '"streetAddress":"Loyola 788"'
        );

        // Plain venue title equal to stored address ("5 a La Cara") must not fabricate
        // a reordered "a La Cara 5" address row.
        const plainTitleVenue = yield* renderDiscovery(
          "/lugares/5-a-la-cara",
          "es"
        );
        expect(plainTitleVenue.html).toContain("5 a La Cara");
        expect(plainTitleVenue.html).not.toContain("a La Cara 5");
        expect(plainTitleVenue.html).not.toContain("Dirección");
        expect(JSON.stringify(plainTitleVenue.head.jsonLd)).toContain(
          '"streetAddress":"5 a La Cara"'
        );
        expect(JSON.stringify(plainTitleVenue.head.jsonLd)).not.toContain(
          "a La Cara 5"
        );

        // Shared agenda and venue-index routes format both full and abbreviated raw
        // addresses into "Loyola 788" while leaving "5 a La Cara" intact.
        const musicAgenda = yield* renderDiscovery("/agenda/esta-semana", "es");
        expect(musicAgenda.html).toContain("Acústico en Palermo");
        expect(musicAgenda.html).toContain("Loyola 788");
        expect(musicAgenda.html).not.toContain("788 Loyola");
        expect(musicAgenda.html).toContain("5 a La Cara");
        expect(musicAgenda.html).not.toContain("a La Cara 5");

        const venuesEs = yield* renderDiscovery("/lugares", "es");
        expect(venuesEs.html).toContain("Loyola 788");
        expect(venuesEs.html).toContain("5 a La Cara");
        expect(venuesEs.html).not.toContain("788 Loyola, Buenos Aires");
        expect(venuesEs.html).not.toContain("a La Cara 5");

        const venuesEn = yield* renderDiscovery("/en/venues", "en");
        expect(venuesEn.html).toContain("Loyola 788");
        expect(venuesEn.html).toContain("5 a La Cara");
        expect(venuesEn.html).not.toContain("788 Loyola, Buenos Aires");
        expect(venuesEn.html).not.toContain("a La Cara 5");
      })
  );
});
