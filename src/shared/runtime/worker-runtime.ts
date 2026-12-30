import type { R2Bucket, VectorizeIndex } from "@cloudflare/workers-types";
import { Effect, Layer } from "effect";

import type { ChatDeliveryNamespace } from "#shared/contracts/chat-delivery.ts";
import { boundD1Database } from "#shared/lib/db/d1.server.ts";
import { AppConfig } from "#shared/lib/effect/config.ts";
import { Db, DbError } from "#shared/lib/effect/db.ts";
import { httpLayer, type HttpClient } from "#shared/lib/effect/http.ts";
import {
  ArtworkR2,
  IntakeEvidenceR2,
  Vectorize,
} from "#shared/lib/effect/storage.ts";

import {
  BackgroundProviders,
  type BackgroundProvidersEnv,
} from "./background.ts";
import { ChatDeliveryClient } from "./chat-delivery.ts";
import { ConciergeModel } from "./concierge.ts";
import { Telemetry } from "./telemetry.ts";

export interface WorkerEnvLike extends BackgroundProvidersEnv {
  readonly DB?: unknown;
  readonly VECTORIZE?: unknown;
  readonly ARTWORK?: unknown;
  readonly INTAKE_EVIDENCE?: unknown;
  readonly CHAT_DELIVERY?: ChatDeliveryNamespace;
  readonly AI_API_KEY?: string;
  readonly DEEPSEEK_API_KEY?: string;
  readonly ANTHROPIC_API_KEY?: string;
}

export type WorkerServices =
  | AppConfig
  | HttpClient.HttpClient
  | Telemetry
  | ConciergeModel
  | BackgroundProviders
  | Vectorize
  | ArtworkR2
  | IntakeEvidenceR2
  | ChatDeliveryClient;

export type MinimalWorkerServices =
  | AppConfig
  | HttpClient.HttpClient
  | Telemetry;

/**
 * Builds the lightweight base Layer (config, HTTP client, telemetry) without
 * AI, concierge, or external provider clients.
 */
export function makeMinimalRequestLayer(
  env: WorkerEnvLike = {}
): Layer.Layer<MinimalWorkerServices> {
  return Layer.mergeAll(
    AppConfig.layer(env as Readonly<Record<string, unknown>>),
    httpLayer,
    Telemetry.layer
  );
}

/**
 * Builds a fresh request-scoped Layer for stateless Workers. Never cache this
 * across requests in a module-level ManagedRuntime.
 */
export function makeRequestLayer(
  env: WorkerEnvLike = {}
): Layer.Layer<WorkerServices> {
  const vectorize = (env.VECTORIZE as VectorizeIndex | undefined) ?? null;
  const artwork = (env.ARTWORK as R2Bucket | undefined) ?? null;
  const evidence = (env.INTAKE_EVIDENCE as R2Bucket | undefined) ?? null;

  const base = Layer.mergeAll(
    AppConfig.layer(env as Readonly<Record<string, unknown>>),
    httpLayer,
    Telemetry.layer,
    ConciergeModel.layer(env),
    Vectorize.layer(vectorize),
    ArtworkR2.layer(artwork),
    IntakeEvidenceR2.layer(evidence),
    ChatDeliveryClient.layer(env.CHAT_DELIVERY)
  );
  return Layer.provideMerge(BackgroundProviders.layer(env), base);
}

/**
 * Builds a request-scoped Layer including Db when env.DB is bound.
 */
export function makeDbRequestLayer(
  env: WorkerEnvLike
): Layer.Layer<WorkerServices | Db, DbError> {
  const db = boundD1Database(env);
  if (!db) {
    return Layer.unwrap(
      Effect.fail(
        new DbError({
          operation: "makeDbRequestLayer",
          message: "Missing DB binding",
        })
      )
    );
  }
  return Layer.merge(makeRequestLayer(env), Db.layer(db));
}

export function runWorkerEffect<A, E>(
  env: WorkerEnvLike,
  effect: Effect.Effect<A, E, WorkerServices>,
  signal?: AbortSignal
): Promise<A> {
  return Effect.runPromise(
    effect.pipe(Effect.provide(makeRequestLayer(env))),
    signal ? { signal } : undefined
  );
}

export function platformEnvFromEvent(event: {
  readonly platform?: unknown;
}): WorkerEnvLike {
  const platform = event.platform as { readonly env?: unknown } | undefined;
  return (platform?.env as WorkerEnvLike | undefined) ?? {};
}

export function runRequestEventEffect<A, E>(
  event: { readonly platform?: unknown },
  effect: Effect.Effect<A, E, WorkerServices>,
  signal?: AbortSignal
): Promise<A> {
  return Effect.runPromise(
    effect.pipe(Effect.provide(makeRequestLayer(platformEnvFromEvent(event)))),
    signal ? { signal } : undefined
  );
}
