/* oxlint-disable effecttsgo/unstable-api-usage -- allowlisted @effect/ui client hydration entrypoint (see docs/effect-4.md) */
import { Router } from "@effect/ui";
import { BrowserRouter, HtmlHydrate } from "@effect/ui/html";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { RpcClient, RpcSerialization } from "effect/rpc";

import {
  initPostHogAnalytics,
  syncPageAnalytics,
} from "#shared/lib/analytics.ts";

import { App } from "./App.ts";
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

window.addEventListener("vite:preloadError", (event) => {
  const key = `ba-preload-reload:${window.location.pathname}`;
  try {
    if (sessionStorage.getItem(key) === "1") return;
    sessionStorage.setItem(key, "1");
  } catch {
    return;
  }
  event.preventDefault();
  window.location.reload();
});

const Main = Layer.effectDiscard(
  Effect.gen(function* () {
    const appElement = document.getElementById("app");
    const stateElement = document.getElementById("state");
    if (!appElement || !stateElement?.textContent) return;
    const root = yield* HtmlHydrate.hydrateEffect(
      App,
      Router.props(AppRoute),
      appElement,
      JSON.parse(stateElement.textContent) as Parameters<
        typeof HtmlHydrate.hydrateEffect
      >[3]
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

Effect.runFork(Layer.launch(Main));
