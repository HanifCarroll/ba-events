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

// Exception messages can include row values (for example, a JSON parse error).
function describeError(error: unknown) {
  return error instanceof Error
    ? {
        name: error.name,
        codes: error.message.match(/\b(?:D1|SQLITE)_[A-Z_]+\b/g)?.slice(0, 3),
        frames: error.stack
          ?.split("\n")
          .filter((line) => /^\s+at /.test(line))
          .slice(0, 6),
      }
    : { type: typeof error };
}

export const describeFailureCause = (cause: Cause.Cause<unknown>) =>
  cause.reasons.map((reason) => {
    if (Cause.isDieReason(reason))
      return { defect: describeError(reason.defect) };
    if (!Cause.isFailReason(reason)) return { kind: reason._tag };
    return {
      failure: describeError(reason.error),
      ...(reason.error instanceof EventReadError
        ? { cause: describeError(reason.error.cause) }
        : {}),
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
