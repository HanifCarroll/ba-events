import { describe, expect, it } from "vitest";

import { EMPTY_FACETS } from "#shared/lib/search-facets.ts";
import type { EventWithVenue } from "#shared/lib/types.ts";

import {
  buildEventDetailData,
  buildStandaloneEventDetailData,
  redactPrivateVenueFields,
} from "./event-detail-data.ts";

const BASE_EVENT: EventWithVenue = {
  id: "00000000-0000-4000-8000-000000000101",
  name: "Concierto en Palermo",
  description_es: "Noche de música en vivo.",
  description_en: "Live music night.",
  description_display_es: "Noche de música en vivo.",
  description_display_en: "Live music night.",
  description_summary_es: "Música en vivo.",
  description_summary_en: "Live music.",
  starts_at: "2026-12-30T21:00:00-03:00",
  ends_at: "2026-12-30T23:00:00-03:00",
  is_all_day: false,
  time_tba: false,
  venue_id: "venue-1",
  venue_name: "Club Secreto",
  venue_neighborhood: "Palermo",
  venue_address: "Thames 1234",
  venue_instagram_handle: "@clubsecreto",
  categories: ["Música"],
  price: 10000,
  is_free: false,
  min_age: 18,
  image_url: "/og-test.jpg",
  link: "https://example.com/event",
  ticket_url: null,
  source: "test",
  external_id: "ext-1",
  status: "scheduled",
  location_hidden: false,
  location_tba: false,
  description_unavailable: false,
  enrichment_status: "completed",
  enrichment_error: null,
  enriched_at: "2026-12-01T00:00:00Z",
  facets: EMPTY_FACETS,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
};

const NOW_BEFORE_EVENT = Date.parse("2026-12-29T12:00:00-03:00");
const NOW_AFTER_EVENT = Date.parse("2026-12-31T12:00:00-03:00");

describe("buildStandaloneEventDetailData parity", () => {
  it("matches buildEventDetailData and links to the barrio agenda for a visible known barrio", () => {
    const base = buildEventDetailData(BASE_EVENT);
    const standalone = buildStandaloneEventDetailData(
      BASE_EVENT,
      NOW_BEFORE_EVENT
    );

    expect(standalone.event).toEqual(base.event);
    expect(standalone.meta).toEqual(base.meta);
    expect(standalone.event.venue_name).toBe("Club Secreto");
    expect(standalone.event.venue_neighborhood).toBe("Palermo");
    expect(standalone.agendaFollowUp).toEqual({
      href: "/agenda/barrio/palermo",
      kind: "barrio",
      ended: false,
    });
  });

  it("nulls an unknown barrio and falls back to city agenda", () => {
    const unknownBarrioEvent: EventWithVenue = {
      ...BASE_EVENT,
      venue_neighborhood:
        "Barrio Inventado" as EventWithVenue["venue_neighborhood"],
    };
    const base = buildEventDetailData(unknownBarrioEvent);
    const standalone = buildStandaloneEventDetailData(
      unknownBarrioEvent,
      NOW_BEFORE_EVENT
    );

    expect(standalone.event).toEqual(base.event);
    expect(standalone.event.venue_neighborhood).toBeNull();
    expect(standalone.event.venue_name).toBe("Club Secreto");
    expect(standalone.agendaFollowUp).toEqual({
      href: "/agenda/esta-semana",
      kind: "city",
      ended: false,
    });
  });

  it("redacts private venue fields when location_hidden is true", () => {
    const hiddenEvent: EventWithVenue = {
      ...BASE_EVENT,
      location_hidden: true,
    };
    const redacted = redactPrivateVenueFields(hiddenEvent);
    const base = buildEventDetailData(hiddenEvent);
    const standalone = buildStandaloneEventDetailData(
      hiddenEvent,
      NOW_BEFORE_EVENT
    );

    expect(standalone.event).toEqual(base.event);
    expect(standalone.event).toEqual(redacted);
    expect(standalone.event.venue_id).toBeNull();
    expect(standalone.event.venue_name).toBeNull();
    expect(standalone.event.venue_address).toBeNull();
    expect(standalone.event.venue_instagram_handle).toBeNull();
    expect(standalone.event.venue_neighborhood).toBeNull();
    expect(standalone.agendaFollowUp).toEqual({
      href: "/agenda/esta-semana",
      kind: "city",
      ended: false,
    });
  });

  it("redacts private venue fields when location_tba is true", () => {
    const tbaEvent: EventWithVenue = {
      ...BASE_EVENT,
      location_tba: true,
    };
    const base = buildEventDetailData(tbaEvent);
    const standalone = buildStandaloneEventDetailData(
      tbaEvent,
      NOW_BEFORE_EVENT
    );

    expect(standalone.event).toEqual(base.event);
    expect(standalone.event.venue_id).toBeNull();
    expect(standalone.event.venue_name).toBeNull();
    expect(standalone.event.venue_address).toBeNull();
    expect(standalone.event.venue_instagram_handle).toBeNull();
    expect(standalone.event.venue_neighborhood).toBeNull();
    expect(standalone.agendaFollowUp).toEqual({
      href: "/agenda/esta-semana",
      kind: "city",
      ended: false,
    });
  });

  it("marks a scheduled event as ended once occurrenceEnd <= now", () => {
    const standalone = buildStandaloneEventDetailData(
      BASE_EVENT,
      NOW_AFTER_EVENT
    );

    expect(standalone.agendaFollowUp).toEqual({
      href: "/agenda/barrio/palermo",
      kind: "barrio",
      ended: true,
    });
  });

  it("marks a past-status event as ended even when now is before starts_at", () => {
    const pastEvent: EventWithVenue = {
      ...BASE_EVENT,
      status: "past",
    };
    const base = buildEventDetailData(pastEvent);
    const standalone = buildStandaloneEventDetailData(
      pastEvent,
      NOW_BEFORE_EVENT
    );

    expect(standalone.event).toEqual(base.event);
    expect(standalone.agendaFollowUp).toEqual({
      href: "/agenda/barrio/palermo",
      kind: "barrio",
      ended: true,
    });
  });
});
