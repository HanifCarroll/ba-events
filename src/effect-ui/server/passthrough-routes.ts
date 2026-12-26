/* oxlint-disable effecttsgo/unstable-api-usage -- allowlisted effect/http router boundary (see docs/effect-4.md) */
import { Effect } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { proxyPosthogRequest } from "#shared/lib/posthog-proxy.server.ts";

import {
  buildLlmsTxt,
  buildMcpDiscoveryDocument,
  buildOpenApiJson,
} from "./agent-discovery.ts";
import { BaEventosBackend } from "./backend-types.ts";

export const PassthroughRoutes = HttpRouter.addAll(
  Effect.gen(function* () {
    const backend = yield* BaEventosBackend;
    return [
      HttpRouter.route("*", "/api/auth/*", (request) =>
        Effect.gen(function* () {
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const response = yield* backend.passthroughAuth(webRequest);
          return HttpServerResponse.fromWeb(response);
        })
      ),
      HttpRouter.route("POST", "/api/chat", (request) =>
        Effect.gen(function* () {
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const response = yield* backend.passthroughChat(webRequest, "start");
          return HttpServerResponse.fromWeb(response);
        })
      ),
      HttpRouter.route("POST", "/api/chat/bootstrap", (request) =>
        Effect.gen(function* () {
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const response = yield* backend.passthroughChat(
            webRequest,
            "bootstrap"
          );
          return HttpServerResponse.fromWeb(response);
        })
      ),
      HttpRouter.route("POST", "/api/chat/execute", (request) =>
        Effect.gen(function* () {
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const response = yield* backend.passthroughChat(
            webRequest,
            "execute"
          );
          return HttpServerResponse.fromWeb(response);
        })
      ),
      HttpRouter.route("GET", "/api/chat/:turnId/stream", (request) =>
        Effect.gen(function* () {
          const params = yield* HttpRouter.params;
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const response = yield* backend.passthroughChat(
            webRequest,
            "stream",
            params.turnId
          );
          return HttpServerResponse.fromWeb(response);
        })
      ),
      HttpRouter.route("POST", "/api/chat/:turnId/stop", (request) =>
        Effect.gen(function* () {
          const params = yield* HttpRouter.params;
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const response = yield* backend.passthroughChat(
            webRequest,
            "stop",
            params.turnId
          );
          return HttpServerResponse.fromWeb(response);
        })
      ),
      HttpRouter.route("GET", "/api/event-artwork/:id/:variant", (request) =>
        Effect.gen(function* () {
          const params = yield* HttpRouter.params;
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const response = yield* backend.passthroughArtwork(
            webRequest,
            params.id ?? "",
            params.variant ?? ""
          );
          return HttpServerResponse.fromWeb(response);
        })
      ),
      HttpRouter.route("POST", "/api/newsletter/webhook", (request) =>
        Effect.gen(function* () {
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const response =
            yield* backend.passthroughNewsletterWebhook(webRequest);
          return HttpServerResponse.fromWeb(response);
        })
      ),
      HttpRouter.route("POST", "/api/newsletter/publish", (request) =>
        Effect.gen(function* () {
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const response =
            yield* backend.passthroughNewsletterPublish(webRequest);
          return HttpServerResponse.fromWeb(response);
        })
      ),
      HttpRouter.route("GET", "/sitemap.xml", () =>
        Effect.gen(function* () {
          const xml = yield* backend.getSitemapXml;
          return HttpServerResponse.text(xml, {
            status: 200,
            contentType: "application/xml; charset=utf-8",
            headers: { "cache-control": "public, max-age=0, s-maxage=3600" },
          });
        })
      ),
      HttpRouter.route("GET", "/openapi.json", () =>
        Effect.succeed(
          HttpServerResponse.text(buildOpenApiJson(), {
            status: 200,
            contentType: "application/json; charset=utf-8",
            headers: { "cache-control": "public, max-age=300" },
          })
        )
      ),
      HttpRouter.route("GET", "/.well-known/mcp.json", (request) =>
        Effect.gen(function* () {
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const origin = new URL(webRequest.url).origin;
          return HttpServerResponse.text(
            JSON.stringify(buildMcpDiscoveryDocument(origin), null, 2),
            {
              status: 200,
              contentType: "application/json; charset=utf-8",
              headers: { "cache-control": "public, max-age=300" },
            }
          );
        })
      ),
      HttpRouter.route("GET", "/llms.txt", (request) =>
        Effect.gen(function* () {
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const origin = new URL(webRequest.url).origin;
          return HttpServerResponse.text(buildLlmsTxt(origin), {
            status: 200,
            contentType: "text/plain; charset=utf-8",
            headers: { "cache-control": "public, max-age=300" },
          });
        })
      ),
      HttpRouter.route("*", "/_m", (request) =>
        Effect.gen(function* () {
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const response = yield* Effect.promise(() =>
            proxyPosthogRequest(webRequest)
          );
          return HttpServerResponse.fromWeb(response);
        })
      ),
      HttpRouter.route("*", "/_m/*", (request) =>
        Effect.gen(function* () {
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const response = yield* Effect.promise(() =>
            proxyPosthogRequest(webRequest)
          );
          return HttpServerResponse.fromWeb(response);
        })
      ),
      HttpRouter.route("GET", "/20:rest", () =>
        Effect.succeed(
          HttpServerResponse.text("Gone", {
            status: 410,
            headers: { "cache-control": "public, max-age=86400" },
          })
        )
      ),
    ];
  })
);
