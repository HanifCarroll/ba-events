/* oxlint-disable effecttsgo/unstable-api-usage -- allowlisted @effect/ui client hydration entrypoint (see docs/effect-4.md) */
import { Router } from "@effect/ui";
import { BrowserRouter, HtmlHydrate } from "@effect/ui/html";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";

import { App } from "./App.ts";
import { AppRoute } from "./routes.ts";
import { CatalogFeed } from "./services/CatalogFeed.ts";
import { PwaController } from "./services/PwaInstall.ts";

const Main = Layer.effectDiscard(
  Effect.gen(function* () {
    const appElement = document.getElementById("app");
    const stateElement = document.getElementById("state");
    if (!appElement || !stateElement?.textContent) return;
    const root = yield* HtmlHydrate.hydrateEffect(
      App,
      Router.props(AppRoute),
      appElement,
      JSON.parse(stateElement.textContent)
    );
    yield* root.adopted;
  })
).pipe(
  Layer.provide([
    BrowserRouter.layer({ routes: AppRoute }),
    CatalogFeed.layerHttp.pipe(Layer.provide(FetchHttpClient.layer)),
    PwaController.layerBrowser,
  ])
);

Effect.runFork(Layer.launch(Main));
