import { Router } from "@effect/ui";
import { HtmlServer } from "@effect/ui/html";
import { Effect, Exit, Layer, Option } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { document } from "virtual:@effect/ui/document";

import { discoveryLocale } from "#features/discovery/lib/discovery-locale.ts";
import { HOME_FEED_HEADERS } from "#features/events/lib/home-feed.ts";
import { parseLocaleCookie } from "#shared/copy/index.ts";
import { renderCloudflareBeaconTag } from "#shared/lib/cf-web-analytics.ts";

import { App } from "./App.ts";
import { t, type AppLocale } from "./i18n.ts";
import { AppRoute, wrongDateBookstoreNightPath } from "./routes.ts";
import {
  BaEventosBackend,
  BaEventosBackendLive,
  BaEventosSecurityMiddleware,
  BaEventosServerRoutes,
  makeRequestAuthFeedLayer,
  makeRequestCatalogFeedLayer,
  makeRequestChatBackendLayer,
  type SessionActor,
} from "./server/BaEventosServerLive.ts";
import {
  describeFailureCause,
  UNAVAILABLE_HEADERS,
} from "./server/event-response.ts";
import { AuthFeed } from "./services/AuthClient.ts";
import { CatalogFeed } from "./services/CatalogFeed.ts";
import { ChatBackend } from "./services/ChatRuntime.ts";
import { GuestChatStore } from "./services/GuestChatStore.ts";
import { PwaController } from "./services/PwaInstall.ts";

const cookieLocale = (request: Request): AppLocale | null =>
  parseLocaleCookie(request.headers.get("cookie"));

const acceptLanguageLocale = (request: Request): AppLocale => {
  const accept = (request.headers.get("accept-language") ?? "").toLowerCase();
  if (
    accept.startsWith("en") ||
    /\ben(?:-[a-z]+)?\b/.test(accept.split(",")[0] ?? "")
  ) {
    return "en";
  }
  return "es";
};

const resolveRequestLocale = (
  request: Request,
  pathname: string,
  session: SessionActor | null
): AppLocale => {
  const pinned = discoveryLocale(pathname);
  if (pinned) return pinned;
  return (
    session?.locale ?? cookieLocale(request) ?? acceptLanguageLocale(request)
  );
};

const responseHeadersForRoute = (
  route: AppRoute,
  signedIn: boolean
): Record<string, string> => {
  if (route._tag === "Home") {
    return signedIn
      ? { "cache-control": "private, no-store" }
      : HOME_FEED_HEADERS;
  }
  if (
    route._tag === "AgendaSlug" ||
    route._tag === "AgendaBarrios" ||
    route._tag === "AgendaBarrio" ||
    route._tag === "VenueIndexEs" ||
    route._tag === "VenueDetail" ||
    route._tag === "AboutEs" ||
    route._tag.startsWith("Guide") ||
    route._tag.startsWith("En")
  ) {
    return signedIn
      ? { "cache-control": "private, no-store" }
      : HOME_FEED_HEADERS;
  }
  return {};
};

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function unavailablePage(locale: AppLocale, currentUrl: string) {
  const homeHref = locale === "en" ? "/?lang=en" : "/";
  // Use a standalone document when SSR cannot produce the app shell.
  return HttpServerResponse.text(
    `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${t(locale, "page_unavailable")} | BA Eventos</title></head><body><main><h1>${t(locale, "page_unavailable")}</h1><p><a href="${escapeHtmlAttr(currentUrl)}">${t(locale, "app_reload")}</a> · <a href="${homeHref}">${t(locale, "nav_home")}</a></p></main></body></html>`,
    { status: 503, contentType: "text/html", headers: UNAVAILABLE_HEADERS }
  );
}

