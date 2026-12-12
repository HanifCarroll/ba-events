/**
 * Daily Scrape Outcome Mapping + Finalization
 *
 * Pure helpers for mapping per-source Workflow step outcomes to source
 * results, aggregating stats, and reliably finalizing the `scrape_runs` row.
 * Kept free of Workers runtime imports so they can be unit-tested in isolation.
 */
import type {
  CatalogStore,
  ScrapeRunPatch,
} from "#features/import/core/catalog-store.ts";
import type { CatalogImportProvenance } from "#features/import/core/enrichment-provenance.ts";

import { buildSourceHealthReport, measuredCount } from "./source-health.ts";

export interface DailyScrapeResult {
  scrapeRunId: string;
  startedAt: string;
  completedAt: string;
  results: {
    source: string;
    success: boolean;
    eventsInserted: number;
    eventsUpdated: number;
    eventsSkipped: number;
    venuesAutoCreated: number;
    catalogProvenance?: CatalogImportProvenance;
    eventsFetched?: number | null;
    eventsFiltered?: number | null;
    eventsExpanded?: number | null;
    eventsUnchanged?: number | null;
    categorizationSuccessful?: number | null;
    categorizationFallback?: number | null;
    error?: string;
  }[];
  enrichmentTriggered: boolean;
  enrichmentEligible: number;
  blocklistCleanup: number;
}

/**
 * Counts recorded against a daily run's enrichment chain. `eligible` is known
 * synchronously at trigger time (the parent writes it); `enriched`/`failed`/
 * `remaining` are written back by the final batch of the async chain.
 */
export interface EnrichmentAudit {
  eligible: number;
  enriched: number;
  failed: number;
  remaining: number;
}

/**
 * Merge a partial enrichment audit patch into any existing enrichment metadata
 * object, so the async chain's final write preserves the `eligible` the parent
 * already recorded (and vice versa).
 */
export function mergeEnrichmentMetadata(
  existing: unknown,
  patch: Partial<EnrichmentAudit>
): EnrichmentAudit {
  const base =
    existing && typeof existing === "object" && !Array.isArray(existing)
      ? (existing as Record<string, unknown>)
      : {};
  return { ...base, ...patch } as EnrichmentAudit;
}

/**
 * Whether an enrichment chain should trigger its next batch. Sequential:
 * the next batch is only triggered after the current one fully completes,
 * so batches never overlap and never double-process the same events.
 */
export function shouldChainNextBatch(
  remainingCount: number,
  batchNumber: number,
  maxBatches: number
): boolean {
  return remainingCount > 0 && batchNumber < maxBatches;
}

export type ScrapeRunStatus = "completed" | "partial" | "failed";

export const STALE_SCRAPE_RUN_AGE_MS = 2 * 60 * 60 * 1000;

/**
 * Close audit rows that an interrupted run never finalized. The next daily run
 * performs this best-effort reconciliation before creating its own row.
 * Source-level step results remain in the Workflow instance history.
 */
export async function reconcileStaleScrapeRuns(
  catalog: CatalogStore,
  now: Date = new Date()
): Promise<number> {
  const reconciledAt = now.toISOString();
  const cutoff = new Date(
    now.getTime() - STALE_SCRAPE_RUN_AGE_MS
  ).toISOString();

  return catalog.failStaleScrapeRuns(cutoff, {
    status: "failed",
    completed_at: reconciledAt,
    error_message: "Run did not finalize before the two-hour stale cutoff",
    error_details: {
      reason: "stale_running_run",
      reconciledAt,
    },
  });
}

function getUnknownMessage(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === "string") return value;
  if (value instanceof Error) return value.message;
  if (typeof value !== "object") return String(value);

  const record = value as Record<string, unknown>;
  if (typeof record.message === "string") return record.message;
  if (typeof record.error === "string") return record.error;
  if (typeof record.reason === "string") return record.reason;

  if (record.error && typeof record.error === "object") {
    const nestedMessage = getUnknownMessage(record.error);
    if (nestedMessage) return nestedMessage;
  }

  return null;
}

export interface BatchRunLike {
  taskIdentifier: string;
  ok: boolean;
  output?: unknown;
  error?: unknown;
}

interface ScrapeStatsOutput {
  eventsFetched?: number;
  eventsFiltered?: number;
  eventsExpanded?: number;
  eventsUnchanged?: number;
  categorizationSuccessful?: number;
  categorizationFallback?: number;
  catalogProvenance?: CatalogImportProvenance;
  eventsInserted?: number;
  eventsUpdated?: number;
  eventsSkipped?: number;
  venuesAutoCreated?: number;
}

/**
 * Map per-source step outcomes to source results, keyed by
 * `taskIdentifier` (the source id). A missing outcome or an `ok: false` one
 * becomes a failed source entry (so all-failed detection and error reporting
 * stay intact).
 */
