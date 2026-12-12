/**
 * get_event_details Tool
 *
 * Gets complete details about a specific event.
 * Does not require authentication (events are public).
 */

import { Schema } from "effect";

import { getEventDetailsForUser } from "../user-tools.server.ts";
import { defineTool } from "./types.ts";
import { formatEventDetailsForClaude } from "./utils.ts";

// ============================================================================
// INPUT SCHEMA
// ============================================================================

export const getEventDetailsInputSchema = Schema.Struct({
  eventId: Schema.String.annotate({
    description: "The event ID to get details for",
  }),
});

export type GetEventDetailsInput = typeof getEventDetailsInputSchema.Type;

// ============================================================================
// TOOL DEFINITION
// ============================================================================

export const createGetEventDetailsTool = (read = getEventDetailsForUser) =>
  defineTool({
    name: "get_event_details",

    description: `Get complete details about a specific event. Use when the user wants more information about an event you previously mentioned, or asks "tell me more about that".`,

    inputSchema: getEventDetailsInputSchema,

    anthropicSchema: {
      type: "object",
      properties: {
        eventId: {
          type: "string",
          description: "The event ID to get details for",
        },
      },
      required: ["eventId"],
    },

    requiresAuth: false,

    execute: async (input, context) => {
      context.abortSignal?.throwIfAborted();
      const result = await read(input.eventId, context.abortSignal);
      context.abortSignal?.throwIfAborted();

      console.log(`[DEBUG] get_event_details: success=${result.success}`);

      if (result.success && result.event) {
        const formattedResult = {
          success: true,
          event: formatEventDetailsForClaude(result.event),
        };

        return {
          success: true,
          events: [result.event],
          formatted: JSON.stringify(formattedResult),
          metadata: {
            found: true,
          },
        };
      }

      return {
        success: false,
        formatted: JSON.stringify({ success: false, error: "Event not found" }),
        error: "not_found",
        metadata: {
          found: false,
        },
      };
    },
  });

export const getEventDetailsTool = createGetEventDetailsTool();
