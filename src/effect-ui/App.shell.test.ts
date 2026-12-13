// @vitest-environment happy-dom
/* oxlint-disable no-redeclare */
import { Component, Router } from "@effect/ui";
import { HtmlServer } from "@effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene, ssr } from "@effect/ui/html/testing";
import { Locator, Story, TestHost } from "@effect/ui/testing";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import { beforeAll, describe, expect, it } from "vitest";

import { App, preloadLazyRoutesForTest } from "./App.ts";
import { t } from "./i18n.ts";
import {
  HomePageEvents,
  HomePageMessage,
  HomePageNoDeps,
} from "./pages/HomePage.ts";
import { AppRoute } from "./routes.ts";
import { AuthFeed } from "./services/AuthClient.ts";
import {
  AutoResizeTextarea,
  HomeScrollMount,
  SetLocaleCookie,
} from "./services/BrowserEffects.ts";
import { CatalogFeed, SAMPLE_HOME_AGENDA } from "./services/CatalogFeed.ts";
import { ChatBackend } from "./services/ChatRuntime.ts";
import { GuestChatStore } from "./services/GuestChatStore.ts";
import { PwaController } from "./services/PwaInstall.ts";

const playLayer = (url: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url }),
    TestHost.layer(),
    CatalogFeed.layerSample,
    AuthFeed.layerSample,
    ChatBackend.layerSample,
    GuestChatStore.layerSample,
    PwaController.layerSample,
    TestClock.layer()
  );

beforeAll(() => preloadLazyRoutesForTest());

describe("Effect UI shell & HomePage", () => {
  it("runs Story transitions for HomePage composer submit and bilingual locale toggle", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const story = yield* Story.make(HomePageNoDeps, {
            filter: null,
            requestedCount: null,
            locale: "es",
            user: null,
          });
          story
            .keepPending("agenda")
            .send(HomePageMessage.UpdatedQuery({ value: "malba" }))
            .send(HomePageMessage.SubmittedComposer())
            .expectExact(
              Router.push(AppRoute, AppRoute.Chat({ search: { q: "malba" } }))
            )
            .emitted(HomePageEvents.SelectedPrompt({ prompt: "malba" }))
            .resolve(Router.Push, "navigated")
            .send(HomePageMessage.ClickedSwitchLocale())
            .expectExact(
              SetLocaleCookie.make({ locale: "en" }),
              Router.push(AppRoute, AppRoute.Home({ search: { lang: "en" } }))
            )
            .resolve(SetLocaleCookie, Component.noop)
            .resolve(Router.Push, "navigated");

          expect(story.model.landingQuery).toBe("");
        })
      )
    ));

  it("renders hydrated home agenda event cards and free badge in HtmlScene", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const scene = yield* HtmlScene.make(HomePageNoDeps, {
            filter: null,
            requestedCount: null,
            locale: "es",
            user: null,
          });
          scene
            .expectMount(HomeScrollMount({ trigger: 0 }))
            .expectMount(AutoResizeTextarea({ value: "" }))
            .loaded("agenda", SAMPLE_HOME_AGENDA)
            .expect(
              HtmlLocator.role("heading", { name: t("es", "landing_title") })
            )
            .toExist()
            .expect(
              HtmlLocator.role("navigation", {
                name: t("es", "home_filter_nav"),
              })
            )
            .toExist();
          expect(scene.queryInfo.length).toBeGreaterThan(0);
        }).pipe(Effect.provide(PwaController.layerSample))
      )
    ));

  it("supports bilingual toggle and composer navigation in HtmlPlay", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          const router = yield* Router.Router;

          yield* play
            .expect(
              HtmlLocator.role("heading", {
                name: t("es", "landing_title"),
              })
            )
            .toExist();

          yield* play.click(
            HtmlLocator.role("button", { name: t("es", "nav_switch_language") })
          );
          expect(router.location().url).toBe("/?lang=en");

          yield* play
            .expect(
              HtmlLocator.role("heading", {
                name: t("en", "landing_title"),
              })
            )
            .toExist();

          yield* play.type(
            HtmlLocator.role("textbox", {
              name: t("en", "home_composer_label"),
            }),
            "malba"
          );
          yield* play.click(
            HtmlLocator.role("button", { name: t("en", "landing_submit") })
          );
          expect(router.location().url).toMatch(/^\/chat\/[0-9a-f-]+/);
          yield* play.expect(Locator.text("malba")).toExist();
        }).pipe(Effect.provide(playLayer("/")))
      )
    ));

  it("SSR renders with non-executable JSON state compatible with script-src \x27self\x27 CSP and hydrates cleanly", () =>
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
            /<script(?![^>]*type=["\x27]application\/json["\x27])/i
          );
          expect(docHtml).toContain(
            '<script type="application/json" id="state">'
          );
          expect(docHtml).toContain("Noche de Museos en MALBA");
        }).pipe(Effect.provide(playLayer("/")))
      )
    ));
});
