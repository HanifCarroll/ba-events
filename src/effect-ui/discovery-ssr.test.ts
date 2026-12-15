// @vitest-environment happy-dom
/* oxlint-disable no-redeclare */
import { Router } from "@effect/ui";
import { ssr } from "@effect/ui/html/testing";
import { TestHost } from "@effect/ui/testing";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { useCloudflareBindings } from "#shared/lib/db/search-bindings.server.ts";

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

let fixture: Awaited<ReturnType<typeof freshD1>>;

beforeAll(async () => {
  await preloadLazyRoutesForTest();
  fixture = await freshD1();
  useCloudflareBindings({ DB: fixture.db });
  const futureStart = new Date(Date.now() + 2 * 3600_000).toISOString();
  const futureEnd = new Date(Date.now() + 5 * 3600_000).toISOString();
  await fixture.db.batch([
    fixture.db.prepare(
      `INSERT INTO venues (id, name, neighborhood) VALUES ('fixture-sala', 'Sala de Ejemplo', 'Almagro')`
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
        const isEventsList = path === "/events";
        const preloadedAgenda =
          isBarrioIndex || isEventsList
            ? null
            : yield* backend.getDiscoveryAgenda({ kind: "agenda", slug: path });
        const preloadedBarrios = isBarrioIndex
          ? yield* backend.getBarrioIndex({
              lang: path === "/en/neighborhoods" ? "en" : "es",
            })
          : null;
        const feedLayer = makeRequestCatalogFeedLayer(
          {
            ...backend,
            ...(preloadedAgenda !== null
              ? { getDiscoveryAgenda: () => Effect.succeed(preloadedAgenda) }
              : {}),
            ...(preloadedBarrios !== null
              ? { getBarrioIndex: () => Effect.succeed(preloadedBarrios) }
              : {}),
          },
          {
            request: new Request(`https://baeventos.com${path}`, {
              headers: { cookie: `PARAGLIDE_LOCALE=${locale}` },
            }),
            locale,
            session: null,
          }
        );
        return yield* ssr(App, Router.props(AppRoute), {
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
});
