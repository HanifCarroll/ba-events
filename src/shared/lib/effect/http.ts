/* oxlint-disable effecttsgo/unstable-api-usage -- allowlisted effect/http service boundary */
import { Clock, Context, Effect, Layer, Option } from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientError,
  HttpClientRequest,
  HttpClientResponse,
} from "effect/http";

export {
  FetchHttpClient,
  HttpClient,
  HttpClientError,
  HttpClientRequest,
  HttpClientResponse,
};

export const httpLayer: Layer.Layer<HttpClient.HttpClient> =
  FetchHttpClient.layer;

export function httpErrorCause(error: unknown): unknown {
  if (error instanceof HttpClientError.HttpClientError) {
    const reason = error.reason as { readonly cause?: unknown };
    return reason.cause ?? error;
  }
  return error;
}

export function httpErrorMessage(error: unknown): string {
  const cause = httpErrorCause(error);
  return cause instanceof Error ? cause.message : String(cause);
}

/**
 * Creates a deterministic `HttpClient` test layer backed by a Web Fetch-like handler.
 */
export const testHttpClientLayer = (
  handler: (
    request: HttpClientRequest.HttpClientRequest,
    url: URL,
    signal: AbortSignal
  ) => Promise<Response> | Response
): Layer.Layer<HttpClient.HttpClient> =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request, url, signal) =>
      Effect.tryPromise({
        try: () => Promise.resolve(handler(request, url, signal)),
        catch: (cause) =>
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({ request, cause }),
          }),
      }).pipe(
        Effect.map((response) => HttpClientResponse.fromWeb(request, response))
      )
    )
  );

async function buildHttpClientRequest(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<{
  request: HttpClientRequest.HttpClientRequest;
  redirect?: RequestRedirect;
  signal?: AbortSignal;
}> {
  const reqInit =
    input instanceof Request
      ? {
          method: init?.method ?? input.method,
          headers: init?.headers ?? input.headers,
          body:
            init?.body ?? (input.body ? await input.arrayBuffer() : undefined),
          redirect: init?.redirect ?? input.redirect,
          signal: init?.signal ?? input.signal,
        }
      : init;
  const url =
    input instanceof Request
      ? input.url
      : input instanceof URL
        ? input.toString()
        : input;
  const method = (reqInit?.method ?? "GET").toUpperCase() as
    | "GET"
    | "POST"
    | "PUT"
    | "PATCH"
    | "DELETE"
    | "HEAD"
    | "OPTIONS";
  let request = HttpClientRequest.make(method)(url);
  if (reqInit?.headers) {
    const headerEntries: Record<string, string> = {};
    new globalThis.Headers(reqInit.headers).forEach((value, key) => {
      headerEntries[key] = value;
    });
    request = HttpClientRequest.setHeaders(request, headerEntries);
  }
  if (reqInit?.body !== undefined && reqInit?.body !== null) {
    if (typeof reqInit.body === "string") {
      request = HttpClientRequest.bodyText(request, reqInit.body);
    } else if (reqInit.body instanceof Uint8Array) {
      request = HttpClientRequest.bodyUint8Array(request, reqInit.body);
    } else if (reqInit.body instanceof ArrayBuffer) {
      request = HttpClientRequest.bodyUint8Array(
        request,
        new Uint8Array(reqInit.body)
      );
    } else {
      const buffer = await new Response(reqInit.body).arrayBuffer();
      request = HttpClientRequest.bodyUint8Array(
        request,
        new Uint8Array(buffer)
      );
    }
  }
  return {
    request,
    ...(reqInit?.redirect !== undefined ? { redirect: reqInit.redirect } : {}),
    ...(reqInit?.signal != null ? { signal: reqInit.signal } : {}),
  };
}

function executeWithHttpClient(
  client: HttpClient.HttpClient,
  input: RequestInfo | URL,
  init?: RequestInit
): Effect.Effect<Response, HttpClientError.HttpClientError> {
  return Effect.gen(function* () {
    const built = yield* Effect.promise(() =>
      buildHttpClientRequest(input, init)
    );
    const exec = client.execute(built.request).pipe(
      Effect.flatMap((response) =>
        Option.match(HttpClientResponse.toWeb(response), {
          onSome: (webResponse) => Effect.succeed(webResponse),
          onNone: () =>
            Effect.gen(function* () {
              const buffer = yield* response.arrayBuffer;
              const headers = new globalThis.Headers();
              for (const [k, v] of Object.entries(response.headers)) {
                if (typeof v === "string") headers.set(k, v);
              }
              return new Response(buffer, {
                status: response.status,
                headers,
              });
            }),
        })
      )
    );
    const signal = built.signal;
    const currentCtx = yield* Effect.context<never>();
    const customFetch = Context.getOrUndefined(
      currentCtx,
      FetchHttpClient.Fetch
    );
    let configured = exec;
    if (built.redirect) {
      configured = configured.pipe(
        Effect.provideService(FetchHttpClient.RequestInit, {
          redirect: built.redirect,
        })
      );
    }
    if (signal) {
      const targetFetch =
        customFetch ??
        ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));
      configured = configured.pipe(
        Effect.provideService(FetchHttpClient.Fetch, (reqInput, reqInit) =>
          targetFetch(reqInput, {
            ...reqInit,
            signal: reqInit?.signal
              ? AbortSignal.any([reqInit.signal, signal])
              : signal,
          })
        )
      );
      if (signal.aborted) {
        return yield* new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({
            request: built.request,
            cause: signal.reason,
          }),
        });
      }
      return yield* Effect.raceFirst(
        configured,
        Effect.callback<Response, HttpClientError.HttpClientError>((resume) => {
          const onAbort = () =>
            resume(
              Effect.fail(
                new HttpClientError.HttpClientError({
                  reason: new HttpClientError.TransportError({
                    request: built.request,
                    cause: signal.reason,
                  }),
                })
              )
            );
          signal.addEventListener("abort", onAbort, { once: true });
          return Effect.sync(() =>
            signal.removeEventListener("abort", onAbort)
          );
        })
      );
    }
    return yield* configured;
  });
}

