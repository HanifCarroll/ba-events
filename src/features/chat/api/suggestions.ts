/**
 * Refinement Suggestions Generator
 *
 * Generates contextual refinement suggestions based on search results.
 * Used to help users refine their event searches or recover from empty results.
 */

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
        label: locale === "es" ? "Ver alternativas" : "Show alternatives",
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
          label:
            locale === "es" ? "Algo más tranquilo" : "Something more chill",
          prompt:
            locale === "es"
              ? "algo más tranquilo y relajado"
              : "something more chill and relaxed",
          icon: "moon",
          type: "broader",
        });
      }
      if (isChill) {
        suggestions.push({
          id: "more-energy",
          label: locale === "es" ? "Más energía" : "Higher energy",
          prompt:
            locale === "es"
              ? "algo con más energía y movimiento"
              : "something with more energy and dancing",
          icon: "sparkles",
          type: "broader",
        });
      }

      // Neighborhood refinement
      if (event.venue_neighborhood) {
        suggestions.push({
          id: "different-area",
          label: locale === "es" ? "Otra zona" : "Different area",
          prompt:
            locale === "es"
              ? `algo similar pero no en ${event.venue_neighborhood}`
              : `something similar but not in ${event.venue_neighborhood}`,
          icon: "map-pin",
          type: "neighborhood",
        });
      }

      // Price refinement
      if (event.price && event.price > 5000) {
        suggestions.push({
          id: "more-budget",
          label: locale === "es" ? "Más económico" : "More budget-friendly",
          prompt:
            locale === "es"
              ? "algo más económico"
              : "something more affordable",
          icon: "ticket",
          type: "price",
        });
      } else if (event.is_free) {
        suggestions.push({
          id: "more-upscale",
          label: locale === "es" ? "Con entrada" : "Paid options too",
          prompt:
            locale === "es"
              ? "algo similar con entrada paga"
              : "something similar including paid events",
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
          label: locale === "es" ? "Esta noche" : "Tonight",
          prompt: locale === "es" ? "esta noche" : "tonight",
          icon: "moon",
          type: "time",
        });
        suggestions.push({
          id: "weekend",
          label: locale === "es" ? "Este finde" : "This weekend",
          prompt: locale === "es" ? "este fin de semana" : "this weekend",
          icon: "calendar",
          type: "time",
        });
      }

      // Price suggestion (if results have paid events and not already filtering free)
      const hasPaidEvents = results.some((e) => !e.is_free);
      if (hasPaidEvents && !toolInput.isFree) {
        suggestions.push({
          id: "free",
          label: locale === "es" ? "Solo gratis" : "Free only",
          prompt: locale === "es" ? "solo gratis" : "free only",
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
          label:
            locale === "es" ? `En ${topNeighborhood}` : `In ${topNeighborhood}`,
          prompt:
            locale === "es" ? `en ${topNeighborhood}` : `in ${topNeighborhood}`,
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
        label: locale === "es" ? "En cualquier barrio" : "Any neighborhood",
        prompt:
          locale === "es"
            ? "lo mismo pero en cualquier barrio"
            : "same search in any neighborhood",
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
        label: locale === "es" ? "Ver toda la semana" : "Expand to this week",
        prompt:
          locale === "es"
            ? "ampliá la búsqueda a toda esta semana"
            : "expand this search to the whole week",
        icon: "calendar",
        type: "time",
      });
    } else if (toolInput.timeFilter === "weekend") {
      suggestions.push({
        id: "relax-time-week",
        label: locale === "es" ? "Ver toda la semana" : "Expand to this week",
        prompt:
          locale === "es"
            ? "ampliá la búsqueda a toda esta semana"
            : "expand this search to the whole week",
        icon: "calendar",
        type: "time",
      });
    }

    if (toolInput.isFree) {
      suggestions.push({
        id: "relax-free",
        label: locale === "es" ? "Incluir con entrada" : "Include paid events",
        prompt:
          locale === "es"
            ? "lo mismo pero incluyendo eventos pagos"
            : "same search including paid events",
        icon: "ticket",
        type: "price",
      });
    }

    // In-scope general escape hatches to fill remaining slots (max 4).
    const fallbacks: RefinementSuggestion[] = [
      {
        id: "tonight",
        label: locale === "es" ? "¿Qué hay esta noche?" : "What's tonight?",
        prompt:
          locale === "es" ? "qué hay esta noche" : "what's happening tonight",
        icon: "moon",
        type: "broader",
      },
      {
        id: "browse-all",
        label: locale === "es" ? "Esta semana" : "This week",
        prompt: locale === "es" ? "eventos esta semana" : "events this week",
        icon: "calendar",
        type: "broader",
      },
      {
        id: "category-music",
        label: locale === "es" ? "Música en vivo" : "Live music",
        prompt:
          locale === "es"
            ? "música en vivo esta semana"
            : "live music this week",
        icon: "sparkles",
        type: "category",
      },
      {
        id: "category-theater",
        label: locale === "es" ? "Teatro" : "Theater",
        prompt: locale === "es" ? "teatro esta semana" : "theater this week",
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
