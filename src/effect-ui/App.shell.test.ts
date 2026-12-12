// @vitest-environment happy-dom
/* oxlint-disable no-redeclare */
import { Router } from "@effect/ui";
import { HtmlServer } from "@effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene, ssr } from "@effect/ui/html/testing";
import { Locator, Story, TestHost } from "@effect/ui/testing";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vitest";

import type { CompactEvent } from "./api/BaEventosApi.ts";
import { App, AppMessage, AppNoDeps } from "./App.ts";
import { AppRoute } from "./routes.ts";
import { CatalogFeed } from "./services/CatalogFeed.ts";

const sampleEvents: ReadonlyArray<CompactEvent> = [
  {
    id: "ba-1",
    title: "Noche de Museos en MALBA",
    venueName: "MALBA",
    neighborhood: "Palermo",
    startsAt: "2026-12-12T20:00:00.000Z",
    category: "arte",
    isFree: true,
    artworkUrl: null,
  },
];

const playLayer = (url: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url }),
    TestHost.layer(),
    CatalogFeed.layerSample,
    TestClock.layer()
  );

describe("Effect UI shell", () => {
  it("runs Story transitions for search submit and bilingual locale toggle", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const home = AppRoute.Home({ search: {} });
          const story = yield* Story.make(AppNoDeps, { route: home });
          story
            .keepPending("happeningSoon")
            .send(AppMessage.UpdatedSearch({ value: "malba" }))
            .send(AppMessage.SubmittedSearch())
            .expectExact(
              Router.push(AppRoute, AppRoute.Events({ search: { q: "malba" } }))
            )
            .resolve(Router.Push, "navigated")
            .send(AppMessage.RequestedToggleLocale())
            .expectExact(Router.patchSearch(AppRoute, home, { lang: "en" }))
            .resolve(Router.PatchSearch, "navigated");

          expect(story.model.searchInput).toBe("malba");
          expect(story.model.route._tag).toBe("Home");
        })
      )
    ));

  it("renders loading status and hydrated event cards in HtmlScene", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const scene = yield* HtmlScene.make(AppNoDeps, {
            route: AppRoute.Home({ search: {} }),
          });
          scene
            .expect(HtmlLocator.role("status"))
            .toExist()
            .loaded("happeningSoon", sampleEvents)
            .expect(
              HtmlLocator.role("heading", { name: "Noche de Museos en MALBA" })
            )
            .toExist()
            .expect(Locator.text("Gratis"))
            .toExist();

          expect(scene.queryInfo.length).toBeGreaterThan(0);
        })
      )
    ));

  it("supports bilingual toggle and search navigation in HtmlPlay", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          const router = yield* Router.Router;

          yield* play
            .expect(
              HtmlLocator.role("heading", {
                name: "Descubre qué hacer hoy en Buenos Aires",
              })
            )
            .toExist();

          yield* play.click(
            HtmlLocator.role("button", { name: "Switch language (EN)" })
          );
          expect(router.location().url).toBe("/?lang=en");

          yield* play
            .expect(
              HtmlLocator.role("heading", {
                name: "Discover what to do tonight in Buenos Aires",
              })
            )
            .toExist();

          yield* play.type(
            HtmlLocator.role("searchbox", {
              name: "Search events, neighborhoods, or venues",
            }),
            "malba"
          );
          yield* play.click(HtmlLocator.role("button", { name: "Search" }));
          expect(router.location().url).toBe("/events?q=malba&lang=en");
        }).pipe(Effect.provide(playLayer("/")))
      )
    ));

  it("SSR renders with non-executable JSON state compatible with script-src 'self' CSP and hydrates cleanly", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const rendered = yield* ssr(App, Router.props(AppRoute), {
            budget: "300 millis",
          });

          expect(rendered.html).toContain("Noche de Museos en MALBA");
          expect(rendered.adopted.length).toBeGreaterThan(0);
          const docHtml = HtmlServer.document(
            '<!doctype html><html><head></head><body><div id="app"><!--app-html--></div></body></html>',
            {
              html: rendered.html,
              head: "",
              state: rendered.state,
              htmlAttributes: "",
              bodyAttributes: "",
              model: rendered.model,
              failures: [],
            }
          );
          expect(docHtml).not.toMatch(
            /<script(?![^>]*type=["']application\/json["'])/i
          );
          expect(docHtml).toContain(
            '<script type="application/json" id="state">'
          );
          expect(docHtml).toContain("Noche de Museos en MALBA");
        }).pipe(Effect.provide(playLayer("/")))
      )
    ));
});