export function mapBatchRunsToResults(
  runs: BatchRunLike[],
  sourceJobs: readonly { id: string; name: string }[]
): DailyScrapeResult["results"] {
  const byIdentifier = new Map(runs.map((run) => [run.taskIdentifier, run]));

  return sourceJobs.map((source) => {
    const run = byIdentifier.get(source.id);

    if (!run) {
      return {
        source: source.name,
        success: false,
        eventsInserted: 0,
        eventsUpdated: 0,
        eventsSkipped: 0,
        venuesAutoCreated: 0,
        error: "No run produced",
      };
    }

    if (run.ok) {
      const output = (run.output ?? {}) as ScrapeStatsOutput;
      return {
        source: source.name,
        success: true,
        eventsInserted: output.eventsInserted ?? 0,
        eventsUpdated: output.eventsUpdated ?? 0,
        eventsSkipped: output.eventsSkipped ?? 0,
        venuesAutoCreated: output.venuesAutoCreated ?? 0,
        ...(output.catalogProvenance
          ? { catalogProvenance: output.catalogProvenance }
          : {}),
        eventsFetched: measuredCount(output.eventsFetched),
        eventsFiltered: measuredCount(output.eventsFiltered),
        eventsExpanded: measuredCount(output.eventsExpanded),
        eventsUnchanged: measuredCount(output.eventsUnchanged),
        categorizationSuccessful: measuredCount(
          output.categorizationSuccessful
        ),
        categorizationFallback: measuredCount(output.categorizationFallback),
      };
    }

    return {
      source: source.name,
      success: false,
      eventsInserted: 0,
      eventsUpdated: 0,
      eventsSkipped: 0,
      venuesAutoCreated: 0,
      error: getUnknownMessage(run.error) ?? "Failed without error details",
    };
  });
}

/**
 * Aggregate stats across source results.
 */
export function summarizeResults(results: DailyScrapeResult["results"]): {
  inserted: number;
  updated: number;
  skipped: number;
  venuesCreated: number;
} {
  return results.reduce(
    (acc, result) => ({
      inserted: acc.inserted + result.eventsInserted,
      updated: acc.updated + result.eventsUpdated,
      skipped: acc.skipped + result.eventsSkipped,
      venuesCreated: acc.venuesCreated + result.venuesAutoCreated,
    }),
    { inserted: 0, updated: 0, skipped: 0, venuesCreated: 0 }
  );
}

/**
 * Outcome mapping: completed when every source succeeded, failed when every
 * source failed, partial otherwise (some succeeded, some failed).
 */
export function determineScrapeRunStatus(
  results: DailyScrapeResult["results"]
): ScrapeRunStatus {
  if (results.length === 0) return "failed";
  const successes = results.filter((result) => result.success).length;
  if (successes === results.length) return "completed";
  if (successes === 0) return "failed";
  return "partial";
}

function buildScrapeRunErrorMessage(
  results: DailyScrapeResult["results"]
): string | null {
  const failed = results.filter((result) => !result.success);
  if (failed.length === 0) return null;

  return failed
    .map((result) => `${result.source}: ${result.error ?? "Unknown failure"}`)
    .join("; ");
}

/**
 * Finalize the scrape_runs row with the correct status and completed_at.
 * Throws when the DB update returns or rejects an error, so the parent cannot
 * report success on a run whose finalization failed.
 */
