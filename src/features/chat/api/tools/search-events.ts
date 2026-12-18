/**
 * search_events Tool
 *
 * The main event search tool with semantic and filter-based search.
 * Supports natural language queries, time filters, categories, neighborhoods,
 * venues, and price filters. Raw input is canonicalized into a structured
 * intent (must = non-negotiable SQL filters, semanticQuery = retrieval text).
 */

import { Schema } from "effect";

import { isPublicLocation } from "#shared/domain/public-location.ts";
import {
  readConfirmedEventBackgrounds,
  toEventBackgroundContext,
} from "#shared/lib/background/store.server.ts";
import {
  searchEventsWithFilters,
  countEventsWithFilters,
  getFurthestEventDate,
  hybridEventSearch,
  getEventsHappeningNow,
} from "#shared/lib/db/client.server.ts";
import { currentRequestD1 } from "#shared/lib/db/request-bindings.server.ts";
import { logger } from "#shared/lib/logger.ts";
import { rerankEvents, type RerankMeta } from "#shared/lib/search/rerank.ts";
import { CATEGORIES, type EventFilters } from "#shared/lib/types.ts";

import {
  canonicalizeSearchIntent,
  applyPreferAvoid,
  mapAvoidGenres,
  type EventSearchMust,
} from "./search-intent.ts";
import { SEARCH_TIME_FILTERS, resolveToday } from "./search-query-rules.ts";
import { surpriseRank, applyDiversity } from "./search-ranking.ts";
import {
  searchRetryBoundary,
  widenedSearchConstraints,
  rejectedSearchRetry,
  type SearchRetryBoundary,
} from "./search-retry.ts";
import { defineTool } from "./types.ts";
import {
  getNowInBA,
  ensureChatEventPayloads,
  formatEventsToolResult,
} from "./utils.ts";

// Display vs. candidate limits. The display limit is how many events the user
// asked to see (clamped to 1..5). Candidate limit is how many the retrieval
// layer fetches before ranking/slicing down to what we display. Fetching fifty
// candidates then taking the top-displayLimit by vector order is better than
// asking the RPC for a single row (Phase 1).
export const DISPLAY_LIMIT_DEFAULT = 1;
export const DISPLAY_LIMIT_MAX = 5;
export const CANDIDATE_LIMIT = 50;

function filterNamedGenre<T extends { facets?: { genres?: string[] } }>(
  candidates: T[],
  genre: string | undefined
): { candidates: T[]; mismatch: boolean } {
  if (!genre) return { candidates, mismatch: false };
  const filtered = candidates.filter((event) =>
    event.facets?.genres?.includes(genre)
  );
  return filtered.length > 0
    ? { candidates: filtered, mismatch: false }
    : { candidates, mismatch: true };
}

const TIME_FILTER_DESCRIPTION =
  "Today includes ongoing timed events, all-day and time-TBA events on the current Buenos Aires date, and timed events starting before the night ends at 06:00. Use today for “what’s on today?” or “¿qué hay hoy?”; use now only for events already happening (“right now”, “ahora”, “en este momento”). Tonight means this evening. Tomorrow means the next day, weekend means Saturday/Sunday, week means the next 7 days (not weekdays only), and future is unbounded.";

// ============================================================================
// INPUT SCHEMA
// ============================================================================

