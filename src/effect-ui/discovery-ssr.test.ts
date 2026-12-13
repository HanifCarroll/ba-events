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
        (id, name, source, starts_at, ends_at, status, scope, image_url, venue_id, is_free, facets)
       VALUES
        ('ongoing-exhibition', 'Muestra de ejemplo', 'luma', ?, ?, 'scheduled', 'in', 'https://example.test/exhibition.png', 'fixture-sala', 1, '{"eventType":["exhibition"]}')`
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
        const agendaQuery = path.startsWith("/agenda/")
          ? { kind: "agenda" as const, slug: path }
          : { kind: "agenda" as const, slug: path };
        const preloaded = yield* backend.getDiscoveryAgenda(agendaQuery);
        const feedLayer = makeRequestCatalogFeedLayer(
          {
            ...backend,
            getDiscoveryAgenda: () => Effect.succeed(preloaded),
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
  });

  it("renders English discovery route with <html lang='en'>", async () => {
    const rendered = await renderDiscovery("/en/free-events-this-week", "es");
    expect(rendered.head.html.lang).toBe("en");
    expect(rendered.html).toContain("Muestra de ejemplo");
  });
});
