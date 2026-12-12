/**
 * Core Luma Import Logic
 *
 * HTTP-independent logic for importing Luma events.
 * Called by the jobs Worker's daily scrape Workflow.
 *
 * Note: Luma shows all upcoming events on their Buenos Aires page.
 * We import all visible events (no date range filter per user request).
 */
import { Effect } from "effect";

import { buildDescriptionPresentationFields } from "#features/events/lib/description-presentation.server.ts";
import {
  embedEventWithDocument,
  CURRENT_EMBEDDING_VERSION,
} from "#shared/lib/ai/embeddings.ts";
import { hasRefusedPublisherSearchInput } from "#shared/lib/db/publisher-field-authority.ts";
import type { EventInsert, ImportBlocklistEntry } from "#shared/lib/types.ts";

import {
  checkDuplicateEventsWithDataEffect,
  type ExistingEventData,
} from "../api/duplicate-detection.ts";
import { categorizeEventsBatchWithStats } from "../scrapers/ai-categorizer.ts";
import { fetchLumaEvents } from "../scrapers/luma/api.ts";
import {
  transformLumaEvent,
  extractVenueInfo,
} from "../scrapers/luma/transformer.ts";
import type { LumaEvent } from "../scrapers/luma/types.ts";
import { isBlockedByEntries } from "../scrapers/shared/blocklist-filter.ts";
import type { CatalogStore } from "./catalog-store.ts";
import { importTry, ImportOperationError } from "./effect-utils.ts";
import {
  catalogImportProvenance,
  type CatalogImportProvenance,
} from "./enrichment-provenance.ts";
import { delayEffect } from "./nominatim.ts";
import {
  classifyScraperUpdate,
  getChangedMutableFields,
  sourceDescriptionsChanged,
  type ScraperUpdateKind,
} from "./scraper-update.ts";
import {
  settleVenuesEffect,
  getVenueIdFromResults,
  type VenueSettlementInput,
} from "./venue-settlement.ts";

// ============================================================================
// TYPES
// ============================================================================

export interface LumaImportOptions {
  /** Skip duplicate checking (for testing) */
  skipDuplicateCheck?: boolean;
  /** Scrape run ID for audit trail */
  scrapeRunId?: string | null;
}

export interface LumaImportResult {
  catalogProvenance?: CatalogImportProvenance;
  // Scrape stats
  eventsFetched: number;
  eventsFiltered: number;

  // Import stats
  eventsInserted: number;
  eventsUpdated: number;
  eventsSkipped: number;

  // Venue stats
  venuesMatched: number;
  venuesAutoCreated: number;
  venuesQueuedReview: number;

