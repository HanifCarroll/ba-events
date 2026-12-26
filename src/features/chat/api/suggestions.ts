/**
 * Refinement Suggestions Generator
 *
 * Generates contextual refinement suggestions based on search results.
 * Used to help users refine their event searches or recover from empty results.
 */

import { getSurfaceCopy } from "#shared/copy/index.ts";
import type {
  ChatEventPayload,
  RefinementSuggestion,
} from "#shared/lib/types.ts";

import { ALTERNATIVES_PROMPT } from "./agent/answer-constraints.ts";
import type { SearchEventsInput } from "./tools/search-events.ts";

/**
 * Context for generating suggestions
 */
export interface SuggestionContext {
  /** The user's original query */
  originalQuery: string;
  /** The tool input that was used for the search */
  toolInput: SearchEventsInput;
  /** The search results */
  results: Pick<
    ChatEventPayload,
    "categories" | "event_kind" | "is_free" | "price" | "venue_neighborhood"
  >[];
  /** Eligible matches, including cards shown by this search. */
  totalMatches?: number | undefined;
  /** Distinct eligible events already shown, including the current response. */
  shownMatches?: number | undefined;
  /** Current locale */
  locale: "en" | "es";
}

const HIGH_ENERGY_KINDS = new Set(["music", "festival", "dance"]);
const CHILL_KINDS = new Set([
  "exhibition",
  "literature",
  "theater",
  "film",
  "talk",
  "guided_visit",
  "workshop",
]);

/**
 * Generate refinement suggestions based on search context.
 *
 * - For single recommendations: contextual pivots based on vibe, area, and price
 * - For multiple results: concise narrowing refinements
 * - For no results: constraint-aware relaxations before general in-scope fallbacks
 */