export const searchEventsInputSchema = Schema.Struct({
  query: Schema.optionalKey(
    Schema.String.annotate({
      description:
        'Natural language search query for semantic matching. Use for descriptive/vibe text, and for named days / weekday-only asks ("Saturday", "Monday or Tuesday", "during the week", "on weekdays") which the tool resolves to Buenos Aires date windows. Put other resolvable specifics in their own fields: "free"/"gratis" → isFree, named neighborhoods → neighborhoods, a named venue → venueName, explicit calendar dates → dateFrom/dateTo, exclusions ("except techno") → avoid.',
    })
  ),
  categories: Schema.optionalKey(
    Schema.mutable(Schema.Array(Schema.String)).annotate({
      description: `Event categories to filter by. Options: ${CATEGORIES.join(", ")}`,
    })
  ),
  neighborhoods: Schema.optionalKey(
    Schema.mutable(Schema.Array(Schema.String)).annotate({
      description:
        'Buenos Aires neighborhoods to filter by (canonical names, or aliases like "Palermo Soho"). Multiple allowed.',
    })
  ),
  includeNearby: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        'Set true ONLY when the user asks for events "near", "around", "nearby", "cerca de", or "por la zona de" a neighborhood (or asks for similar events nearby). Expands the requested neighborhood(s) to include official bordering Buenos Aires barrios. Omit or set false when the user asks strictly for a specific barrio.',
    })
  ),
  venueName: Schema.optionalKey(
    Schema.String.annotate({
      description:
        'A named venue / venue alias to search for (e.g. "Niceto"). Resolves to venue ids via venue lookup.',
    })
  ),
  venueIds: Schema.optionalKey(
    Schema.mutable(Schema.Array(Schema.String)).annotate({
      description: "Explicit venue database ids to filter by.",
    })
  ),
  dateFrom: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "Earliest start date/datetime (ISO) to include events from. Use for explicit calendar dates and ranges the user names.",
    })
  ),
  dateTo: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "Latest start date/datetime (ISO) to include events up to. Use for explicit calendar dates and ranges the user names.",
    })
  ),
  isFree: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "Set true for free events, false to exclude free events; omit for either",
    })
  ),
  maxPrice: Schema.optionalKey(
    Schema.Finite.annotate({ description: "Maximum price in ARS" })
  ),
  minAge: Schema.optionalKey(
    Schema.Finite.annotate({
      description:
        "The attendee's age (0-99). Filters out events with a higher minimum-age restriction — e.g. set to 18 to exclude events requiring guests over 18. Set this when the user gives an age or asks for events they can attend given their age.",
    })
  ),
  timeFilter: Schema.optionalKey(
    Schema.Literals(SEARCH_TIME_FILTERS).annotate({
      description: TIME_FILTER_DESCRIPTION,
    })
  ),
  avoid: Schema.optionalKey(
    Schema.mutable(Schema.Array(Schema.String)).annotate({
      description:
        'Free-text exclusions — things the user explicitly does NOT want (e.g. ["techno"]). Do not search for excluded genres.',
    })
  ),
  objective: Schema.optionalKey(
    Schema.Literals(["search", "surprise"]).annotate({
      description:
        'Set to "surprise" for a decisive pick when the user says "surprise me" / "pick for me" — returns one event chosen for quality and near-term timing (not "the soonest"), with no query or hard filters required. Defaults to a derived objective when omitted.',
    })
  ),
  limit: Schema.optionalKey(
    Schema.Finite.annotate({
      description: `Maximum number of events to return and display (1-5). Use this to match the user's request - e.g., if they ask for "top 3 events", set limit to 3.`,
    })
  ),
});

export type SearchEventsInput = typeof searchEventsInputSchema.Type;

// ============================================================================
// TOOL DEFINITION
// ============================================================================

