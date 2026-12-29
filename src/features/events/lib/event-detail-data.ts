import { barrioPaths } from "#shared/domain/links.ts";
import { isPublicLocation } from "#shared/domain/public-location.ts";
import type { EventWithVenue } from "#shared/lib/types.ts";
import { getEventUrl, resolveSiteUrl } from "#shared/lib/utils/url.ts";

import { buildEventJsonLd, buildEventSummary } from "./event-summary.ts";
import { occurrenceEnd } from "./home-feed.ts";

export function redactPrivateVenueFields(
  event: EventWithVenue
): EventWithVenue {
  const publicLocation = isPublicLocation(event);
  const barrioHref =
    publicLocation && event.venue_neighborhood
      ? barrioPaths.get(event.venue_neighborhood)
      : undefined;
  const nextNeighborhood = barrioHref ? event.venue_neighborhood : null;
  if (publicLocation && nextNeighborhood === event.venue_neighborhood) {
    return event;
  }
  return {
    ...event,
    ...(!publicLocation
      ? {
          venue_id: null,
          venue_name: null,
          venue_address: null,
          venue_instagram_handle: null,
        }
      : {}),
    venue_neighborhood: nextNeighborhood,
  };
}

export function buildEventDetailData(event: EventWithVenue) {
  const publicEvent = redactPrivateVenueFields(event);
  const eventUrl = getEventUrl(publicEvent.id);
  const imageUrl = publicEvent.image_url
    ? resolveSiteUrl(publicEvent.image_url)
    : resolveSiteUrl("/og-image-2026.jpg");

  return {
    event: publicEvent,
    meta: {
      title: `${publicEvent.name} - BA Eventos`,
      description: buildEventSummary(publicEvent),
      imageUrl,
      eventUrl,
      jsonLd: buildEventJsonLd(publicEvent, eventUrl, imageUrl),
    },
  };
}

export function buildStandaloneEventDetailData(
  event: EventWithVenue,
  now = Date.now()
) {
  const detail = buildEventDetailData(event);
  // detail.event is already redacted, so hidden, TBA, and unknown barrios are null.
  const barrioHref = detail.event.venue_neighborhood
    ? barrioPaths.get(detail.event.venue_neighborhood)
    : undefined;
  return {
    ...detail,
    agendaFollowUp: {
      href: barrioHref ?? "/agenda/esta-semana",
      kind: barrioHref ? ("barrio" as const) : ("city" as const),
      ended:
        event.status === "past" ||
        (event.status === "scheduled" && occurrenceEnd(event) <= now),
    },
  };
}