export function generateSuggestions(
  context: SuggestionContext
): RefinementSuggestion[] {
  const { toolInput, results, locale } = context;
  const copy = getSurfaceCopy(locale).chatSuggestions;
  const suggestions: RefinementSuggestion[] = [];
  const hasResults = results.length > 0;
  const isSingleRecommendation = results.length === 1;

  if (hasResults) {
    if (
      context.totalMatches !== undefined &&
      context.totalMatches > (context.shownMatches ?? results.length)
    ) {
      suggestions.push({
        id: "show-alternatives",
        label: copy.showAlternativesLabel,
        prompt: ALTERNATIVES_PROMPT[locale],
        icon: "list",
        type: "broader",
      });
    }
    // CONCIERGE MODE: Single recommendation = contextual refinements based on the event
    if (isSingleRecommendation) {
      const event = results[0];

      // Prefer structured event_kind when available, falling back to legacy categories.
      const isHighEnergy = event.event_kind
        ? HIGH_ENERGY_KINDS.has(event.event_kind)
        : event.categories.some((c) => ["music", "festival"].includes(c));
      const isChill = event.event_kind
        ? CHILL_KINDS.has(event.event_kind)
        : event.categories.some((c) => ["arts", "food"].includes(c));

      if (isHighEnergy) {
        suggestions.push({
          id: "more-chill",
          label: copy.moreChillLabel,
          prompt: copy.moreChillPrompt,
          icon: "moon",
          type: "broader",
        });
      }
      if (isChill) {
        suggestions.push({
          id: "more-energy",
          label: copy.moreEnergyLabel,
          prompt: copy.moreEnergyPrompt,
          icon: "sparkles",
          type: "broader",
        });
      }

      // Neighborhood refinement
      if (event.venue_neighborhood) {
        suggestions.push({
          id: "different-area",
          label: copy.differentAreaLabel,
          prompt: copy.differentAreaPrompt(event.venue_neighborhood),
          icon: "map-pin",
          type: "neighborhood",
        });
      }

      // Price refinement
      if (event.price && event.price > 5000) {
        suggestions.push({
          id: "more-budget",
          label: copy.moreBudgetLabel,
          prompt: copy.moreBudgetPrompt,
          icon: "ticket",
          type: "price",
        });
      } else if (event.is_free) {
        suggestions.push({
          id: "more-upscale",
          label: copy.paidOptionsLabel,
          prompt: copy.paidOptionsPrompt,
          icon: "sparkles",
          type: "price",
        });
      }
    } else {
      // MULTI-RESULT MODE: Standard refinements

      // Time suggestions (if no time filter was used)
      if (!toolInput.timeFilter) {
        suggestions.push({
          id: "tonight",
          label: copy.tonightLabel,
          prompt: copy.tonightPrompt,
          icon: "moon",
          type: "time",
        });
        suggestions.push({
          id: "weekend",
          label: copy.weekendLabel,
          prompt: copy.weekendPrompt,
          icon: "calendar",
          type: "time",
        });
      }

      // Price suggestion (if results have paid events and not already filtering free)
      const hasPaidEvents = results.some((e) => !e.is_free);
      if (hasPaidEvents && !toolInput.isFree) {
        suggestions.push({
          id: "free",
          label: copy.freeOnlyLabel,
          prompt: copy.freeOnlyPrompt,
          icon: "ticket",
          type: "price",
        });
      }

      // Neighborhood suggestion (from most common in results)
      const neighborhoodCounts = new Map<string, number>();
      results.forEach((e) => {
        if (e.venue_neighborhood) {
          neighborhoodCounts.set(
            e.venue_neighborhood,
            (neighborhoodCounts.get(e.venue_neighborhood) || 0) + 1
          );
        }
      });
      if (neighborhoodCounts.size > 0 && !toolInput.neighborhoods?.length) {
        const topNeighborhood = [...neighborhoodCounts.entries()].sort(
          (a, b) => b[1] - a[1]
        )[0][0];
        suggestions.push({
          id: `neighborhood-${topNeighborhood}`,
          label: copy.inNeighborhoodLabel(topNeighborhood),
          prompt: copy.inNeighborhoodPrompt(topNeighborhood),
          icon: "map-pin",
          type: "neighborhood",
        });
      }
    }
  } else {
    // ZERO-RESULT RECOVERY: relax one constraint at a time before generic fallbacks.
    if (toolInput.neighborhoods?.length) {
      suggestions.push({
        id: "relax-neighborhood",
        label: copy.anyNeighborhoodLabel,
        prompt: copy.anyNeighborhoodPrompt,
        icon: "map-pin",
        type: "neighborhood",
      });
    }

    if (
      toolInput.timeFilter === "today" ||
      toolInput.timeFilter === "tonight" ||
      toolInput.timeFilter === "now"
    ) {
      suggestions.push({
        id: "relax-time-week",
        label: copy.expandWeekLabel,
        prompt: copy.expandWeekPrompt,
        icon: "calendar",
        type: "time",
      });
    } else if (toolInput.timeFilter === "weekend") {
      suggestions.push({
        id: "relax-time-week",
        label: copy.expandWeekLabel,
        prompt: copy.expandWeekPrompt,
        icon: "calendar",
        type: "time",
      });
    }

    if (toolInput.isFree) {
      suggestions.push({
        id: "relax-free",
        label: copy.includePaidLabel,
        prompt: copy.includePaidPrompt,
        icon: "ticket",
        type: "price",
      });
    }

    // In-scope general escape hatches to fill remaining slots (max 4).
    const fallbacks: RefinementSuggestion[] = [
      {
        id: "tonight",
        label: copy.fallbackTonightLabel,
        prompt: copy.fallbackTonightPrompt,
        icon: "moon",
        type: "broader",
      },
      {
        id: "browse-all",
        label: copy.fallbackWeekLabel,
        prompt: copy.fallbackWeekPrompt,
        icon: "calendar",
        type: "broader",
      },
      {
        id: "category-music",
        label: copy.fallbackMusicLabel,
        prompt: copy.fallbackMusicPrompt,
        icon: "sparkles",
        type: "category",
      },
      {
        id: "category-theater",
        label: copy.fallbackTheaterLabel,
        prompt: copy.fallbackTheaterPrompt,
        icon: "sparkles",
        type: "category",
      },
    ];

    for (const fallback of fallbacks) {
      if (suggestions.length >= 4) break;
      if (
        fallback.id === "tonight" &&
        (toolInput.timeFilter === "today" || toolInput.timeFilter === "tonight")
      )
        continue;
      suggestions.push(fallback);
    }
  }

  // Return max 4 suggestions
  return suggestions.slice(0, 4);
}