export const searchEventsTool = defineTool({
  name: "search_events",

  description: `Search for events in Buenos Aires using semantic search and/or filters.
Use the 'query' parameter for natural language descriptive or vibe text (e.g., "romantic jazz night", "underground techno party", "chill outdoor activities"), plus named days and weekday-only asks ("Saturday", "Monday or Tuesday", "during the week", "on weekdays") which the tool resolves to Buenos Aires date windows.
Put resolvable specifics in dedicated fields instead of query text: free shows in isFree, named neighborhoods in neighborhoods, a named venue in venueName, explicit calendar dates/ranges in dateFrom/dateTo, and exclusions ("except techno") in avoid.
Use other parameters for specific requirements. Combine both for best results.
For "what's on today?" / "¿qué hay hoy?" use timeFilter "today", never "now". Use "tonight" for this evening and "now" only for "right now" / "ahora" / "en este momento".
For asks about events further ahead — "furthest", "next month", "anything in the future" — use timeFilter "future" (unbounded). timeFilter "week" means the next 7 days ("this week", "the coming week") — never weekday-only asks ("during the week", "on weekdays").
The result includes coverage metadata: the window you searched, total matches, and the furthest event date on record. Never claim there are no events past the window you actually searched.`,

  inputSchema: searchEventsInputSchema,

  anthropicSchema: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description: `Natural language search query for semantic matching. Use for descriptive/vibe text, and for named days / weekday-only asks ("Saturday", "Monday or Tuesday", "during the week", "on weekdays") which the tool resolves to Buenos Aires date windows. Put other resolvable specifics in their own fields: "free"/"gratis" → isFree, named neighborhoods → neighborhoods, a named venue → venueName, explicit calendar dates → dateFrom/dateTo, exclusions ("except techno") → avoid.`,
      },
      categories: {
        type: "array",
        items: { type: "string" },
        description: `Event categories to filter by. Options: ${CATEGORIES.join(", ")}`,
      },
      neighborhoods: {
        type: "array",
        items: { type: "string" },
        description:
          'Buenos Aires neighborhoods to filter by (canonical names, or aliases like "Palermo Soho"). Multiple allowed.',
      },
      includeNearby: {
        type: "boolean",
        description:
          'Set true ONLY when the user asks for events "near", "around", "nearby", "cerca de", or "por la zona de" a neighborhood. Expands the requested neighborhood(s) to include official bordering Buenos Aires barrios.',
      },
      venueName: {
        type: "string",
        description:
          'A named venue / venue alias to search for (e.g. "Niceto"). Resolves to venue ids via venue lookup.',
      },
      venueIds: {
        type: "array",
        items: { type: "string" },
        description: "Explicit venue database ids to filter by.",
      },
      dateFrom: {
        type: "string",
        description:
          "Earliest start date/datetime (ISO) to include events from. Use for explicit calendar dates and ranges the user names.",
      },
      dateTo: {
        type: "string",
        description:
          "Latest start date/datetime (ISO) to include events up to. Use for explicit calendar dates and ranges the user names.",
      },
      isFree: {
        type: "boolean",
        description:
          "Set true for free events, false to exclude free events; omit for either",
      },
      maxPrice: {
        type: "number",
        description: "Maximum price in ARS",
      },
      minAge: {
        type: "number",
        description:
          "The attendee's age (0-99). Filters out events with a higher minimum-age restriction.",
      },
      timeFilter: {
        type: "string",
        enum: [...SEARCH_TIME_FILTERS],
        description: TIME_FILTER_DESCRIPTION,
      },
      avoid: {
        type: "array",
        items: { type: "string" },
        description: `Free-text exclusions — things the user explicitly does NOT want (e.g. ["techno"]).`,
      },
      objective: {
        type: "string",
        enum: ["search", "surprise"],
        description:
          'Set to "surprise" for a decisive single pick when the user says "surprise me" / "pick for me".',
      },
      limit: {
        type: "number",
        description:
          'Maximum number of events to return and display (1-5). Use this to match the user\'s request - e.g., if they ask for "top 3 events", set limit to 3.',
      },
    },
  },

  requiresAuth: false,

  execute: async (input, context) => {
    const searchStartedAt = performance.now();
    let retryBoundary: SearchRetryBoundary | undefined;
    try {
      // Canonicalize raw input into a structured intent. The must constraints
      // become hard SQL filters; the leftover semanticQuery drives retrieval.
      // Venue resolution is async (DB lookup).
      const timeFilter = resolveToday(input.query ?? "", input.timeFilter);
      if (timeFilter !== input.timeFilter) {
        const { timeFilter: _tf, ...restInput } = input;
        input =
          timeFilter !== undefined ? { ...restInput, timeFilter } : restInput;
      }
      const searchAnchor = context.searchAnchor ?? new Date().toISOString();
      const intent = await canonicalizeSearchIntent(
        input,
        getNowInBA(new Date(searchAnchor)),
        context.abortSignal
      );
      retryBoundary = searchRetryBoundary(intent, input);
      const widened = widenedSearchConstraints(
        context.searchRetryBoundary,
        retryBoundary
      );
      if (widened.length) return rejectedSearchRetry(widened);
      // must -> hard filters, plus avoid genres as hard facet excludes.
      const filters = applyPreferAvoid(intent);
      const excludedIds = new Set<string>();
      if (context.excludeShownEvents && context.shownEventIds?.size) {
        for (const id of context.shownEventIds) excludedIds.add(id);
      }
      if (context.excludeEventIds?.size) {
        for (const id of context.excludeEventIds) excludedIds.add(id);
      }
      if (excludedIds.size > 0) filters.excludeEventIds = [...excludedIds];
      // Multi-weekday asks carry disjoint per-day windows (never a spanning
      // hull — a continuous range would admit unrequested weekdays). Each is
      // retrieved separately and unioned before the single rerank pass.
      const weekdayWindows = intent.must.weekdayWindows;
      // Disjoint windows are surfaced verbatim in coverage; the scalar
      // searchedFrom/searchedTo stay null there so a hull never pretends the
      // gaps between days were searched.
      const searchedWindows =
        weekdayWindows?.map((window) => ({
          searchedFrom: window.startsAfter,
          searchedTo: window.startsBefore,
        })) ?? null;
      const displayLimit = intent.displayLimit;
      const query = intent.semanticQuery;
      const objective = intent.objective;
      const namedGenre =
        intent.queryGenres?.length === 1 ? intent.queryGenres[0] : undefined;
      let genreMismatch: string | undefined;

      // Keep non-genre avoids as soft reranker context; genre avoids are already
      // hard filters and should not be duplicated there.
      const rerankAvoid = (input.avoid ?? []).filter(
        (term) => mapAvoidGenres([term]).length === 0
      );

      logger.debug("[search_events] Search parameters", {
        timeFilter: input.timeFilter,
        startsAfter: filters.startsAfter,
        startsBefore: filters.startsBefore,
        excludedEventCount: filters.excludeEventIds?.length ?? 0,
        hasQuery: !!query,
        displayLimit,
        currentTime: searchAnchor,
      });

      // Unknown venue: user named a venue that resolved to zero venues. Do not
      // silently drop the constraint — report success with zero events and a
      // note so the model can correct the name.
      if (
        input.venueName &&
        (!intent.must.venueIds || intent.must.venueIds.length === 0)
      ) {
        const maxEventDate = await getFurthestEventDate(context.abortSignal);
        const formatted = JSON.stringify({
          count: 0,
          events: [],
          note: `unknown venue: ${input.venueName}`,
        });
        return {
          success: true,
          searchRetryBoundary: retryBoundary,
          searchAnchor,
          events: [],
          formatted,
          metadata: {
            resultCount: 0,
            hasQuery: !!query,
            hasFilters: true,
            searchMode: "filter_only",
            displayLimit: intent.displayLimit,
            eventIds: [],
            zeroResults: true,
            coverage: {
              searchedFrom: searchedWindows
                ? null
                : (filters.startsAfter ?? null),
              searchedTo: searchedWindows
                ? null
                : (filters.startsBefore ?? null),
              searchedWindows,
              totalMatches: 0,
              returned: 0,
              maxEventDate,
            },
            toolInput: input,
          },
        };
      }

      const retrieveCandidates = () => {
        if (input.timeFilter === "now")
          return getEventsHappeningNow(context.abortSignal);
        if (objective === "surprise")
          return searchEventsWithFilters(
            filters,
            CANDIDATE_LIMIT,
            context.abortSignal
          );
        const retrieve = query
          ? (f: EventFilters) =>
              hybridEventSearch(query, f, CANDIDATE_LIMIT, context.abortSignal)
          : (f: EventFilters) =>
              searchEventsWithFilters(f, CANDIDATE_LIMIT, context.abortSignal);
        return weekdayWindows
          ? fetchAcrossWeekdayWindows(weekdayWindows, filters, retrieve)
          : retrieve(filters);
      };
      const rankCandidates = async () => {
        const candidates = await retrieveCandidates();
        let results;
        // The retrieval mode, reported in metadata/telemetry.
        let searchMode: "semantic" | "filter_only" | "now" | "surprise" =
          "filter_only";
        // Hosted rerank diagnostics, reported in metadata/telemetry.
        let rerankMeta: RerankMeta | null = null;

        // Coverage bookkeeping: how many events actually match the window (vs.
        // how many were returned), and how far the calendar truly reaches.
        let totalMatches = 0;
        let eligible = candidates;

        if (input.timeFilter === "now") {
          // "Now" can't be expressed as a starts_at range - it means events that
          // already started and haven't ended. Fetch those, then apply the
          // remaining `must` filters in memory.
          searchMode = "now";
          let nowEvents = candidates;
          // A dateFrom/dateTo window on the now-path applies as hard bounds on
          // starts_at (canonicalize set them even though 'now' alone sets no
          // range). An empty intersection → zero events, and we must not widen.
          if (filters.startsAfter || filters.startsBefore) {
            // Parse with Date so ISO format variants still compare correctly
            // (raw string comparison would break on offset/fractional variants).
            const after = filters.startsAfter
              ? new Date(filters.startsAfter).getTime()
              : null;
            const before = filters.startsBefore
              ? new Date(filters.startsBefore).getTime()
              : null;
            nowEvents = nowEvents.filter((e) => {
              const start = new Date(e.starts_at).getTime();
              if (after !== null && start < after) return false;
              if (before !== null && start > before) return false;
              return true;
            });
          }
          if (filters.categories?.length) {
            nowEvents = nowEvents.filter((e) =>
              filters.categories!.some((c) => e.categories.includes(c))
            );
          }
          if (filters.neighborhoods?.length) {
            nowEvents = nowEvents.filter(
              (e) =>
                isPublicLocation(e) &&
                !!e.venue_neighborhood &&
                filters.neighborhoods!.includes(e.venue_neighborhood)
            );
          }
          if (filters.venueIds?.length) {
            nowEvents = nowEvents.filter(
              (e) =>
                isPublicLocation(e) &&
                !!e.venue_id &&
                filters.venueIds!.includes(e.venue_id)
            );
          }
          if (filters.isFree !== undefined) {
            nowEvents = nowEvents.filter((e) => e.is_free === filters.isFree);
          }
          if (filters.maxPrice !== undefined) {
            nowEvents = nowEvents.filter(
              (e) => (e.price ?? 0) <= filters.maxPrice!
            );
          }
          if (filters.minAge !== undefined) {
            nowEvents = nowEvents.filter(
              (e) => e.min_age == null || e.min_age <= filters.minAge!
            );
          }
          if (filters.avoidGenres?.length) {
            nowEvents = nowEvents.filter((e) => {
              if (!e.facets?.genres?.length) return true;
              return !e.facets.genres.some((g) =>
                filters.avoidGenres!.includes(g)
              );
            });
          }
          if (filters.excludeEventIds?.length) {
            const excludedIds = new Set(filters.excludeEventIds);
            nowEvents = nowEvents.filter((e) => !excludedIds.has(e.id));
          }
          if (context.excludeShownEvents)
            nowEvents = nowEvents.filter(
              (e) => !context.shownEventIds?.has(e.id)
            );
          totalMatches = nowEvents.length;
          const genreResult = filterNamedGenre(nowEvents, namedGenre);
          nowEvents = eligible = genreResult.candidates;
          if (genreResult.mismatch) genreMismatch = namedGenre;
          if (objective === "surprise") {
            searchMode = "surprise";
            // Surprise is always exactly one pick, ignoring displayLimit.
            results = surpriseRank(nowEvents, getNowInBA().getTime()).slice(
              0,
              1
            );
          } else {
            // The happening-now list is reranked by the hosted reranker (input
            // order = chronological RPC order = baseRank), then gets the same
            // diversity pass as other lists before slicing to the display limit.
            // A pure "what's happening now" with no query/prefer/avoid no-ops.
            const { ordered: reranked, meta } = await rerankEvents(
              nowEvents,
              {
                semanticQuery: query,
                prefer: intent.prefer,
                avoid: rerankAvoid,
              },
              context.abortSignal
            );
            rerankMeta = meta;
            results =
              displayLimit > 1
                ? applyDiversity(reranked, displayLimit)
                : reranked.slice(0, displayLimit);
          }
        } else {
          // oxlint-disable-next-line no-lonely-if -- distinct fallback branch for clarity
          if (objective === "surprise") {
            // Surprise: no query, no hard must. Rank the filtered upcoming set by
            // quality + near-term decay (NOT chronological "soonest"), return one.
            searchMode = "surprise";
            const rankStartedAt = performance.now();
            const ranked = surpriseRank(candidates, getNowInBA().getTime());
            // Surprise always returns exactly 1, ignoring displayLimit.
            results = ranked.slice(0, 1);
            logger.debug("[search_events] Using surprise ranking", {
              candidates: candidates.length,
              rankMs: Math.round(performance.now() - rankStartedAt),
            });
          } else if (query) {
            searchMode = "semantic";
            logger.debug("[search_events] Using hybrid search");
            // Retrieve CANDIDATE_LIMIT nearest vector neighbors, then rerank
            // them with the hosted reranker (input order = fused retrieval order
            // = baseRank) before the diversity pass. Ranking only — never drops
            // events, and never applies to the surprise path.
            const genreResult = filterNamedGenre(candidates, namedGenre);
            eligible = genreResult.candidates;
            if (genreResult.mismatch) genreMismatch = namedGenre;
            const { ordered: reranked, meta } = await rerankEvents(
              genreResult.candidates,
              {
                semanticQuery: query,
                prefer: intent.prefer,
                avoid: rerankAvoid,
              },
              context.abortSignal
            );
            rerankMeta = meta;
            results =
              displayLimit > 1
                ? applyDiversity(reranked, displayLimit)
                : reranked.slice(0, displayLimit);
          } else {
            // No semantic text left after canonicalize — filter-only search
            // (chronological), reranked by the hosted reranker when a non-empty
            // prefer gives it signal (e.g. "jazz tonight"), then list diversity
            // applied when displaying >1. Nothing subjective → no-op, stays
            // chronological.
            logger.debug("[search_events] Using filter-only search");
            const genreResult = filterNamedGenre(candidates, namedGenre);
            eligible = genreResult.candidates;
            if (genreResult.mismatch) genreMismatch = namedGenre;
            const { ordered: reranked, meta } = await rerankEvents(
              eligible,
              {
                semanticQuery: query,
                prefer: intent.prefer,
                avoid: rerankAvoid,
              },
              context.abortSignal
            );
            rerankMeta = meta;
            results =
              displayLimit > 1
                ? applyDiversity(reranked, displayLimit)
                : reranked.slice(0, displayLimit);
          }
        }
        return { results, totalMatches, searchMode, rerankMeta, eligible };
      };
      const [ranked, coverageCount, maxEventDate] = await Promise.all([
        rankCandidates(),
        input.timeFilter === "now"
          ? Promise.resolve(0)
          : weekdayWindows
            ? Promise.all(
                weekdayWindows.map((w) =>
                  countEventsWithFilters(
                    {
                      ...filters,
                      startsAfter: w.startsAfter,
                      startsBefore: w.startsBefore,
                    },
                    context.abortSignal
                  )
                )
              ).then((counts) => counts.reduce((sum, n) => sum + n, 0))
            : countEventsWithFilters(filters, context.abortSignal),
        getFurthestEventDate(context.abortSignal),
      ]);

      const { results, searchMode, rerankMeta } = ranked;
      const totalMatches =
        input.timeFilter === "now" ? ranked.totalMatches : coverageCount;

      const durationMs = Math.round(performance.now() - searchStartedAt);

      logger.info("[search_events] Search completed", {
        resultCount: results.length,
        totalMatches,
        hasQuery: !!query,
        searchMode,
        durationMs,
        maxEventDate,
      });

      if (rerankMeta) {
        logger.info("[search_events] Rerank", {
          status: rerankMeta.status,
          model: rerankMeta.model,
          latencyMs: rerankMeta.latencyMs,
          totalTokens: rerankMeta.totalTokens,
          displayed:
            rerankMeta.status === "applied"
              ? results.map((e) => {
                  const r = rerankMeta.ranks?.get(e.id);
                  return r
                    ? {
                        baseRank: r.baseRank,
                        rerankerRank: r.rerankerRank,
                        finalRank: r.finalRank,
                      }
                    : null;
                })
              : undefined,
        });
      }

      const db = currentRequestD1();
      const bgMap =
        db && results.length > 0
          ? await readConfirmedEventBackgrounds(
              db,
              results.map((e) => e.id)
            )
          : null;
      const payloads = ensureChatEventPayloads(results).map((payload) => {
        if (!isPublicLocation(payload)) return payload;
        const bg = bgMap?.get(payload.id);
        const background = bg ? toEventBackgroundContext(bg) : null;
        return background ? { ...payload, background } : payload;
      });

      const formatted = formatEventsToolResult(results);

      return {
        success: true,
        searchRetryBoundary: retryBoundary,
        searchAnchor,
        events: payloads,
        formatted,
        metadata: {
          resultCount: results.length,
          // Coverage counts hard-filter catalog rows, not necessarily relevant matches.
          // Chips use the eligible candidate set instead.
          totalMatches: ranked.eligible.length,
          previouslyShownMatches: ranked.eligible.filter((event) =>
            context.shownEventIds?.has(event.id)
          ).length,
          hasQuery: !!query,
          hasFilters: hasMustConstraints(intent.must),
          searchMode,
          displayLimit: intent.displayLimit,
          eventIds: results.map((e) => e.id),
          zeroResults: results.length === 0,
          ...(rerankMeta ? { rerank: rerankMeta.status } : {}),
          durationMs,
          // Coverage metadata: what window was searched, how many matched, and
          // the true furthest event date. The model must never claim a ceiling
          // beyond this — if it only searched a narrow window, coverage makes
          // that explicit so it says "I only searched up to X" instead of
          // "there are no events past X".
          coverage: {
            searchedFrom: searchedWindows
              ? null
              : (filters.startsAfter ?? null),
            searchedTo: searchedWindows ? null : (filters.startsBefore ?? null),
            searchedWindows,
            totalMatches,
            returned: results.length,
            maxEventDate,
          },
          // Include input for refinement suggestion generation
          toolInput: intent.must.venueIds?.length
            ? { ...input, venueIds: intent.must.venueIds }
            : input,
          ...(genreMismatch ? { genreMismatch } : {}),
        },
      };
    } catch (error) {
      context.abortSignal?.throwIfAborted();
      logger.error("[search_events] Search failed", { error: String(error) });
      return {
        success: false,
        searchRetryBoundary: retryBoundary,
        formatted: JSON.stringify({ error: "Failed to search for events" }),
        error: "execution_error",
      };
    }
  },
});

