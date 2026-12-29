// @vitest-environment happy-dom
import { Router } from "@effect/ui";
import { HtmlHydrate } from "@effect/ui/html";
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { AppRoute } from "./routes.ts";
import { AuthFeed } from "./services/AuthClient.ts";
import { CatalogFeed } from "./services/CatalogFeed.ts";
import { ChatBackend } from "./services/ChatRuntime.ts";
import { GuestChatStore } from "./services/GuestChatStore.ts";
import { PwaController } from "./services/PwaInstall.ts";

vi.mock("@effect/ui/html", async (importOriginal) => {
  const html = await importOriginal<typeof import("@effect/ui/html")>();
  return {
    ...html,
    BrowserRouter: { ...html.BrowserRouter, layer: () => Layer.empty },
    HtmlHydrate: {
      ...html.HtmlHydrate,
      hydrateEffect: vi.fn(() => Effect.succeed({ adopted: Effect.void })),
    },
  };
});

const path = "/events/test-event";
const retryKey = `ba-preload-reload:${path}`;
const chunk = "./pages/EventDetailPage.ts";
const agendaChunk = "./pages/AgendaPage.ts";
const originalPushState = history.pushState;
const originalReplaceState = history.replaceState;

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.spyOn(window, "addEventListener");
  history.replaceState(null, "", path);
  document.head.innerHTML = `
    <title>Fixture event | BA Eventos</title>
    <link rel="canonical" href="https://baeventos.com${path}">
    <link rel="alternate" hreflang="es" href="https://baeventos.com${path}">
    <meta name="robots" content="noindex, follow">
    <script type="application/ld+json">{"@type":"Event","name":"Fixture event"}</script>`;
  document.body.innerHTML = `
    <div id="app"><main><h1>Fixture event</h1></main></div>
    <script id="state" type="application/json">{}</script>`;
});

afterEach(() => {
  vi.doUnmock(chunk);
  vi.doUnmock(agendaChunk);
  for (const [type, listener, options] of vi.mocked(window.addEventListener)
    .mock.calls) {
    window.removeEventListener(type, listener, options);
  }
  vi.restoreAllMocks();
  history.pushState = originalPushState;
  history.replaceState = originalReplaceState;
  sessionStorage.clear();
  document.head.replaceChildren();
  document.body.replaceChildren();
});

test.each(["available", "already tried", "unavailable"])(
  "keeps the server body and head when the page chunk fails and retry storage is %s",
  async (storage) => {
    const reload = vi
      .spyOn(window.location, "reload")
      .mockImplementation(() => {});
    if (storage === "already tried") sessionStorage.setItem(retryKey, "1");
    if (storage === "unavailable") {
      vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
        throw new DOMException("Storage unavailable", "SecurityError");
      });
    }
    const importPage = vi.fn(() => {
      window.dispatchEvent(
        new Event("vite:preloadError", { cancelable: true })
      );
      throw new Error("Page chunk was not found");
    });
    vi.doMock(chunk, importPage);
    const body = document.body.innerHTML;
    const head = document.head.innerHTML;

    await import("./entry.client.ts");
    await vi.dynamicImportSettled();

    expect(importPage).toHaveBeenCalledOnce();
    expect(HtmlHydrate.hydrateEffect).not.toHaveBeenCalled();
    expect(document.body.innerHTML).toBe(body);
    expect(document.head.innerHTML).toBe(head);
    expect(reload).toHaveBeenCalledTimes(storage === "available" ? 1 : 0);
    if (storage !== "unavailable")
      expect(sessionStorage.getItem(retryKey)).toBe("1");
  }
);

test("hydrates after importing the initial page and re-enables recovery only for its path", async () => {
  const otherRetryKey = "ba-preload-reload:/agenda/gratis";
  sessionStorage.setItem(retryKey, "1");
  sessionStorage.setItem(otherRetryKey, "1");
  const reload = vi
    .spyOn(window.location, "reload")
    .mockImplementation(() => {});
  const importPage = vi.fn(() =>
    vi.importActual<typeof import("./pages/EventDetailPage.ts")>(
      "./pages/EventDetailPage.ts"
    )
  );
  vi.doMock(chunk, importPage);

  await import("./entry.client.ts");
  await vi.dynamicImportSettled();

  expect(importPage).toHaveBeenCalledOnce();
  await expect(importPage.mock.results[0]?.value).resolves.toHaveProperty(
    "EventDetailPage"
  );
  await vi.waitFor(() =>
    expect(HtmlHydrate.hydrateEffect).toHaveBeenCalledOnce()
  );
  expect(sessionStorage.getItem(retryKey)).toBeNull();
  expect(sessionStorage.getItem(otherRetryKey)).toBe("1");
  window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
  expect(reload).not.toHaveBeenCalled();
  expect(importPage).toHaveBeenCalledBefore(
    vi.mocked(HtmlHydrate.hydrateEffect)
  );
});

it.effect.each(["available", "already tried", "unavailable"])(
  "handles an in-app page script failure at the destination when retry storage is %s",
  (storage) =>
    Effect.gen(function* () {
      const destination = "/agenda/gratis";
      const destinationKey = `ba-preload-reload:${destination}`;
      const reloadedPaths: string[] = [];
      vi.spyOn(window.location, "reload").mockImplementation(() => {
        reloadedPaths.push(window.location.pathname);
      });
      if (storage === "already tried")
        sessionStorage.setItem(destinationKey, "1");
      if (storage === "unavailable") {
        vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
          throw new DOMException("Storage unavailable", "SecurityError");
        });
      }
      vi.doMock(agendaChunk, () => {
        throw new Error("Agenda chunk was not found");
      });
      const { App } = yield* Effect.promise(() => import("./App.ts"));
      const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
      const router = yield* Router.Router;

      // A browser history update precedes the route notification.
      history.pushState(null, "", `${destination}?ref=test`);
      yield* router.navigate(destination);
      yield* TestHost.settle;

      expect(reloadedPaths).toEqual(
        storage === "available" ? [destination] : []
      );
      if (storage !== "unavailable") {
        expect(sessionStorage.getItem(destinationKey)).toBe("1");
        expect(sessionStorage.getItem(retryKey)).toBeNull();
      }
      if (storage !== "available") {
        yield* play
          .expect(Locator.text("No pudimos cargar esta página"))
          .toExist();
        yield* play
          .expect(HtmlLocator.role("link", { name: "Recargar" }))
          .toHaveAttributes({ href: destination, target: "_top" });
      }
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Router.memory({ routes: AppRoute, url: path }),
          TestHost.layer(),
          CatalogFeed.layerSample,
          AuthFeed.layerSample,
          ChatBackend.layerSample,
          GuestChatStore.layerSample,
          PwaController.layerSample
        )
      )
    )
);

test("does not reload a different page when a stale chunk request fails", async () => {
  const reload = vi
    .spyOn(window.location, "reload")
    .mockImplementation(() => {});
  vi.doMock(agendaChunk, () => {
    history.replaceState(null, "", path);
    throw new Error("Agenda chunk was not found");
  });
  history.pushState(null, "", "/agenda/gratis");
  const { preloadInitialPage } = await import("./App.ts");

  await expect(
    preloadInitialPage(AppRoute.AgendaSlug({ params: { slug: "gratis" } }))
  ).rejects.toThrow();
  expect(reload).not.toHaveBeenCalled();
  expect(sessionStorage.getItem(retryKey)).toBeNull();
});

test("can import every lazy page registered by the app", async () => {
  const { preloadLazyRoutesForTest } = await import("./App.ts");
  await expect(preloadLazyRoutesForTest()).resolves.toBeDefined();
});
