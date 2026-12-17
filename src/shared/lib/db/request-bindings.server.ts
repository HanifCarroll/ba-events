/**
 * Request-scoped Cloudflare D1 & Vectorize bindings backed by AsyncLocalStorage.
 *
 * Replaces module-level mutable singletons (`let backend` / `let database`) so
 * concurrent requests inside the same Worker isolate never overwrite each
 * other's bindings. Effect-native callers should prefer the `Db` and `Vectorize`
 * Context services, which read from the same request scope.
 */
import { AsyncLocalStorage } from "node:async_hooks";

import type { D1Database, VectorizeIndex } from "@cloudflare/workers-types";
import { Effect } from "effect";

import { Db } from "../effect/db.ts";
import { Vectorize } from "../effect/storage.ts";
import { boundD1Database } from "./d1.server.ts";

export type RequestSearchBackend = {
  readonly db: D1Database;
  readonly vectorize: VectorizeIndex | null;
};

export type RequestBindings = {
  readonly db: D1Database | null;
  readonly vectorize: VectorizeIndex | null;
};

const bindingsStorage = new AsyncLocalStorage<RequestBindings>();
let ambientTestBindings: RequestBindings | null = null;

function activeBindings(): RequestBindings | null {
  return bindingsStorage.getStore() ?? ambientTestBindings;
}

export function extractRequestBindings(env: unknown): RequestBindings {
  const db = boundD1Database(env);
  const rawVectorize = (
    env as { readonly VECTORIZE?: Partial<VectorizeIndex> } | null | undefined
  )?.VECTORIZE;
  const vectorize =
    typeof rawVectorize?.query === "function"
      ? (rawVectorize as VectorizeIndex)
      : null;
  return { db, vectorize };
}

/** Run a synchronous or async callback with request-scoped D1/Vectorize bindings. */
export function withRequestBindings<A>(env: unknown, fn: () => A): A {
  return bindingsStorage.run(extractRequestBindings(env), fn);
}

/**
 * Run an Effect with request-scoped AsyncLocalStorage bindings so both Effect
 * services and lower-level repository helpers see the exact request's env
 * across every async yield and fiber continuation.
 */
export function withRequestBindingsEffect<A, E, R>(
  env: unknown,
  effect: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> {
  const bindings = extractRequestBindings(env);
  return Effect.gen(function* () {
    const services = yield* Effect.context<R>();
    const runExit = Effect.runPromiseExitWith(services);
    const exit = yield* Effect.promise(() =>
      bindingsStorage.run(bindings, () => runExit(effect))
    );
    return yield* exit;
  });
}

/**
 * Bind D1/Vectorize for Vitest/eval/CLI fixtures where setup runs in a separate
 * hook (`beforeAll`/`beforeEach` or `await using`). Forbidden in production
 * `src/` modules by `baeventos/no-global-db-bindings`.
 */
export function bindTestRequestBindings(env: unknown): void {
  const next = extractRequestBindings(env);
  ambientTestBindings = next.db ? next : null;
}

/** Read the current request's D1 database binding, or null when unbound. */
export function currentRequestD1(): D1Database | null {
  return activeBindings()?.db ?? null;
}

/** Read the current request's D1 database binding, failing fast when unbound. */
export function requireRequestD1(): D1Database {
  const db = currentRequestD1();
  if (!db) throw new Error("Missing DB binding");
  return db;
}

/** Read the current request's search backend (D1 + optional Vectorize). */
export function currentSearchBackend(): RequestSearchBackend {
  const store = activeBindings();
  if (!store?.db) throw new Error("Missing DB binding");
  return { db: store.db, vectorize: store.vectorize };
}

/**
 * Effect-native D1 accessor: reads the Effect `Db` Context service first,
 * falling back to the request's AsyncLocalStorage binding.
 */
export const requestD1Effect: Effect.Effect<D1Database | null> = Effect.gen(
  function* () {
    const dbService = yield* Effect.serviceOption(Db);
    if (dbService._tag === "Some") return dbService.value.d1;
    return currentRequestD1();
  }
);

/**
 * Effect-native search backend accessor: reads `Db` + `Vectorize` Context
 * services first, falling back to the request's AsyncLocalStorage bindings.
 */
export const requestSearchBackendEffect: Effect.Effect<RequestSearchBackend | null> =
  Effect.gen(function* () {
    const dbService = yield* Effect.serviceOption(Db);
    const vectorizeService = yield* Effect.serviceOption(Vectorize);
    if (dbService._tag === "Some") {
      return {
        db: dbService.value.d1,
        vectorize:
          vectorizeService._tag === "Some"
            ? vectorizeService.value.index
            : (activeBindings()?.vectorize ?? null),
      };
    }
    const store = activeBindings();
    return store?.db ? { db: store.db, vectorize: store.vectorize } : null;
  });
