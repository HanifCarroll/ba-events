/**
 * Canonical public location visibility and venue redaction seam.
 *
 * Events with `location_hidden` or `location_tba` must never leak venue
 * identifiers, names, neighborhoods, addresses, or Instagram handles on any
 * public surface (web API, SSR pages, chat, MCP, Telegram, or social publisher).
 */

export interface LocationVisibilityFlags {
  readonly location_hidden?: boolean | number | null | undefined;
  readonly location_tba?: boolean | number | null | undefined;
}

export function isPublicLocation(event: LocationVisibilityFlags): boolean {
  return !event.location_hidden && !event.location_tba;
}

export interface RedactableVenueFields extends LocationVisibilityFlags {
  readonly venue_id?: string | null | undefined;
  readonly venue_name?: string | null | undefined;
  readonly venue_neighborhood?: string | null | undefined;
  readonly venue_address?: string | null | undefined;
  readonly venue_instagram_handle?: string | null | undefined;
}

export function redactEventLocation<T extends RedactableVenueFields>(
  event: T
): T {
  if (isPublicLocation(event)) {
    return event;
  }
  const hasVenueId = "venue_id" in event;
  const hasVenueName = "venue_name" in event;
  const hasVenueNeighborhood = "venue_neighborhood" in event;
  const hasVenueAddress = "venue_address" in event;
  const hasVenueInstagram = "venue_instagram_handle" in event;
  return {
    ...event,
    ...(hasVenueId ? { venue_id: null } : {}),
    ...(hasVenueName ? { venue_name: null } : {}),
    ...(hasVenueNeighborhood ? { venue_neighborhood: null } : {}),
    ...(hasVenueAddress ? { venue_address: null } : {}),
    ...(hasVenueInstagram ? { venue_instagram_handle: null } : {}),
  };
}

export function projectPublicVenue(
  event: LocationVisibilityFlags & {
    readonly venue_name: string | null;
    readonly venue_neighborhood: string | null;
    readonly venue_address?: string | null | undefined;
  }
): {
  name: string | null;
  neighborhood: string | null;
  address?: string | null;
} {
  if (!isPublicLocation(event)) {
    return {
      name: null,
      neighborhood: null,
    };
  }
  return {
    name: event.venue_name,
    neighborhood: event.venue_neighborhood,
    address: event.venue_address ?? null,
  };
}
