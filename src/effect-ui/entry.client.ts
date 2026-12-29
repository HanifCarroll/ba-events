import { Router } from "@effect/ui";
import { BrowserRouter, HtmlHydrate } from "@effect/ui/html";
import { Effect, Layer, Option } from "effect";
import { FetchHttpClient } from "effect/http";
import { RpcClient, RpcSerialization } from "effect/rpc";

import {
  initPostHogAnalytics,
  syncPageAnalytics,
} from "#shared/lib/analytics.ts";

import { App, preloadInitialPage } from "./App.ts";
import { AppRoute } from "./routes.ts";
import { AuthFeed } from "./services/AuthClient.ts";
import { CatalogFeed } from "./services/CatalogFeed.ts";
import { ChatBackend } from "./services/ChatRuntime.ts";
import { GuestChatStore } from "./services/GuestChatStore.ts";
import { PwaController } from "./services/PwaInstall.ts";

const fontPreload = document.querySelector<HTMLLinkElement>(
  "link[data-ba-fonts]"
);
if (fontPreload && fontPreload.rel !== "stylesheet") {
  fontPreload.removeAttribute("as");
  fontPreload.rel = "stylesheet";
}

const hydrationLayer = (container: Element, state: string) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const root = yield* HtmlHydrate.hydrateEffect(
        App,
        Router.props(AppRoute),
        container,
        JSON.parse(state) as Parameters<typeof HtmlHydrate.hydrateEffect>[3]
      );
      yield* root.adopted;
    })
  ).pipe(
    Layer.provide([
      BrowserRouter.layer({ routes: AppRoute }),
      CatalogFeed.layerHttp.pipe(Layer.provide(FetchHttpClient.layer)),
      AuthFeed.layerHttp.pipe(
        Layer.provide([
          FetchHttpClient.layer,
          RpcClient.layerProtocolHttp({ url: "/api/rpc" }).pipe(
            Layer.provide([FetchHttpClient.layer, RpcSerialization.layerJson])
          ),
        ])
      ),
      ChatBackend.layerHttp.pipe(
        Layer.provide([
          FetchHttpClient.layer,
          RpcClient.layerProtocolHttp({ url: "/api/rpc" }).pipe(
            Layer.provide([FetchHttpClient.layer, RpcSerialization.layerJson])
          ),
        ])
      ),
      GuestChatStore.layerBrowser,
      PwaController.layerBrowser,
    ])
  );

const posthogKey =
  document
    .querySelector("meta[name='ba-posthog-key']")
    ?.getAttribute("content")
    ?.trim() ?? "";
const initialStatus = Number(
  document
    .querySelector("meta[name='ba-page-status']")
    ?.getAttribute("content") ?? "200"
);

void initPostHogAnalytics({
  key: posthogKey,
  dev: Boolean(
    (import.meta as { readonly env?: { readonly DEV?: boolean } }).env?.DEV
  ),
  pathname: window.location.pathname,
  status: Number.isFinite(initialStatus) ? initialStatus : 200,
}).catch(() => undefined);

const syncCurrentPath = () => {
  syncPageAnalytics(window.location.pathname, 200);
};
const originalPushState = history.pushState.bind(history);
history.pushState = (...args: Parameters<History["pushState"]>) => {
  originalPushState(...args);
  syncCurrentPath();
};
const originalReplaceState = history.replaceState.bind(history);
history.replaceState = (...args: Parameters<History["replaceState"]>) => {
  originalReplaceState(...args);
  syncCurrentPath();
};
window.addEventListener("popstate", syncCurrentPath);

const start = async () => {
  const container = document.getElementById("app");
  const state = document.getElementById("state")?.textContent;
  if (!container || !state) return;

  const { pathname, search } = window.location;
  const route = AppRoute.parse(pathname + search);
  if (Option.isNone(route)) return;
  const initialLocation = pathname + search;
  try {
    await preloadInitialPage(route.value);
  } catch {
    // The page loader owns the retry. Leave the server document intact, and reload on Back/Forward
    // because BrowserRouter never mounted to handle popstate.
    window.addEventListener("popstate", () => {
      if (
        window.location.pathname + window.location.search !==
        initialLocation
      ) {
        window.location.reload();
      }
    });
    return;
  }

  Effect.runFork(Layer.launch(hydrationLayer(container, state)));
};

void start();
