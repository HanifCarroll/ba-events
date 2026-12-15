// @vitest-environment happy-dom
/* oxlint-disable no-redeclare */
import { Router } from "@effect/ui";
import { HtmlLocator, HtmlPlay, ssr } from "@effect/ui/html/testing";
import { TestHost } from "@effect/ui/testing";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { useCloudflareBindings } from "#shared/lib/db/search-bindings.server.ts";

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
  useCloudflareBindings({ DB: fixture.db });
  const futureStart = new Date(Date.now() + 2 * 3600_000).toISOString();
  const futureEnd = new Date(Date.now() + 5 * 3600_000).toISOString();
  await fixture.db.batch([
    fixture.db.prepare(
      `INSERT INTO venues (id, name, neighborhood) VALUES ('fixture-sala', 'Sala de Ejemplo', 'Almagro'), ('paused-sala', 'Sala En Pausa', 'Palermo')`
    ),
    fixture.db
      .prepare(
        `INSERT INTO events
        (id, name, source, starts_at, ends_at, status, scope, image_url, venue_id, is_free, facets, description_summary_es, description_summary_en)
       VALUES
        ('ongoing-exhibition', 'Muestra de ejemplo', 'luma', ?, ?, 'scheduled', 'in', 'https://example.test/exhibition.png', 'fixture-sala', 1, '{"eventType":["exhibition"]}', 'Muestra gratuita en Almagro.', 'Free exhibition in Almagro.')`
      )
      .bind(futureStart, futureEnd),
  ]);
}, 60_000);

afterAll(async () => {
  useCloudflareBindings({});
  await fixture?.dispose();
});

async function renderDiscovery(path: string, locale: "es" | "en") {
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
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
        const isGuide =
          path.startsWith("/guia/") || path.startsWith("/en/guides/");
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
      }).pipe(Effect.provide(BaEventosBackendLive))
    )
  );
}