export function effectFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Effect.Effect<
  Response,
  HttpClientError.HttpClientError,
  HttpClient.HttpClient
> {
  return HttpClient.HttpClient.pipe(
    Effect.flatMap((client) => executeWithHttpClient(client, input, init))
  );
}

export function effectFetchOrDefault(
  input: RequestInfo | URL,
  init?: RequestInit
): Effect.Effect<Response, HttpClientError.HttpClientError> {
  return Effect.serviceOption(HttpClient.HttpClient).pipe(
    Effect.flatMap((maybeClient) =>
      Option.isSome(maybeClient)
        ? executeWithHttpClient(maybeClient.value, input, init)
        : effectFetch(input, init).pipe(Effect.provide(httpLayer))
    )
  );
}

/**
 * Adapts an Effect `HttpClient` to a standard Fetch-compatible function so all
 * provider/scraper calls execute through `effect/http` and honor Fiber signals.
 */
export function fetchFromHttpClient(
  client: HttpClient.HttpClient
): (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> {
  return (input, init) => {
    const signal = init?.signal ?? undefined;
    return Effect.runPromise(
      executeWithHttpClient(client, input, init),
      signal ? { signal } : undefined
    );
  };
}

/**
 * Executes a Fetch-compatible request through Effect's `FetchHttpClient` layer.
 */
export function fetchViaHttpLayer(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const signal = init?.signal ?? undefined;
  return Effect.runPromise(
    effectFetchOrDefault(input, init),
    signal ? { signal } : undefined
  );
}

export const nowMsEffect: Effect.Effect<number> = Clock.currentTimeMillis;

export const nowDateEffect: Effect.Effect<Date> = Clock.currentTimeMillis.pipe(
  Effect.map((ms) => new Date(ms))
);

export const nowIsoEffect: Effect.Effect<string> = Clock.currentTimeMillis.pipe(
  Effect.map((ms) => new Date(ms).toISOString())
);
