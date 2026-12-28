import { Cause, Effect } from "effect";

import {
  EventReadError,
  PublicEventNotFound,
  type PublicEventReadError,
} from "#features/events/api/crud.server.ts";

import { CatalogUnavailableError } from "../services/CatalogFeed.ts";

export const UNAVAILABLE_HEADERS = {
  "cache-control": "no-store",
  "retry-after": "30",
};

export const EVENT_UNAVAILABLE_MESSAGE = "Event temporarily unavailable";

// Cloudflare's D1 error list and Workers runtime errors supply the infrastructure phrases.
const readFailurePatterns = [
  ["overloaded", /^D1 DB is overloaded\b/i],
  [
    "connection_lost",
    /^(Network connection lost|Replica disconnected from primary)\b/i,
  ],
  [
    "storage_reset",
    /^(Internal error (in|while starting up) D1 DB storage caused object to be reset|D1 DB reset because its code was updated)\b/i,
  ],
  [
    "cross_request_io",
    /^Cannot perform I\/O on behalf of a different request\b/i,
  ],
  ["timeout", /^D1 DB storage operation exceeded timeout\b/i],
  ["missing_binding", /^Missing DB binding$/],
] as const;

function errorReason(error: Error) {
  if (Cause.isTimeoutError(error)) return "timeout";
  const value: unknown = Object.getOwnPropertyDescriptor(
    error,
    "message"
  )?.value;
  const message =
    typeof value === "string" ? value.replace(/^D1_ERROR:\s*/i, "") : "";
  return (
    readFailurePatterns.find(([, pattern]) => pattern.test(message))?.[0] ??
    "unrecognized"
  );
}

// Stack strings include the exception message, even when a line looks like a frame.
function describeErrorChain(error: unknown) {
  const chain: Array<{ reason: string; type?: string }> = [];
  const seen = new Set<Error>();
  for (let depth = 0; depth < 8; depth++) {
    if (!(error instanceof Error)) {
      chain.push({ reason: "non_error", type: typeof error });
      return chain;
    }
    if (seen.has(error)) {
      chain.push({ reason: "cause_cycle" });
      return chain;
    }
    seen.add(error);
    chain.push({ reason: errorReason(error) });
    const nested: unknown = Object.getOwnPropertyDescriptor(
      error,
      "cause"
    )?.value;
    if (nested === undefined) return chain;
    error = nested;
  }
  chain.push({ reason: "cause_depth_limit" });
  return chain;
}

export const describeFailureCause = (cause: Cause.Cause<unknown>) =>
  cause.reasons.map((reason) => {
    if (Cause.isDieReason(reason))
      return { defect: describeErrorChain(reason.defect) };
    if (!Cause.isFailReason(reason)) return { kind: reason._tag };
    return {
      failure: describeErrorChain(
        reason.error instanceof EventReadError
          ? reason.error.cause
          : reason.error
      ),
    };
  });

export function readEventForResponse<A>(
  read: () => Effect.Effect<A, PublicEventReadError>,
  surface: "page" | "api" | "discovery-api"
): Effect.Effect<A, PublicEventNotFound | CatalogUnavailableError> {
  return Effect.suspend(read).pipe(
    Effect.timeout("2 seconds"),
    Effect.catchCause(
      (
        cause
      ): Effect.Effect<
        never,
        PublicEventNotFound | CatalogUnavailableError
      > => {
        const [reason] = cause.reasons;
        if (
          cause.reasons.length === 1 &&
          reason &&
          Cause.isFailReason(reason) &&
          reason.error instanceof PublicEventNotFound
        )
          return Effect.fail(reason.error);
        if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt;
        return Effect.gen(function* () {
          yield* Effect.logError("Public event read failed", {
            surface,
            cause: JSON.stringify(describeFailureCause(cause)),
          });
          return yield* new CatalogUnavailableError({
            message: EVENT_UNAVAILABLE_MESSAGE,
          });
        });
      }
    )
  );
}
