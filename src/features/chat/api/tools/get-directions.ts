/**
 * get_directions Tool
 *
 * Generates a Google Maps directions link to an event's venue.
 */

import { Schema } from "effect";

import { isPublicLocation } from "#shared/domain/public-location.ts";
import {
  getEventWithVenue,
  getVenueById,
} from "#shared/lib/db/client.server.ts";

import { defineTool } from "./types.ts";

// ============================================================================
// INPUT SCHEMA
// ============================================================================

export const getDirectionsInputSchema = Schema.Struct({
  eventId: Schema.optionalKey(
    Schema.String.annotate({
      description: "The ID of the event to get directions to",
    })
  ),
  venueId: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "The ID of the venue to get directions to (use if no event ID)",
    })
  ),
  origin: Schema.optionalKey(
    Schema.String.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(160)
    ).annotate({
      description:
        'Optional starting point (neighborhood, landmark, station, or address in Buenos Aires) when the user says where they are coming from, e.g. "Palermo", "Obelisco", or "Estación Retiro". Generates a public transit route.',
    })
  ),
});

export type GetDirectionsInput = typeof getDirectionsInputSchema.Type;

// ============================================================================
// HELPER: Generate Google Maps URL
// ============================================================================

export function generateMapsUrl(
  address: string,
  venueName: string,
  origin?: string
): string {
  // Use the destination parameter with the address
  // Include venue name for better search results
  const destination = `${venueName}, ${address}, Buenos Aires, Argentina`;
  const encodedDestination = encodeURIComponent(destination);
  const cleanOrigin = origin?.trim();
  if (cleanOrigin) {
    const originQuery = /buenos aires|argentina/i.test(cleanOrigin)
      ? cleanOrigin
      : `${cleanOrigin}, Buenos Aires, Argentina`;
    return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(originQuery)}&destination=${encodedDestination}&travelmode=transit`;
  }
  return `https://www.google.com/maps/dir/?api=1&destination=${encodedDestination}`;
}

// ============================================================================
// TOOL DEFINITION
// ============================================================================

export const createGetDirectionsTool = (
  readers = { getEventWithVenue, getVenueById }
) =>
  defineTool({
    name: "get_directions",

    description: `Generate a Google Maps directions link to an event's venue.
Use when the user asks for directions: "how do I get there?", "directions", "where is it?", "map".
Provide either an eventId or venueId. If both are provided, eventId takes priority.`,

    inputSchema: getDirectionsInputSchema,

    anthropicSchema: {
      type: "object",
      properties: {
        eventId: {
          type: "string",
          description: "The ID of the event to get directions to",
        },
        venueId: {
          type: "string",
          description:
            "The ID of the venue to get directions to (use if no event ID)",
        },
        origin: {
          type: "string",
          description:
            "Optional starting point (neighborhood, landmark, station, or address in Buenos Aires) when the user says where they are coming from. Generates a public transit route.",
        },
      },
    },

    requiresAuth: false,

    execute: async (input, context) => {
      try {
        context.abortSignal?.throwIfAborted();
        // Validate that at least one ID is provided
        if (!input.eventId && !input.venueId) {
          return {
            success: false,
            formatted: JSON.stringify({
              error: "missing_id",
              message:
                "I need either an event or venue to get directions. Which event were you asking about?",
            }),
            error: "missing_id",
          };
        }

        let venueName: string;
        let venueAddress: string | null;
        let venueNeighborhood: string | null;
        let eventName: string | undefined;
        let eventId: string | undefined;
        let venueId: string | undefined;

        // Get venue info from event or directly
        if (input.eventId) {
          const event = await readers.getEventWithVenue(
            input.eventId,
            context.abortSignal
          );
          context.abortSignal?.throwIfAborted();
          if (!event) {
            return {
              success: false,
              formatted: JSON.stringify({
                error: "event_not_found",
                message:
                  "I couldn't find that event. It may have been removed.",
              }),
              error: "event_not_found",
            };
          }

          if (!isPublicLocation(event)) {
            return {
              success: false,
              formatted: JSON.stringify({
                error: "location_unavailable",
                message:
                  "The event location is hidden or not yet confirmed. Check the original source for location details.",
              }),
              error: "location_unavailable",
            };
          }

          eventName = event.name;
          eventId = event.id;
          venueId = event.venue_id ?? undefined;
          venueName = event.venue_name || "Unknown venue";
          venueAddress = event.venue_address;
          venueNeighborhood = event.venue_neighborhood;
        } else {
          const venue = await readers.getVenueById(
            input.venueId!,
            context.abortSignal
          );
          context.abortSignal?.throwIfAborted();
          if (!venue) {
            return {
              success: false,
              formatted: JSON.stringify({
                error: "venue_not_found",
                message: "I couldn't find that venue.",
              }),
              error: "venue_not_found",
            };
          }

          venueId = input.venueId;
          venueName = venue.name;
          venueAddress = venue.address;
          venueNeighborhood = venue.neighborhood;
        }

        // Check if we have enough info for directions
        if (!venueAddress && !venueNeighborhood) {
          return {
            success: false,
            formatted: JSON.stringify({
              error: "no_address",
              message: `I don't have an address for ${venueName}. You might need to search for it directly.`,
            }),
            error: "no_address",
          };
        }

        // Build the address string
        const addressParts = [venueAddress, venueNeighborhood].filter(Boolean);
        const fullAddress = addressParts.join(", ");

        // Generate the Maps URL
        const origin = input.origin?.trim() || undefined;
        const mapsUrl = generateMapsUrl(fullAddress, venueName, origin);

        console.log(
          `[DEBUG] get_directions: generated link for "${venueName}"${origin ? ` from "${origin}"` : ""}`
        );

        // Return structured data for the DirectionsCard
        // The LLM will provide a short message, and the card renders the clickable link
        return {
          success: true,
          venueName,
          address: fullAddress,
          mapsUrl,
          ...(origin ? { origin } : {}),
          eventName,
          directions: {
            venueName,
            address: fullAddress,
            mapsUrl,
            ...(origin ? { origin } : {}),
            eventName,
            eventId,
            venueId,
          },
          formatted: JSON.stringify({
            success: true,
            venueName,
            address: fullAddress,
            ...(origin ? { origin, travelMode: "transit" } : {}),
            // Don't include mapsUrl in formatted - the LLM shouldn't paste the URL
            message: origin
              ? `I've prepared public transit directions from ${origin} to ${venueName} at ${fullAddress}. You can open them with the button below.`
              : `I've prepared directions to ${venueName} at ${fullAddress}. You can open them with the button below.`,
          }),
          metadata: {
            venueName,
            hasAddress: !!venueAddress,
          },
        };
      } catch (error) {
        context.abortSignal?.throwIfAborted();
        console.error("[get_directions] Error:", error);
        return {
          success: false,
          formatted: JSON.stringify({
            error: "Failed to generate directions link",
          }),
          error: "execution_error",
        };
      }
    },
  });

export const getDirectionsTool = createGetDirectionsTool();
