/**
 * Request-scoped Worker environment and D1/Vectorize binding context.
 *
 * Uses `AsyncLocalStorage` (never module-level mutable state) so concurrent
 * requests in the same Worker isolate never interfere with one another.
 */
import { AsyncLocalStorage } from "node:async_hooks";

import type { D1Database } from "@cloudflare/workers-types";
import { Effect, Option } from "effect";

import { boundD1Database } from "#shared/lib/db/d1.server.ts";
import {
  currentRequestD1,
  withRequestBindings,
} from "#shared/lib/db/request-bindings.server.ts";

import {
  BaEventosWorkerEnv,
  type WorkerBindingsEnv as BaseWorkerBindingsEnv,
} from "../worker-env.ts";
import type { ServerWorkerBindingsEnv } from "./backend-types.ts";

export const workerEnvStorage = new AsyncLocalStorage<BaseWorkerBindingsEnv>();

export function toPureJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function getTestEnv(): ServerWorkerBindingsEnv | undefined {
  return (
    globalThis as { readonly __baEventosTestEnv?: ServerWorkerBindingsEnv }
  ).__baEventosTestEnv;
}

export function currentStoredWorkerEnv(): ServerWorkerBindingsEnv | undefined {
  return (workerEnvStorage.getStore() ?? getTestEnv()) as
    | ServerWorkerBindingsEnv
    | undefined;
}

export function resolveD1(
  env: ServerWorkerBindingsEnv | undefined
): D1Database | null {
  return boundD1Database(env) ?? currentRequestD1();
}

async function readFallbackWorkerEnv(): Promise<
  BaseWorkerBindingsEnv | undefined
> {
  const stored = workerEnvStorage.getStore();
  if (stored) return stored;
  const cfWorkers = (await import("cloudflare:workers").catch(() => null)) as {
    readonly env?: BaseWorkerBindingsEnv;
  } | null;
  return (cfWorkers?.env ?? getTestEnv()) as BaseWorkerBindingsEnv | undefined;
}

export const resolveWorkerEnvEffect: Effect.Effect<
  ServerWorkerBindingsEnv | undefined
> = Effect.serviceOption(BaEventosWorkerEnv).pipe(
  Effect.flatMap((provided) =>
    Option.isSome(provided)
      ? Effect.succeed(provided.value)
      : Effect.promise(() => readFallbackWorkerEnv())
  ),
  Effect.map((env) => env as ServerWorkerBindingsEnv | undefined)
);

export async function getWorkerEnv(): Promise<
  ServerWorkerBindingsEnv | undefined
> {
  return (await readFallbackWorkerEnv()) as ServerWorkerBindingsEnv | undefined;
}

export const withWorkerEnv = <A, E>(
  run: (env: ServerWorkerBindingsEnv | undefined) => Promise<A>,
  onError: (cause: unknown) => E
): Effect.Effect<A, E> =>
  resolveWorkerEnvEffect.pipe(
    Effect.flatMap((env) =>
      Effect.tryPromise({
        try: () =>
          env
            ? workerEnvStorage.run(env as BaseWorkerBindingsEnv, () =>
                withRequestBindings(env, () => run(env))
              )
            : run(undefined),
        catch: onError,
      })
    )
  );

export const withResolvedBindings = <A, E, R>(
  build: (env: ServerWorkerBindingsEnv | undefined) => Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> =>
  resolveWorkerEnvEffect.pipe(
    Effect.flatMap((env) =>
      env
        ? Effect.gen(function* () {
            const services = yield* Effect.context<R>();
            const runExit = Effect.runPromiseExitWith(services);
            const exit = yield* Effect.promise((signal) =>
              workerEnvStorage.run(env as BaseWorkerBindingsEnv, () =>
                withRequestBindings(env, () => runExit(build(env), { signal }))
              )
            );
            return yield* exit;
          })
        : build(undefined)
    )
  );

export async function loadWorkerBetterAuth(
  request: Request,
  explicitEnv?: ServerWorkerBindingsEnv
) {
  const env = explicitEnv ?? (await getWorkerEnv());
  if (!env?.DB || !env.AUTH_SECRET) return null;
  const { createBetterAuth } =
    await import("#features/auth/api/better-auth.server.ts");
  return createBetterAuth(new URL(request.url).origin, {
    DB: env.DB,
    AUTH_SECRET: env.AUTH_SECRET,
    ...(env.GOOGLE_CLIENT_ID !== undefined
      ? { GOOGLE_CLIENT_ID: env.GOOGLE_CLIENT_ID }
      : {}),
    ...(env.GOOGLE_CLIENT_SECRET !== undefined
      ? { GOOGLE_CLIENT_SECRET: env.GOOGLE_CLIENT_SECRET }
      : {}),
    ...(env.EMAIL !== undefined ? { EMAIL: env.EMAIL } : {}),
  });
}

export function isNotFoundThrown(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "status" in err &&
    (err as { status?: unknown }).status === 404
  );
}
