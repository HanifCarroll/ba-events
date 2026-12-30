import { Context, Effect, Layer, ManagedRuntime } from "effect";

import { AppConfig } from "#shared/lib/effect/config.ts";
import { httpLayer, type HttpClient } from "#shared/lib/effect/http.ts";

import { Telemetry } from "./telemetry.ts";

export interface DoStorageLike {
  get<T>(key: string): Promise<T | undefined>;
  put:
    | ((entries: Record<string, unknown>) => Promise<void>)
    | ((key: string, value: unknown) => Promise<void>)
    | ((
        ...args: [Record<string, unknown>] | [string, unknown]
      ) => Promise<void>);
  delete:
    | ((key: string) => Promise<boolean | void>)
    | ((keys: string[]) => Promise<unknown>);
  deleteAll?(): Promise<void>;
  setAlarm(at: number): Promise<void>;
  list<T>(options?: { prefix?: string; limit?: number }): Promise<
    | Map<string, T>
    | {
        entries(): Iterator<[string, T]>;
        size: number;
      }
  >;
}

export interface DoStateLike {
  readonly storage: DoStorageLike;
  waitUntil?(promise: Promise<unknown>): void;
  blockConcurrencyWhile?<T>(callback: () => Promise<T>): Promise<T>;
  abort?(reason?: string): void;
}

export interface DoContextValue {
  readonly state: DoStateLike;
  readonly env: unknown;
  readonly storage: DoStorageLike;
}

export class DoContext extends Context.Service<DoContext, DoContextValue>()(
  "@baeventos/DoContext"
) {
  static layer = (state: DoStateLike, env: unknown): Layer.Layer<DoContext> =>
    Layer.succeed(
      DoContext,
      DoContext.of({ state, env, storage: state.storage })
    );
}

/**
 * Lazy per-instance Durable Object ManagedRuntime initialized inside
 * `state.blockConcurrencyWhile(...)` so the DO owns exactly one runtime
 * bound to its instance lifetime and storage.
 */
export function createDoManagedRuntime<R, E>(
  state: DoStateLike,
  env: unknown,
  buildLayer: (
    state: DoStateLike,
    env: unknown
  ) => Layer.Layer<R | DoContext, E>
) {
  let runtime: ManagedRuntime.ManagedRuntime<R | DoContext, E> | null = null;
  let pending: Promise<ManagedRuntime.ManagedRuntime<R | DoContext, E>> | null =
    null;

  const init = async () => {
    if (runtime) return runtime;
    const built = ManagedRuntime.make(buildLayer(state, env));
    await built.runPromise(Effect.void);
    runtime = built;
    return built;
  };

  const ensure = (): Promise<
    ManagedRuntime.ManagedRuntime<R | DoContext, E>
  > => {
    if (runtime) return Promise.resolve(runtime);
    if (!pending) {
      pending = (
        state.blockConcurrencyWhile ? state.blockConcurrencyWhile(init) : init()
      ).finally(() => {
        pending = null;
      });
    }
    return pending;
  };

  return {
    ensure,
    async runPromise<A, E2>(
      effect: Effect.Effect<A, E2, R | DoContext>,
      signal?: AbortSignal
    ): Promise<A> {
      const rt = await ensure();
      return rt.runPromise(effect, signal ? { signal } : undefined);
    },
    async dispose(): Promise<void> {
      const current = runtime;
      runtime = null;
      if (current) await current.dispose();
    },
  };
}

export type DoCoreServices = DoContext | HttpClient.HttpClient | Telemetry;

export type MinimalWorkerServices =
  | AppConfig
  | HttpClient.HttpClient
  | Telemetry;

/**
 * Builds the lightweight base Layer (config, HTTP client, telemetry) without
 * AI, concierge, or external provider clients.
 */
export function makeMinimalRequestLayer(
  env: Readonly<Record<string, unknown>> = {}
): Layer.Layer<MinimalWorkerServices> {
  return Layer.mergeAll(AppConfig.layer(env), httpLayer, Telemetry.layer);
}

export function createDoCoreLayer(
  state: DoStateLike,
  env: unknown
): Layer.Layer<DoCoreServices> {
  return Layer.mergeAll(
    DoContext.layer(state, env),
    httpLayer,
    Telemetry.layer
  );
}