describe("Effect UI discovery SSR", () => {
  it("renders Spanish agenda in Spanish even when cookie locale is en", async () => {
    const rendered = await renderDiscovery("/agenda/gratis", "en");
    expect(rendered.head.html.lang).toBe("es");
    expect(rendered.html).toContain("Muestra de ejemplo");
    expect(rendered.html).toContain("Gratis");
    const serializedJsonLd = JSON.stringify(rendered.head.jsonLd);
    expect(serializedJsonLd).toContain("Muestra gratuita en Almagro.");
    expect(serializedJsonLd).not.toContain("Free exhibition in Almagro.");
  });

  it("renders English discovery route with <html lang='en'>", async () => {
    const rendered = await renderDiscovery("/en/free-events-this-week", "es");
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
  });

  it("renders all 48 CABA barrio links in SSR HTML on /agenda/barrios including quiet barrios", async () => {
    const rendered = await renderDiscovery("/agenda/barrios", "es");
    const links = new Set(
      [...rendered.html.matchAll(/href="(\/agenda\/barrio\/[a-z0-9-]+)"/g)].map(
        (m) => m[1]
      )
    );
    expect(links.size).toBe(48);
    expect(links.has("/agenda/barrio/parque-avellaneda")).toBe(true);
    expect(JSON.stringify(rendered.head.jsonLd)).toContain("CollectionPage");
  });

  it("emits noindex, nofollow on the legacy /events list route", async () => {
    const rendered = await renderDiscovery("/events", "es");
    expect(
      rendered.head.meta.some(
        (m) => m.name === "robots" && m.content === "noindex, nofollow"
      )
    ).toBe(true);
  });

  it("renders /lugares and /en/venues directories linking active venues with bidirectional hreflang", async () => {
    const es = await renderDiscovery("/lugares", "es");
    expect(es.head.html.lang).toBe("es");
    expect(es.html).toContain('href="/lugares/sala-de-ejemplo"');
    expect(es.html).not.toContain('href="/lugares/sala-en-pausa"');
    expect(JSON.stringify(es.head.jsonLd)).toContain("CollectionPage");
    const esLinks = JSON.stringify(es.head.links);
    expect(esLinks).toContain('"hreflang":"en"');
    expect(esLinks).toContain("/en/venues");

    const en = await renderDiscovery("/en/venues", "en");
    expect(en.head.html.lang).toBe("en");
    expect(en.html).toContain('href="/lugares/sala-de-ejemplo"');
    const enLinks = JSON.stringify(en.head.links);
    expect(enLinks).toContain('"hreflang":"es"');
    expect(enLinks).toContain("/lugares");
  });

  it("keeps paused known venues at 200 with nearby fallback events while unknown slugs fail", async () => {
    const paused = await renderDiscovery("/lugares/sala-en-pausa", "es");
    expect(paused.notFoundTriggered).toBe(false);
    expect(paused.html).toContain("Sala En Pausa");
    expect(paused.html).toContain("Muestra de ejemplo");
    expect(paused.html).not.toContain("No encontramos ese lugar.");
    expect(JSON.stringify(paused.head.jsonLd)).toContain('"Place"');

    const unknown = await renderDiscovery("/lugares/sala-inexistente", "es");
    expect(unknown.notFoundTriggered).toBe(true);
    expect(unknown.html).toContain("No encontramos ese lugar.");
  });

  it("renders new English topic and barrio hubs with bidirectional hreflang", async () => {
    const exhibitions = await renderDiscovery("/en/art-exhibitions", "es");
    expect(exhibitions.head.html.lang).toBe("en");
    expect(exhibitions.html).toContain("Muestra de ejemplo");
    const exLinks = JSON.stringify(exhibitions.head.links);
    expect(exLinks).toContain('"hreflang":"es"');
    expect(exLinks).toContain("/agenda/muestras");

    const villaCrespo = await renderDiscovery("/en/villa-crespo", "es");
    expect(villaCrespo.head.html.lang).toBe("en");
    const vcLinks = JSON.stringify(villaCrespo.head.links);
    expect(vcLinks).toContain('"hreflang":"es"');
    expect(vcLinks).toContain("/agenda/barrio/villa-crespo");
  });

  it("exposes all new English topic, venue, and barrio shortcuts inside the open English navigation drawer", async () => {
    await Effect.runPromise(
      Effect.scoped(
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
      )
    );
  });

  it("renders bilingual Content Capsule guides with Article/FAQ schema, hreflang, and hub links", async () => {
    const extractBlock = (html: string, marker: string, closingTag: string) => {
      const start = html.indexOf(marker);
      expect(start).toBeGreaterThan(-1);
      const end = html.indexOf(closingTag, start);
      expect(end).toBeGreaterThan(start);
      return html.slice(start, end);
    };

    const esGuide = await renderDiscovery(
      "/guia/teatro-independiente-buenos-aires",
      "en"
    );
    expect(esGuide.head.html.lang).toBe("es");
    const esArticle = extractBlock(
      esGuide.html,
      'data-section="guide-article"',
      "</article>"
    );
    expect(esArticle).toContain('data-capsule="true"');
    expect(esArticle).toContain('href="/agenda/teatro"');
    expect(esArticle).toContain('href="/lugares/teatro-picadero"');
    const esLinks = JSON.stringify(esGuide.head.links);
    expect(esLinks).toContain('"hreflang":"en"');
    expect(esLinks).toContain("/en/guides/independent-theater-buenos-aires");
    const esJsonLd = JSON.stringify(esGuide.head.jsonLd);
    expect(esJsonLd).toContain('"WebPage"');
    expect(esJsonLd).toContain('"Article"');
    expect(esJsonLd).toContain('"BreadcrumbList"');
    expect(esJsonLd).toContain('"FAQPage"');

    const enGuide = await renderDiscovery(
      "/en/guides/free-culture-buenos-aires",
      "es"
    );
    expect(enGuide.head.html.lang).toBe("en");
    const enArticle = extractBlock(
      enGuide.html,
      'data-section="guide-article"',
      "</article>"
    );
    expect(enArticle).toContain('href="/en/free-events-this-week"');
    expect(enArticle).toContain('href="/lugares/usina-del-arte"');
    const enLinks = JSON.stringify(enGuide.head.links);
    expect(enLinks).toContain('"hreflang":"es"');
    expect(enLinks).toContain("/guia/agenda-cultural-gratis-buenos-aires");

    const parentHub = await renderDiscovery("/agenda/gratis", "es");
    const callout = extractBlock(
      parentHub.html,
      'data-section="related-guide-callout"',
      "</section>"
    );
    expect(callout).toContain(
      'href="/guia/agenda-cultural-gratis-buenos-aires"'
    );
  });
});
