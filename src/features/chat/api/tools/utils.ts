/**
 * Shared utilities for tool implementations.
 *
 * Contains formatting functions, date/time helpers, and other
 * utilities used across multiple tools.
 */

import { format } from "date-fns";
import { toZonedTime, fromZonedTime } from "date-fns-tz";

import {
  pickDescriptionSummary,
  pickDisplayDescription,
} from "#features/events/lib/description-presentation.ts";
import { BA_TIMEZONE } from "#shared/lib/constants.ts";
import type {
  ChatEventPayload,
  EventWithVenue,
  Venue,
  VenueProfileContext,
} from "#shared/lib/types.ts";

// ============================================================================
// DATE/TIME UTILITIES
// ============================================================================

/**
 * Get the current time in Buenos Aires timezone.
 */
export function getNowInBA(now = new Date()): Date {
  return toZonedTime(now, BA_TIMEZONE);
}

/**
 * Convert a Buenos Aires local time to UTC ISO string.
 */
export function baToUTC(baDate: Date): string {
  return fromZonedTime(baDate, BA_TIMEZONE).toISOString();
}

/**
 * Format a UTC date string as Buenos Aires local time.
 * Example output: "Sunday, Dec 28 at 4:00 PM"
 */
export function formatInBA(utcDateStr: string): string {
  const utcDate = new Date(utcDateStr);
  const baDate = toZonedTime(utcDate, BA_TIMEZONE);
  return format(baDate, "EEEE, MMM d 'at' h:mm a");
}

// ============================================================================
// EVENT FORMATTING
// ============================================================================

function eventDateTime(event: EventWithVenue): string {
  if (!event.time_tba) return formatInBA(event.starts_at);
  return event.doors_at
    ? `Doors open ${formatInBA(event.doors_at)}`
    : "Time TBA";
}

/**
 * Format a single event for Claude's tool result.
 * Used by get_event_details, list_saved_events, etc.
 */
export function formatEventForClaude(event: EventWithVenue) {
  const summary =
    pickDescriptionSummary(event, "en") ?? pickDescriptionSummary(event, "es");
  const display =
    pickDisplayDescription(event, "en") ?? pickDisplayDescription(event, "es");

  const hideLocation = Boolean(event.location_hidden) || event.location_tba;
  return {
    id: event.id,
    name: event.name,
    description: summary,
    hasDetails: !!display,
    venue: hideLocation ? null : event.venue_name,
    venueAddress: hideLocation ? null : event.venue_address,
    neighborhood: hideLocation ? null : event.venue_neighborhood,
    dateTime: eventDateTime(event),
    endsAt: event.time_tba
      ? null
      : event.ends_at
        ? formatInBA(event.ends_at)
        : null,
    timeTba: event.time_tba,
    isAllDay: event.is_all_day ?? false,
    price:
      event.is_free || event.price === 0
        ? "Free"
        : event.price != null
          ? `$${event.price} ARS`
          : "TBA",
    categories: event.categories,
    ticketUrl: event.ticket_url,
  };
}

/**
 * Format multiple events for Claude's tool result.
 * Includes count and limits to 10 events.
 */
export function formatEventsToolResult(events: EventWithVenue[]): string {
  return JSON.stringify({
    count: events.length,
    events: events.slice(0, 10).map(formatEventForClaude),
  });
}

export function ensureChatEventPayload(
  event: EventWithVenue
): ChatEventPayload {
  const { embedding: _embedding, ...payload } = event;
  const hideLocation = Boolean(event.location_hidden) || event.location_tba;
  return {
    ...payload,
    venue_id: hideLocation ? null : event.venue_id,
    venue_name: hideLocation ? null : event.venue_name,
    venue_neighborhood: hideLocation ? null : event.venue_neighborhood,
    venue_address: hideLocation ? null : event.venue_address,
    ...(hideLocation ? { venue_instagram_handle: null } : {}),
  };
}

export function ensureChatEventPayloads(
  events: EventWithVenue[]
): ChatEventPayload[] {
  return events.map(ensureChatEventPayload);
}

/**
 * Format a single event with full details for Claude.
 * Used by get_event_details tool.
 */
export function formatEventDetailsForClaude(event: EventWithVenue) {
  const display =
    pickDisplayDescription(event, "en") ?? pickDisplayDescription(event, "es");

  const hideLocation = Boolean(event.location_hidden) || event.location_tba;
  return {
    id: event.id,
    name: event.name,
    description: display,
    venue: hideLocation ? null : event.venue_name,
    venueAddress: hideLocation ? null : event.venue_address,
    neighborhood: hideLocation ? null : event.venue_neighborhood,
    dateTime: eventDateTime(event),
    endsAt: event.time_tba
      ? null
      : event.ends_at
        ? formatInBA(event.ends_at)
        : null,
    timeTba: event.time_tba,
    isAllDay: event.is_all_day ?? false,
    price:
      event.is_free || event.price === 0
        ? "Free"
        : event.price != null
          ? `$${event.price} ARS`
          : "TBA",
    categories: event.categories,
    ticketUrl: event.ticket_url,
    link: event.link,
    imageUrl: event.image_url,
  };
}

// ============================================================================
// VENUE FORMATTING
// ============================================================================

/**
 * Format a venue for Claude's tool result.
 */
export function formatVenueForClaude(
  venue: Venue | null,
  profile?: VenueProfileContext | null
): string {
  if (!venue) {
    return JSON.stringify({ found: false, message: "Venue not found" });
  }

  return JSON.stringify({
    found: true,
    venue: {
      name: venue.name,
      neighborhood: venue.neighborhood,
      address: venue.address,
      website: venue.website,
      instagram: venue.instagram_handle,
      ...(profile ? { profile } : {}),
    },
  });
}

// ============================================================================
// SAVED EVENTS FORMATTING
// ============================================================================

/**
 * Format events for the list_saved_events tool.
 * Includes isPast flag for past/upcoming distinction.
 */
export function formatSavedEventsForClaude(events: EventWithVenue[]) {
  const now = new Date();
  return events.map((e) => ({
    id: e.id,
    name: e.name,
    description:
      pickDescriptionSummary(e, "en") ?? pickDescriptionSummary(e, "es"),
    venue: e.venue_name,
    neighborhood: e.venue_neighborhood,
    dateTime: eventDateTime(e),
    timeTba: e.time_tba,
    price:
      e.is_free || e.price === 0
        ? "Free"
        : e.price != null
          ? `$${e.price} ARS`
          : "TBA",
    categories: e.categories,
    isPast: new Date(e.starts_at) < now,
  }));
}