// Whether the canonicalized intent carries any non-time must constraint
// (used for the telemetry `hasFilters` flag).
function hasMustConstraints(must: EventSearchMust): boolean {
  return !!(
    must &&
    ((must.neighborhoodIds && must.neighborhoodIds.length > 0) ||
      (must.venueIds && must.venueIds.length > 0) ||
      (must.categories && must.categories.length > 0) ||
      !!must.startsAfter ||
      !!must.startsBefore ||
      !!(must.weekdayWindows && must.weekdayWindows.length > 0) ||
      must.isFree !== undefined ||
      must.maxPrice !== undefined ||
      must.attendeeAge !== undefined)
  );
}

/**
 * Run `fetch` once per weekday window and union the results by event id,
 * round-robin across windows so no single day starves the others. Disjoint
 * windows are queried separately because a continuous hull would admit
 * unrequested weekdays. Each per-window fetch already limits to
 * CANDIDATE_LIMIT; the global cap here bounds the merged union to the same
 * limit regardless of window count.
 */
export async function fetchAcrossWeekdayWindows<T extends { id: string }>(
  windows: Array<{ startsAfter: string; startsBefore: string }>,
  filters: EventFilters,
  fetch: (filters: EventFilters) => Promise<T[]>
): Promise<T[]> {
  const batches = await Promise.all(
    windows.map((window) =>
      fetch({
        ...filters,
        startsAfter: window.startsAfter,
        startsBefore: window.startsBefore,
      })
    )
  );
  const seen = new Set<string>();
  const merged: T[] = [];
  const longest = batches.reduce(
    (max, rows) => (rows.length > max ? rows.length : max),
    0
  );
  // Round-robin: take index i from every window before advancing to i+1. An
  // exhausted window yields its slot to the others (fair fallback), and the
  // global cap bounds the union.
  for (let i = 0; i < longest && merged.length < CANDIDATE_LIMIT; i++) {
    for (const rows of batches) {
      if (merged.length >= CANDIDATE_LIMIT) break;
      const row = rows[i];
      if (row !== undefined && !seen.has(row.id)) {
        seen.add(row.id);
        merged.push(row);
      }
    }
  }
  return merged;
}
