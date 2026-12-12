import { Effect } from "effect";

import { readDiscoveryAgenda } from "#features/discovery/api/read-agenda.server.ts";
import { selectRelatedEventCards } from "#features/discovery/lib/place-pages.ts";
import {
  deduplicateEventBackground,
  toPublicEventBackground,
  type PublicEventBackground,
} from "#features/events/lib/event-background-card.ts";
import {
  buildEventDetailData,
  buildStandaloneEventDetailData,
} from "#features/events/lib/event-detail-data.ts";
import { readEventBackground } from "#shared/lib/background/store.server.ts";
import type { StoredEventBackground } from "#shared/lib/background/types.ts";
import { readPublicD1 } from "#shared/lib/db/d1-binding.server.ts";
import { error } from "#shared/lib/http/request-event.ts";

import { getEventWithVenueByIdEffect } from "./crud.server.ts";

function readEventDetail(id: string) {
  return Effect.match(getEventWithVenueByIdEffect(id), {
    onFailure: () => {
      throw error(404, "Event not found");
    },
    onSuccess: (event) => event,
  });
}

async function readEventBackgroundFailOpen(
  id: string
): Promise<StoredEventBackground | null> {
  try {
    const db = readPublicD1();
    return db ? await readEventBackground(db, id) : null;
  } catch {
    return null;
  }
}

function presentEventBackground(
  row: StoredEventBackground | null,
  event: {
    event_kind?: string | null;
    location_hidden?: number | boolean | null;
    location_tba?: number | boolean | null;
    description_display_es?: string | null;
    description_es?: string | null;
    description_display_en?: string | null;
    description_en?: string | null;
  }
): PublicEventBackground | null {
  if (event.location_hidden || event.location_tba) return null;
  return deduplicateEventBackground(
    toPublicEventBackground(row, event.event_kind),
    {
      es: event.description_display_es ?? event.description_es,
      en: event.description_display_en ?? event.description_en,
    }
  );
}

export function getEventDetailDataEffect(id: string) {
  return Effect.flatMap(
    Effect.all(
      [
        readEventDetail(id),
        Effect.promise(() => readEventBackgroundFailOpen(id)),
      ],
      {
        concurrency: 2,
      }
    ),
    ([event, bgRow]) => {
      const detail = buildEventDetailData(event);
      return Effect.succeed({
        ...detail,
        background: presentEventBackground(bgRow, event),
      });
    }
  );
}

export function getStandaloneEventDetailDataEffect(id: string) {
  return Effect.flatMap(
    Effect.all(
      [
        readEventDetail(id),
        Effect.promise(() => readEventBackgroundFailOpen(id)),
      ],
      {
        concurrency: 2,
      }
    ),
    ([event, bgRow]) => {
      const base = buildStandaloneEventDetailData(event);
      return Effect.promise(async () => {
        const relatedAgenda = await readDiscoveryAgenda()
          .then((snapshot) => selectRelatedEventCards(snapshot, base.event, 4))
          .catch(() => null);
        return {
          ...base,
          relatedAgenda,
          background: presentEventBackground(bgRow, event),
        };
      });
    }
  );
}

export function getEventDetailData(id: string) {
  return Effect.runPromise(getEventDetailDataEffect(id));
}