export async function finalizeScrapeRun(
  catalog: CatalogStore,
  scrapeRunId: string,
  metadata: unknown,
  results: DailyScrapeResult["results"],
  enrichmentTriggered: boolean,
  blocklistCleanup: number,
  enrichmentEligible: number
): Promise<void> {
  const totals = summarizeResults(results);
  const status = determineScrapeRunStatus(results);
  const errorMessage = buildScrapeRunErrorMessage(results);
  const completedAt = new Date().toISOString();
  const sourceHealth = buildSourceHealthReport(
    [
      {
        status,
        completed_at: completedAt,
        metadata: { results, enrichment: { eligible: enrichmentEligible } },
      },
    ],
    new Date(completedAt)
  );
  if (sourceHealth.needsAttention)
    console.warn("[daily-scrape] Source health needs attention", sourceHealth);

  try {
    await catalog.updateScrapeRun(scrapeRunId, {
      status,
      completed_at: completedAt,
      error_message: errorMessage,
      events_fetched: totals.inserted + totals.updated + totals.skipped,
      events_inserted: totals.inserted,
      events_updated: totals.updated,
      events_skipped: totals.skipped,
      venues_auto_created: totals.venuesCreated,
      metadata: {
        ...(metadata as object | null),
        results,
        sourceHealth,
        enrichmentTriggered,
        blocklistCleanup,
        enrichment: mergeEnrichmentMetadata(undefined, {
          eligible: enrichmentEligible,
        }),
      },
    });
  } catch (error) {
    throw new Error(
      `Failed to finalize scrape run: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error }
    );
  }
}

/**
 * Write enrichment chain results back to the daily run's audit row. Merges the
 * patch into the existing `metadata.enrichment` (so the parent's `eligible` is
 * preserved) and updates the dedicated `enrichments_completed`/
 * `enrichments_failed` columns. Best-effort: logs instead of throwing so a
 * failed audit write never marks the enrichment chain as failed.
 */
export async function recordEnrichmentAudit(
  catalog: CatalogStore,
  scrapeRunId: string,
  patch: Partial<EnrichmentAudit>
): Promise<void> {
  let current: unknown;
  try {
    current = await catalog.scrapeRunMetadata(scrapeRunId);
  } catch (readError) {
    console.error(
      "[enrichment-audit] Failed to read scrape run metadata:",
      readError
    );
    return;
  }

  const existingMetadata =
    (current as Record<string, unknown> | null | undefined) ?? {};
  const enrichment = mergeEnrichmentMetadata(
    existingMetadata.enrichment,
    patch
  );

  const update: ScrapeRunPatch = {
    metadata: { ...existingMetadata, enrichment },
  };
  if (patch.enriched !== undefined)
    update.enrichments_completed = patch.enriched;
  if (patch.failed !== undefined) update.enrichments_failed = patch.failed;

  try {
    await catalog.updateScrapeRun(scrapeRunId, update);
  } catch (updateError) {
    console.error(
      "[enrichment-audit] Failed to write enrichment audit:",
      updateError
    );
  }
}

export type RetryDelay = (input: {
  ctx: { attempt: number };
  error: Error;
}) => string;

/** The part of a Workflow step this module needs; tests pass a fake with real timeouts. */
export interface StepRunner {
  do<T>(
    name: string,
    config: {
      retries: { limit: number; delay: RetryDelay; backoff: "constant" };
      timeout: string;
    },
    callback: () => Promise<T>
  ): Promise<T>;
}

const RATE_LIMIT = /rate limited \(429\)(?:; retry after (\d+)s)?/;
const TRANSIENT_NETWORK_ERROR =
  /\b(?:net::ERR_(?:CONNECTION_(?:RESET|CLOSED|REFUSED|TIMED_OUT)|TIMED_OUT|NAME_NOT_RESOLVED|EMPTY_RESPONSE)|ECONNRESET|ETIMEDOUT)\b/;
const NETWORK_RETRY_DELAYS_SECONDS = [120, 600, 1800, 2700] as const;
export const RATE_LIMIT_DEFAULT_SECONDS = 5 * 60;
export const RATE_LIMIT_MAX_SECONDS = 30 * 60;

/**
 * Only the error message crosses the step boundary. Recognized network errors
 * wait 2, 10, 30, and 45 minutes (87 minutes total). The four retries apply to
 * every error: other fast failures retry within seconds (1, 2, 4, and 8 s),
 * and a Luma 429 only adds waits under the existing policy. It honors
 * `Retry-After`, or doubles from 5 min without it, clamped to 30 s through
 * 30 min per wait. With `backoff: 'constant'`, Workflows uses each delay
 * between attempts, outside the per-attempt timeout.
 */
export const sourceRetryDelay: RetryDelay = ({ ctx, error }) => {
  const doubling = 2 ** Math.max(0, ctx.attempt - 1);
  const message = error?.message ?? "";
  const limited = RATE_LIMIT.exec(message);
  if (!limited) {
    const networkDelay = TRANSIENT_NETWORK_ERROR.test(message)
      ? NETWORK_RETRY_DELAYS_SECONDS[ctx.attempt - 1]
      : undefined;
    return `${networkDelay ?? doubling} seconds`;
  }
  const wanted =
    limited[1] === undefined
      ? RATE_LIMIT_DEFAULT_SECONDS * doubling
      : Number(limited[1]);
  return `${Math.min(RATE_LIMIT_MAX_SECONDS, Math.max(30, wanted))} seconds`;
};

/**
 * Run every source as its own step, concurrently. A source that fails or times
 * out on every attempt becomes a failed outcome; it never delays or blocks the
 * other sources, and the caller finalizes once all of them have settled.
 */
export async function importAllSources<Id extends string>(
  step: StepRunner,
  sources: readonly { id: Id }[],
  budget: (id: Id) => string,
  importOne: (id: Id) => Promise<unknown>
): Promise<BatchRunLike[]> {
  return Promise.all(
    sources.map(async ({ id }) => {
      try {
        const output = await step.do(
          `import ${id}`,
          {
            retries: {
              limit: NETWORK_RETRY_DELAYS_SECONDS.length,
              delay: sourceRetryDelay,
              backoff: "constant",
            },
            timeout: budget(id),
          },
          () => importOne(id)
        );
        return { taskIdentifier: id, ok: true, output };
      } catch (error) {
        return {
          taskIdentifier: id,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    })
  );
}
