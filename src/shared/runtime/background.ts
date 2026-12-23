/* oxlint-disable effecttsgo/unstable-api-usage -- uses effect/http HttpClient service */
import { Context, Effect, Layer, Schema } from "effect";

import {
  retrieveBackground,
  type RetrieveBackgroundOptions,
  type RetrievedBackgroundResult,
} from "#shared/lib/background/retrieve.ts";
import type { BackgroundQueryContext } from "#shared/lib/background/types.ts";
import { fetchFromHttpClient, HttpClient } from "#shared/lib/effect/http.ts";

export class BackgroundProviderError extends Schema.TaggedError<
  BackgroundProviderError,
  { readonly brand: unique symbol }
>()("BackgroundProviderError", {
  operation: Schema.String,
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

export interface BackgroundProvidersEnv {
  readonly SERPER_API_KEY?: string;
  readonly EXA_API_KEY?: string;
  readonly TMDB_API_KEY?: string;
  readonly GOOGLE_BOOKS_API_KEY?: string;
}

export interface BackgroundProvidersInterface {
  readonly retrieve: (
    input: BackgroundQueryContext,
    options?: Omit<RetrieveBackgroundOptions, "fetchFn">
  ) => Effect.Effect<RetrievedBackgroundResult, BackgroundProviderError>;
}

export class BackgroundProviders extends Context.Service<
  BackgroundProviders,
  BackgroundProvidersInterface
>()("@baeventos/BackgroundProviders") {
  static layer = (
    env: BackgroundProvidersEnv = {}
  ): Layer.Layer<BackgroundProviders, never, HttpClient.HttpClient> =>
    Layer.effect(
      BackgroundProviders,
      Effect.gen(function* () {
        const http = yield* HttpClient.HttpClient;
        const fetchFn = fetchFromHttpClient(http);
        return BackgroundProviders.of({
          retrieve: Effect.fn("BackgroundProviders.retrieve")(
            function* (input, options) {
              return yield* Effect.tryPromise({
                try: (signal) =>
                  retrieveBackground(input, {
                    serperApiKey: env.SERPER_API_KEY,
                    exaApiKey: env.EXA_API_KEY,
                    tmdbApiKey: env.TMDB_API_KEY,
                    googleBooksApiKey: env.GOOGLE_BOOKS_API_KEY,
                    ...options,
                    abortSignal: options?.abortSignal ?? signal,
                    fetchFn,
                  }),
                catch: (cause) =>
                  new BackgroundProviderError({
                    operation: "BackgroundProviders.retrieve",
                    message:
                      cause instanceof Error ? cause.message : String(cause),
                    cause,
                  }),
              });
            }
          ),
        });
      })
    );

  static testLayer = (
    stub?: (
      input: BackgroundQueryContext
    ) => RetrievedBackgroundResult | Promise<RetrievedBackgroundResult>
  ): Layer.Layer<BackgroundProviders> =>
    Layer.succeed(
      BackgroundProviders,
      BackgroundProviders.of({
        retrieve: Effect.fn("BackgroundProviders.test.retrieve")(
          (input: BackgroundQueryContext) =>
            Effect.tryPromise({
              try: async () =>
                stub
                  ? await stub(input)
                  : {
                      snippets: [],
                      matchConfidence: "unverified_title" as const,
                      providerConfirmed: false,
                      metadata: {},
                    },
              catch: (cause) =>
                new BackgroundProviderError({
                  operation: "BackgroundProviders.test",
                  message:
                    cause instanceof Error ? cause.message : String(cause),
                  cause,
                }),
            })
        ),
      })
    );
}
