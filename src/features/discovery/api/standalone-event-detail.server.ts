import { Effect } from "effect";

import { getStandaloneEventDetailBaseEffect } from "#features/events/api/detail.server.ts";

import { selectRelatedEventCards } from "../lib/place-pages.ts";
import { readDiscoveryAgenda } from "./read-agenda.server.ts";

export function getStandaloneEventDetailDataEffect(id: string) {
  return Effect.flatMap(getStandaloneEventDetailBaseEffect(id), (base) =>
    Effect.promise(async () => {
      const relatedAgenda = await readDiscoveryAgenda()
        .then((snapshot) => selectRelatedEventCards(snapshot, base.event, 4))
        .catch(() => null);
      return {
        ...base,
        relatedAgenda,
      };
    })
  );
}
