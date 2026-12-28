import { Clock, Effect } from "effect";

import { getStandaloneEventDetailBaseEffect } from "#features/events/api/detail.server.ts";
import { relatedAgendaD1 } from "#shared/lib/db/event-reads-d1.server.ts";
import { requireRequestD1 } from "#shared/lib/db/request-bindings.server.ts";

import {
  ADJACENT_BARRIOS,
  selectRelatedEventCards,
} from "../lib/place-pages.ts";

export const getStandaloneEventDetailDataEffect = Effect.fn(
  "Discovery.getStandaloneEventDetailData"
)(function* (id: string) {
  const base = yield* getStandaloneEventDetailBaseEffect(id);
  const asOf = yield* Clock.currentTimeMillis;
  const relatedAgenda = yield* Effect.tryPromise(async () => {
    const barrio = base.event.venue_neighborhood;
    const snapshot = await relatedAgendaD1(
      requireRequestD1(),
      asOf,
      base.event,
      barrio ? ADJACENT_BARRIOS[barrio] : []
    );
    return selectRelatedEventCards(snapshot, base.event);
  }).pipe(Effect.orElseSucceed(() => null));

  return { ...base, relatedAgenda };
});
