/* oxlint-disable effecttsgo/unstable-api-usage -- allowlisted effect/http-api + effect/rpc server layer (see docs/effect-4.md) */
import { Context, Effect, Layer } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import {
  withRequestBindings,
  withRequestBindingsEffect,
} from "#shared/lib/db/request-bindings.server.ts";

import {
  BaEventosWorkerEnv,
  type WorkerBindingsEnv as BaseWorkerBindingsEnv,
} from "../worker-env.ts";
import {
  BaEventosBackendLive,
  makeBaEventosBackendLive,
} from "./backend-live.ts";
import {
  BaEventosBackend,
  type BaEventosBackendService,
  type SessionActor,
} from "./backend-types.ts";
import { BaEventosApiLayer } from "./http-handlers.ts";
import { PassthroughRoutes } from "./passthrough-routes.ts";
import {
  makeRequestAuthFeedLayer,
  makeRequestCatalogFeedLayer,
  makeRequestChatBackendLayer,
} from "./request-feeds.ts";
import { BaEventosRpcLayer } from "./rpc-handlers.ts";
import {
  checkRequestSecurity,
  SECURITY_HEADERS_RECORD,
  withSecurityHeaders,
} from "./security.ts";
import { resolveWorkerEnvEffect, workerEnvStorage } from "./worker-context.ts";

export {
  BaEventosApiLayer,
  BaEventosBackend,
  BaEventosBackendLive,
  BaEventosRpcLayer,
  makeRequestAuthFeedLayer,
  makeRequestCatalogFeedLayer,
  makeRequestChatBackendLayer,
  type BaEventosBackendService,
  type SessionActor,
};

export const BaEventosServerRoutes = Layer.mergeAll(
  BaEventosApiLayer,
  BaEventosRpcLayer,
  PassthroughRoutes
);

export function createBaEventosWebHandler(
  options: {
    readonly env?: BaseWorkerBindingsEnv | undefined;
    readonly backendOverrides?: Partial<BaEventosBackendService> | undefined;
    readonly sessionOverride?:
      | ((request: Request) => SessionActor | null)
      | undefined;
    readonly withSecurity?: boolean | undefined;
  } = {}
) {
  const backendLayer = options.backendOverrides
    ? options.sessionOverride
      ? Layer.effect(
          BaEventosBackend,
          Effect.gen(function* () {
            const live = yield* BaEventosBackend;
            const resolveSession = options.sessionOverride!;
            return {
              ...live,
              currentSession: Effect.fn("BaEventosBackend.overrideSession")(
                (request: Request) => Effect.succeed(resolveSession(request))
              ),
            };
          })
        ).pipe(
          Layer.provide(BaEventosBackend.testLayer(options.backendOverrides))
        )
      : BaEventosBackend.testLayer(options.backendOverrides)
    : makeBaEventosBackendLive(options.sessionOverride);
  const routesLayer = options.withSecurity
    ? Layer.mergeAll(BaEventosServerRoutes, BaEventosSecurityMiddleware)
    : BaEventosServerRoutes;
  const raw = HttpRouter.toWebHandler(
    routesLayer.pipe(Layer.provide(backendLayer)),
    { disableLogger: true }
  );
  const requestContext =
    options.env !== undefined
      ? Context.make(BaEventosWorkerEnv, options.env)
      : undefined;
  return {
    handler: (request: Request) =>
      options.env !== undefined
        ? workerEnvStorage.run(options.env, () =>
            withRequestBindings(options.env, () =>
              raw.handler(request, requestContext)
            )
          )
        : raw.handler(request),
    dispose: raw.dispose,
  };
}

export function wrapWithBaEventosSecurity(
  inner: (request: Request) => Promise<Response>,
  options: {
    readonly canonicalHost?: string | undefined;
    readonly getEnv?: (() => Promise<unknown>) | undefined;
  } = {}
): (request: Request) => Promise<Response> {
  return async (request: Request) => {
    const env = options.getEnv ? await options.getEnv() : undefined;
    const blocked = checkRequestSecurity(request, {
      ...(env !== undefined ? { env } : {}),
      ...(options.canonicalHost !== undefined
        ? { canonicalHost: options.canonicalHost }
        : {}),
    });
    if (blocked) return blocked;
    const response = await inner(request);
    return withSecurityHeaders(response);
  };
}

export const BaEventosSecurityMiddleware = HttpRouter.middleware(
  (httpEffect) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
        Effect.orDie
      );
      const workerEnv = yield* resolveWorkerEnvEffect;
      const canonicalHost =
        workerEnv?.CANONICAL_HOST?.trim() || "baeventos.com";
      const blocked = checkRequestSecurity(webRequest, {
        ...(workerEnv !== undefined ? { env: workerEnv } : {}),
        canonicalHost,
      });
      if (blocked) {
        return HttpServerResponse.fromWeb(blocked);
      }
      const response = workerEnv
        ? yield* Effect.suspend(() =>
            workerEnvStorage.run(workerEnv as BaseWorkerBindingsEnv, () =>
              withRequestBindingsEffect(workerEnv, httpEffect)
            )
          )
        : yield* httpEffect;

      return HttpServerResponse.setHeaders(response, SECURITY_HEADERS_RECORD);
    }),
  { global: true }
);
