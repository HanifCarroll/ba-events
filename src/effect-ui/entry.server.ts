import { layerHttp } from "@effect/ui/html/HtmlServerHttp";
import { Layer } from "effect";
import { document } from "virtual:@effect/ui/document";

import { App } from "./App.ts";
import { AppRoute } from "./routes.ts";
import {
  BaEventosBackendLive,
  BaEventosSecurityMiddleware,
  BaEventosServerRoutes,
} from "./server/BaEventosServerLive.ts";
import { CatalogFeed } from "./services/CatalogFeed.ts";

const PagesLayer = layerHttp(App, {
  routes: AppRoute,
  budget: "300 millis",
  document,
}).pipe(Layer.provide(CatalogFeed.layerSample));

export default Layer.mergeAll(
  BaEventosServerRoutes,
  PagesLayer,
  BaEventosSecurityMiddleware
).pipe(Layer.provide(BaEventosBackendLive));

export const prerender = [
  AppRoute.Home.href(),
  AppRoute.Privacy.href(),
  AppRoute.NotFound.href({ params: { "*": "404" } }),
];
