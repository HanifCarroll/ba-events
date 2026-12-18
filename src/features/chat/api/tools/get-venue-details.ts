/**
 * get_venue_details Tool
 *
 * Gets detailed information about a specific venue.
 * Can search by venue ID or venue name.
 */

import { Schema } from "effect";

import {
  placeSlug,
  resolveVenueSlug,
} from "#features/discovery/lib/place-pages.ts";
import { readVenueProfile } from "#shared/lib/background/store.server.ts";
import {
  getVenueById,
  searchVenuesByName,
} from "#shared/lib/db/client.server.ts";
import { currentRequestD1 } from "#shared/lib/db/request-bindings.server.ts";
import type { VenueProfileContext } from "#shared/lib/types.ts";

import { defineTool } from "./types.ts";
import { formatVenueForClaude } from "./utils.ts";

// ============================================================================
// INPUT SCHEMA
// ============================================================================

export const getVenueDetailsInputSchema = Schema.Struct({
  venueId: Schema.optionalKey(
    Schema.String.annotate({
      description: "The venue ID (if known from a previous event search)",
    })
  ),
  venueName: Schema.optionalKey(
    Schema.String.annotate({
      description: "The name of the venue to search for",
    })
  ),
}).check(
  Schema.makeFilter(
    (data) =>
      data.venueId !== undefined ||
      data.venueName !== undefined ||
      "At least one of venueId or venueName must be provided"
  )
);

export type GetVenueDetailsInput = typeof getVenueDetailsInputSchema.Type;

// ============================================================================
// TOOL DEFINITION
// ============================================================================

export const createGetVenueDetailsTool = (
  readers = { getVenueById, searchVenuesByName }
) =>
  defineTool({
    name: "get_venue_details",

    description: `Get detailed information about a specific venue, including website, Instagram, and address. Use this when users ask about a venue's website, contact info, or want more details about where an event is held.`,

    inputSchema: getVenueDetailsInputSchema,

    requiresAuth: false,

    execute: async (input, context) => {
      context.abortSignal?.throwIfAborted();
      console.log("[DEBUG] Get venue details input:", JSON.stringify(input));

      let venue = null;

      // If we have a venue ID, fetch directly
      if (input.venueId) {
        try {
          venue = await readers.getVenueById(
            input.venueId,
            context.abortSignal
          );
          context.abortSignal?.throwIfAborted();
        } catch {
          context.abortSignal?.throwIfAborted();
          console.log("[DEBUG] Venue not found by ID:", input.venueId);
        }
      }

      // Otherwise search by name
      if (!venue && input.venueName) {
        const venues = await readers.searchVenuesByName(
          input.venueName,
          context.abortSignal
        );
        context.abortSignal?.throwIfAborted();
        if (venues.length > 0) {
          venue = venues[0]; // Return the best match
        }
      }

      console.log(
        `[DEBUG] get_venue_details returned: ${venue?.name ?? "not found"}`
      );

      const db = venue && venue.id ? currentRequestD1() : null;
      let slug = venue?.name ? placeSlug(venue.name) : "";
      if (db && venue?.id && venue.name) {
        const siblings = await db
          .prepare(
            "SELECT id, name, created_at FROM venues WHERE id = ? OR lower(name) = lower(?)"
          )
          .bind(venue.id, venue.name)
          .all<{ id: string; name: string; created_at: string }>()
          .then((res) => res.results)
          .catch(() => []);
        if (siblings.length > 0) {
          slug = resolveVenueSlug(venue.id, venue.name, siblings);
        }
      }
      const storedProfile =
        db && venue?.id ? await readVenueProfile(db, venue.id) : null;
      const profile: VenueProfileContext | null =
        storedProfile && storedProfile.status === "completed"
          ? {
              untrustedBackgroundOnly: true,
              summaryEs: storedProfile.summaryEs,
              summaryEn: storedProfile.summaryEn,
              spaceType: storedProfile.spaceType,
              logistics: storedProfile.logistics,
              sources: storedProfile.sources,
            }
          : null;

      return {
        success: !!venue,
        formatted: formatVenueForClaude(venue, profile),
        venue: venue
          ? {
              venueId: venue.id ?? null,
              venueName: venue.name,
              neighborhood: venue.neighborhood ?? null,
              address: venue.address ?? null,
              website: venue.website ?? null,
              instagram: venue.instagram_handle ?? null,
              venuePath: slug ? `/lugares/${slug}` : null,
              ...(profile ? { profile } : {}),
            }
          : null,
        metadata: {
          found: !!venue,
        },
      };
    },
  });

export const getVenueDetailsTool = createGetVenueDetailsTool();
