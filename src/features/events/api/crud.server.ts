import { Data, Effect } from "effect";

import { eventByIdD1 } from "#shared/lib/db/event-reads-d1.server.ts";
import { requireRequestD1 } from "#shared/lib/db/request-bindings.server.ts";
import type { EventWithVenue } from "#shared/lib/types.ts";

export class EventReadError extends Data.TaggedError("EventReadError")<{
  readonly cause: unknown;
}> {}

export class PublicEventNotFound extends Data.TaggedError(
  "PublicEventNotFound"
) {}

export type PublicEventReadError = EventReadError | PublicEventNotFound;

/**
 * Get a single event with its venue for the public event detail page.
 * Public — no auth.
 */
export const getEventWithVenueByIdEffect = Effect.fn(
  "Events.getPublicEventWithVenue"
)(function* (id: string) {
  const row = yield* Effect.tryPromise({
    try: () => eventByIdD1(requireRequestD1(), id, "public-detail"),
    catch: (cause) => new EventReadError({ cause }),
  });
  if (!row) return yield* new PublicEventNotFound();
  return row as unknown as EventWithVenue;
});