export const PagesLayer = HttpRouter.use(
  Effect.fn(function* (router) {
    const backend = yield* BaEventosBackend;

    yield* router.add(
      "GET",
      "*",
      Effect.fn("PagesLayer.renderRequest")(function* (request) {
        const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
          Effect.orDie
        );
        const url = new URL(webRequest.url);
        const isStaticPrerender = yield* HtmlServer.Static;

        if (url.pathname === "/en/today") {
          return HttpServerResponse.redirect(
            `/en/things-to-do-today${url.search}`,
            { status: 301 }
          );
        }
        if (url.pathname === "/register") {
          return HttpServerResponse.redirect(`/login${url.search}`, {
            status: 301,
          });
        }

        const resolved = AppRoute.resolve(`${url.pathname}${url.search}`);
        if (Option.isNone(resolved)) {
          return HttpServerResponse.text("Not found", { status: 404 });
        }

        const { invalid, notFound, redirected, route } = resolved.value;
        if (redirected || invalid.length > 0) {
          const wrongDateRedirect =
            AppRoute.guards.EventDetail(route) &&
            decodeURIComponent(url.pathname.replace(/\/+$/, "")) ===
              wrongDateBookstoreNightPath;
          return HttpServerResponse.redirect(AppRoute.print(route), {
            status: wrongDateRedirect || invalid.length > 0 ? 302 : 301,
            ...(wrongDateRedirect
              ? { headers: { "cache-control": "no-store" } }
              : {}),
          });
        }

        const isPublicFeedRoute =
          route._tag === "Privacy" ||
          route._tag === "Mcp" ||
          route._tag === "NotFound";

        const session =
          isStaticPrerender || isPublicFeedRoute
            ? null
            : yield* backend.currentSession(webRequest);

        if (
          !isStaticPrerender &&
          !session &&
          (route._tag === "Profile" || route._tag === "Saved")
        ) {
          return HttpServerResponse.redirect(
            `/login?redirect=${encodeURIComponent(url.pathname + url.search)}`,
            { status: 302 }
          );
        }

        const locale = resolveRequestLocale(webRequest, url.pathname, session);

        let queryNotFound = false;
        let queryUnavailable = false;
        const eventRead = { status: Option.none<200 | 404 | 503>() };
        const feedLayer = isStaticPrerender
          ? CatalogFeed.layerSample
          : makeRequestCatalogFeedLayer(backend, {
              request: webRequest,
              locale,
              session,
              onNotFound: () => {
                queryNotFound = true;
              },
              onUnavailable: () => {
                queryUnavailable = true;
              },
              onEventRead: (status) => {
                eventRead.status = Option.some(status);
              },
            });

        const renderExit = yield* HtmlServer.renderToHtml(
          App,
          Router.props(AppRoute),
          {
            budget: isStaticPrerender ? "300 millis" : "3000 millis",
          }
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              Router.static({
                routes: AppRoute,
                url: `${url.pathname}${url.search}`,
              }),
              feedLayer,
              isStaticPrerender
                ? AuthFeed.layerSample
                : makeRequestAuthFeedLayer(backend, session),
              isStaticPrerender
                ? ChatBackend.layerSample
                : makeRequestChatBackendLayer(backend, session),
              GuestChatStore.layerSample,
              PwaController.layerSample
            )
          ),
          Effect.exit
        );

        if (Exit.isFailure(renderExit)) {
          yield* Effect.logError("Page render failed", {
            route: route._tag,
            cause: JSON.stringify(describeFailureCause(renderExit.cause)),
          });
          return notFound
            ? HttpServerResponse.text("Not found", { status: 404 })
            : unavailablePage(locale, `${url.pathname}${url.search}`);
        }
        const rendered = renderExit.value;
        if (rendered.failures.length > 0) {
          yield* Effect.logError("Page render failed", {
            route: route._tag,
            failures: JSON.stringify(
              rendered.failures.map(({ in: phase, cause }) => ({
                phase,
                cause: describeFailureCause(cause),
              }))
            ),
          });
          if (!notFound)
            return unavailablePage(locale, `${url.pathname}${url.search}`);
        }
        if (
          !isStaticPrerender &&
          route._tag === "EventDetail" &&
          Option.isNone(eventRead.status)
        ) {
          yield* Effect.logError(
            "Public event read did not settle before prerender finished"
          );
          return unavailablePage(locale, `${url.pathname}${url.search}`);
        }
        const status =
          notFound || queryNotFound
            ? 404
            : queryUnavailable
              ? 503
              : Option.getOrElse(eventRead.status, () => 200);
        const headers =
          status === 503
            ? UNAVAILABLE_HEADERS
            : status === 404
              ? { "cache-control": "no-store" }
              : responseHeadersForRoute(route, Boolean(session));
        const cfBeaconToken = isStaticPrerender
          ? undefined
          : yield* backend.getCfBeaconToken;
        const posthogKey = isStaticPrerender
          ? undefined
          : yield* backend.getPublicPosthogKey;
        const cfBeaconTag = renderCloudflareBeaconTag(cfBeaconToken);
        const escapedKey = posthogKey
          ? posthogKey
              .replace(/&/g, "&amp;")
              .replace(/"/g, "&quot;")
              .replace(/</g, "&lt;")
              .replace(/>/g, "&gt;")
          : "";
        const posthogMeta = escapedKey
          ? `<meta name="ba-posthog-key" content="${escapedKey}">`
          : "";
        const statusMeta = `<meta name="ba-page-status" content="${status}">`;
        const extraHead = `${statusMeta}${posthogMeta}${cfBeaconTag}`;
        const renderedWithAnalytics = extraHead
          ? { ...rendered, head: `${rendered.head}${extraHead}` }
          : rendered;

        return HttpServerResponse.text(document(renderedWithAnalytics), {
          status,
          contentType: "text/html",
          headers,
        });
      })
    );
  })
);

export default Layer.mergeAll(
  BaEventosServerRoutes,
  PagesLayer,
  BaEventosSecurityMiddleware
).pipe(Layer.provide(BaEventosBackendLive));

export const prerender = [
  AppRoute.Privacy.href(),
  AppRoute.Mcp.href(),
  AppRoute.NotFound.href({ params: { "*": "404" } }),
];