  // Categorization stats
  categorizationSuccessful: number;
  categorizationFallback: number;
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Filter events by blocklist
 */
function filterBlockedEvents(
  events: LumaEvent[],
  blocklistEntries: ImportBlocklistEntry[]
): LumaEvent[] {
  return events.filter((event) => {
    const venueName = event.venue?.name || "";
    return !isBlockedByEntries(event.name, venueName, blocklistEntries);
  });
}

// ============================================================================
// MAIN IMPORT FUNCTION
// ============================================================================

/**
 * Process a full Luma import.
 *
 * Steps:
 * 1. Fetch all events from Luma Buenos Aires page
 * 2. Apply blocklist filter
 * 3. Settle venues (match, auto-create, or queue for review)
 * 4. Check for duplicates
 * 5. Categorize events with AI
 * 6. Generate embeddings
 * 7. Upsert events to database
 */
function lumaTry<A>(operation: string, run: () => PromiseLike<A>) {
  return importTry(operation, run);
}

function asLumaError(operation: string, error: unknown): ImportOperationError {
  if (error instanceof ImportOperationError) return error;
  return new ImportOperationError({
    operation,
    message: error instanceof Error ? error.message : String(error),
    cause: error,
  });
}

/** Effect-native Luma import coordinator. */
export function processLumaImportEffect(
  catalog: CatalogStore,
  options: LumaImportOptions = {}
): Effect.Effect<LumaImportResult, ImportOperationError> {
  return Effect.gen(function* () {
    console.log("[luma] Starting import (all visible events)");
    const result: LumaImportResult = {
      eventsFetched: 0,
      eventsFiltered: 0,
      eventsInserted: 0,
      eventsUpdated: 0,
      eventsSkipped: 0,
      venuesMatched: 0,
      venuesAutoCreated: 0,
      venuesQueuedReview: 0,
      categorizationSuccessful: 0,
      categorizationFallback: 0,
    };

    console.log("[luma] Fetching events from page...");
    const allEvents = yield* lumaTry("luma.fetch-events", () =>
      fetchLumaEvents()
    );
    result.catalogProvenance = catalogImportProvenance(
      new Date().toISOString()
    );
    result.eventsFetched = allEvents.length;
    console.log(`[luma] Fetched ${allEvents.length} events`);

    console.log("[luma] Filtering events...");
    const blocklistEntries = yield* lumaTry("luma.load-blocklist", () =>
      catalog.blocklistEntries("luma")
    );
    const filteredEvents = filterBlockedEvents(allEvents, blocklistEntries);
    result.eventsFiltered = filteredEvents.length;
    console.log(
      `[luma] Filtered to ${filteredEvents.length} events after blocklist`
    );
    if (filteredEvents.length === 0) return result;

    console.log("[luma] Settling venues...");
    // Hidden events have no venue (`lumaLocation`), so they never reach settlement.
    // One input per event; settlement dedupes by `venueSettlementKey` (name plus street and number).
    const venueInputs: VenueSettlementInput[] = filteredEvents
      .map(extractVenueInfo)
      .filter((info): info is NonNullable<typeof info> => info !== null)
      .map((info) => ({
        name: info.name,
        address: info.address,
        coordinates:
          info.latitude && info.longitude
            ? { lat: info.latitude, lng: info.longitude }
            : null,
      }));
    const { results: venueResults, stats: venueStats } =
      yield* settleVenuesEffect(catalog, venueInputs, {
        source: "luma",
        scrapeRunId: options.scrapeRunId,
      }).pipe(
        Effect.mapError((error) => asLumaError("luma.settle-venues", error))
      );
    result.venuesMatched = venueStats.matched;
    result.venuesAutoCreated = venueStats.autoCreated;
    result.venuesQueuedReview = venueStats.queuedReview;

    const externalIds = filteredEvents
      .map((e) => e.api_id)
      .filter((id): id is string => id !== null);
    const existingEventsMap = options.skipDuplicateCheck
      ? new Map<string, ExistingEventData>()
      : yield* checkDuplicateEventsWithDataEffect(
          externalIds,
          "luma",
          catalog
        ).pipe(
          Effect.mapError((error) => asLumaError("luma.duplicate-check", error))
        );

    console.log("[luma] Transforming events...");
    const eventsToProcess: Array<{
      event: LumaEvent;
      transformed: EventInsert;
      existing?: ExistingEventData | undefined;
      updateKind?: ScraperUpdateKind | undefined;
    }> = [];
    for (const event of filteredEvents) {
      const venueName = event.venue?.name || null;
      const venueId = getVenueIdFromResults(
        venueResults,
        venueName,
        extractVenueInfo(event)?.address
      );
      const transformed = transformLumaEvent(event, venueId);
      const existing = existingEventsMap.get(event.api_id);
      if (existing) {
        transformed.description_es = existing.description_es;
        transformed.description_en = existing.description_en;
        transformed.categories = existing.categories;
        transformed.facets = existing.facets;
      }
      eventsToProcess.push({
        event,
        transformed,
        existing,
        updateKind: existing
          ? classifyScraperUpdate(
              transformed,
              existing,
              CURRENT_EMBEDDING_VERSION
            )
          : undefined,
      });
    }

    console.log("[luma] Categorizing events...");
    const { categories, stats: catStats } = yield* lumaTry(
      "luma.categorize",
      () =>
        categorizeEventsBatchWithStats(
          eventsToProcess
            .filter((e) => !e.existing)
            .map((e) => ({
              name: e.transformed.name,
              description: e.transformed.description_es,
            })),
          100
        )
    );
    result.categorizationSuccessful = catStats.successful;
    result.categorizationFallback = catStats.fallback;
    const newEvents = eventsToProcess.filter((e) => !e.existing);
    for (let i = 0; i < newEvents.length; i++)
      newEvents[i].transformed.categories = [categories[i]];

    console.log("[luma] Generating embeddings and upserting events...");
    yield* Effect.forEach(
      eventsToProcess,
      ({ event, transformed, existing, updateKind }) => {
        const itemProgram = Effect.gen(function* () {
          if (existing && updateKind === "unchanged") return;
          if (existing && updateKind === "mutable-only") {
            const write = yield* lumaTry("luma.update-mutable", () =>
              catalog
                .updateEvent(
                  existing.id,
                  getChangedMutableFields(transformed, existing)
                )
                .catch((error: Error) => error)
            );
            if (write instanceof Error) {
              console.error(`[luma] Failed to update event: ${write.message}`);
              result.eventsSkipped++;
            } else if (write.applied.length) {
              result.eventsUpdated++;
            }
            return;
          }

          // Drain both provider calls on failure before advancing the rate-limited item loop.
          const [presentationResult, embeddingResult] = yield* Effect.all(
            [
              !existing || sourceDescriptionsChanged(transformed, existing)
                ? lumaTry("luma.presentation-fields", () =>
                    buildDescriptionPresentationFields({
                      description_es: transformed.description_es,
                      description_en: transformed.description_en,
                    })
                  )
                : Effect.succeed({}),
              hasRefusedPublisherSearchInput(
                existing && { ...existing },
                transformed
              )
                ? Effect.succeed(null)
                : lumaTry("luma.embed", () =>
                    embedEventWithDocument({
                      name: transformed.name,
                      description_es: transformed.description_es,
                      description_en: transformed.description_en,
                      categories: transformed.categories,
                      price: transformed.price,
                      is_free: transformed.is_free,
                      facets: transformed.facets,
                      venue_name: event.venue?.name ?? null,
                      venue_neighborhood: event.venue?.city ?? null,
                    })
                  ),
            ],
            { concurrency: 2, mode: "result" }
          );
          const presentationFields =
            yield* Effect.fromResult(presentationResult);
          const indexed = yield* Effect.fromResult(embeddingResult);
          const indexFields = indexed
            ? {
                embedding: indexed.embedding,
                search_document: indexed.searchDocument,
                embedding_version: CURRENT_EMBEDDING_VERSION,
              }
            : {};
          const eventWithEmbedding = {
            ...transformed,
            ...presentationFields,
            ...indexFields,
            enrichment_status: "pending" as const,
          };

          if (existing) {
            const write = yield* lumaTry("luma.update-event", () =>
              catalog
                .updateEvent(existing.id, {
                  name: eventWithEmbedding.name,
                  description_es: eventWithEmbedding.description_es,
                  description_en: eventWithEmbedding.description_en,
                  ...presentationFields,
                  categories: eventWithEmbedding.categories,
                  price: eventWithEmbedding.price,
                  is_free: eventWithEmbedding.is_free,
                  ...indexFields,
                  ...getChangedMutableFields(eventWithEmbedding, existing),
                })
                .catch((error: Error) => error)
            );
            if (write instanceof Error) {
              console.error(`[luma] Failed to update event: ${write.message}`);
              result.eventsSkipped++;
            } else if (write.applied.length) {
              result.eventsUpdated++;
            }
          } else {
            const error = yield* lumaTry("luma.insert-event", () =>
              catalog.insertEvent(eventWithEmbedding).then(
                () => null,
                (error: Error) => error
              )
            );
            if (error) {
              console.error(`[luma] Failed to insert event: ${error.message}`);
              result.eventsSkipped++;
            } else {
              result.eventsInserted++;
            }
          }
          yield* delayEffect(100).pipe(
            Effect.mapError((error) =>
              asLumaError("luma.rate-limit-delay", error)
            )
          );
        });
        return Effect.catchEager(itemProgram, (error) => {
          console.error(
            `[luma] Error processing event ${transformed.name}:`,
            error
          );
          result.eventsSkipped++;
          return Effect.undefined;
        });
      },
      { concurrency: 1 }
    );

    console.log(
      `[luma] Import complete: ${result.eventsInserted} inserted, ${result.eventsUpdated} updated, ${result.eventsSkipped} skipped`
    );
    if (catalog.reconcileMissingEvents) {
      const nowMs = Date.now();
      const seenIds = allEvents
        .map((e) => e.api_id)
        .filter((id): id is string => Boolean(id));
      yield* lumaTry("luma.reconcile-missing", () =>
        catalog.reconcileMissingEvents!({
          source: "luma",
          seenExternalIds: seenIds,
          windowStartIso: new Date(nowMs).toISOString(),
          windowEndIso: new Date(nowMs + 14 * 86_400_000).toISOString(),
          minHealthyCount: 5,
        }).catch((error: unknown) => {
          console.warn("[luma] Missing-catalog reconciliation failed:", error);
          return { enqueued: 0 };
        })
      );
    }
    return result;
  });
}

export async function processLumaImport(
  catalog: CatalogStore,
  options: LumaImportOptions = {}
): Promise<LumaImportResult> {
  try {
    return await Effect.runPromise(processLumaImportEffect(catalog, options));
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : String(error), {
      cause: error,
    });
  }
}
