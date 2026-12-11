/**
 * Luma Enrichment Adapter
 *
 * One read of Luma's JSON API (`api2.luma.com/event/get?event_api_id=<slug>`)
 * gives both the description (Prosemirror `description_mirror`) and the public
 * venue (`geo_address_info`). luma.com HTML answers Cloudflare Workers with 429.
 *
 * Language: Variable (needs detection - could be English or Spanish)
 */

import { fetchLumaEventDetail } from "../../scrapers/luma/detail.ts";
import type {
  EnrichmentAdapter,
  ServerEnrichmentResult,
  ServerEnrichmentOptions,
} from "../enrichment-types.ts";

export const lumaEnrichmentAdapter: EnrichmentAdapter = {
  source: "luma",

  capabilities: {
    descriptions: true,
    venues: true,
  },

  config: {
    requiresClientSide: false,
    strategyReason:
      "Luma JSON API; luma.com HTML is rate-limited for Cloudflare Workers",
    // Language is variable for Luma - needs detection
    knownLanguage: undefined,
    concurrency: 3,
    delayMs: 1000,
  },

  /**
   * SERVER-SIDE: Perform full enrichment for a single Luma event
   * One API read gives the description and the public venue
   */
  serverEnrich: async (
    link: string,
    options?: ServerEnrichmentOptions
  ): Promise<ServerEnrichmentResult | null> => {
    try {
      const sourceObservedAt = new Date().toISOString();
      const detail = await fetchLumaEventDetail(link);
      const description = detail?.description ?? null;
      const venueName = options?.extractVenue
        ? (detail?.venue?.name ?? null)
        : null;

      const location_hidden = detail?.location_hidden ?? undefined;

      // Keep source privacy and organizer evidence even when the description is missing.
      if (!description && location_hidden === undefined && !detail?.organizer)
        return null;

      // For Luma, we don't know the language - let caller detect
      return {
        sourceObservedAt,
        description_es: null, // Language unknown, needs detection
        description_en: description, // Store in en temporarily, caller will detect and move if needed
        venue_name: venueName,
        ...(detail?.organizer ? { organizer: detail.organizer } : {}),
        ...(location_hidden === undefined ? {} : { location_hidden }),
      };
    } catch (error) {
      console.error("[Luma Enrichment] Error:", error);
      return null;
    }
  },
};
