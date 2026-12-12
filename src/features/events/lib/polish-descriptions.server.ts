import type { D1Database } from "@cloudflare/workers-types";

import {
  formatDescriptionParagraphs,
  generateDescriptionSummary,
  translateText,
} from "#shared/lib/ai/enrichment.ts";
import {
  polishEventDescriptionFields,
  type DescriptionPresentationPatch,
} from "#shared/lib/db/event-write.ts";

import {
  buildDisplayDescription,
  formatParagraphsDeterministic,
  needsParagraphFormatting,
  preserveExactTextGuard,
} from "./description-presentation.ts";

interface PolishCandidateRow {
  id: string;
  description_es: string | null;
  description_en: string | null;
  description_display_es: string | null;
  description_display_en: string | null;
  description_summary_es: string | null;
  description_summary_en: string | null;
}

export interface PolishDescriptionsOptions {
  limit?: number | undefined;
  afterId?: string | undefined;
  eventIds?: readonly string[] | undefined;
  now?: Date | undefined;
  concurrency?: number | undefined;
  abortSignal?: AbortSignal | undefined;
  formatParagraphs?: typeof formatDescriptionParagraphs | undefined;
  translate?: typeof translateText | undefined;
  generateSummary?: typeof generateDescriptionSummary | undefined;
}

export interface PolishDescriptionsResult {
  scanned: number;
  updated: number;
  formatted: number;
  translated: number;
  skippedLocked: number;
  failed: number;
  lastId: string | null;
  hasMore: boolean;
}

const DEFAULT_BATCH_LIMIT = 80;
const MAX_BATCH_LIMIT = 200;
const DEFAULT_CONCURRENCY = 8;

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return results;
}

async function formatIfNeeded(
  text: string | null,
  language: "spanish" | "english",
  formatFn: typeof formatDescriptionParagraphs
): Promise<{ text: string | null; formatted: boolean }> {
  if (!text) return { text: null, formatted: false };
  if (!needsParagraphFormatting(text)) return { text, formatted: false };

  try {
    const llmResult = await formatFn(text, language);
    if (llmResult) {
      const guarded = preserveExactTextGuard(text, llmResult);
      if (guarded && guarded !== text) {
        return { text: guarded, formatted: true };
      }
    }
  } catch {
    // Fall back to deterministic paragraph formatting.
  }

  const deterministic = formatParagraphsDeterministic(text);
  return { text: deterministic, formatted: deterministic !== text };
}

async function safeTranslate(
  translateFn: typeof translateText,
  text: string,
  direction: "es-to-en" | "en-to-es"
): Promise<string | null> {
  try {
    return await translateFn(text, direction);
  } catch {
    return null;
  }
}

async function safeSummary(
  summaryFn: typeof generateDescriptionSummary,
  text: string,
  language: "spanish" | "english"
): Promise<string | null> {
  try {
    return await summaryFn(text, language);
  } catch {
    return null;
  }
}

async function loadPublisherLocks(
  db: D1Database,
  eventIds: readonly string[]
): Promise<Map<string, Set<string>>> {
  const locks = new Map<string, Set<string>>();
  if (eventIds.length === 0) return locks;

  const { results } = await db
    .prepare(
      `SELECT event_id, field FROM publisher_field_lock
       WHERE event_id IN (SELECT value FROM json_each(?))`
    )
    .bind(JSON.stringify(eventIds))
    .all<{ event_id: string; field: string }>();

  for (const row of results) {
    let set = locks.get(row.event_id);
    if (!set) {
      set = new Set<string>();
      locks.set(row.event_id, set);
    }
    set.add(row.field);
  }
  return locks;
}

/**
 * Format dense single-block descriptions into paragraphs and fill missing
 * full-language English/Spanish descriptions on upcoming scheduled events.
 * Delegates writes through `polishEventDescriptionFields` in the event write gateway.
 */
export async function polishEventDescriptionsBatch(
  db: D1Database,
  options: PolishDescriptionsOptions = {}
): Promise<PolishDescriptionsResult> {
  const limit = Math.min(
    Math.max(1, options.limit ?? DEFAULT_BATCH_LIMIT),
    MAX_BATCH_LIMIT
  );
  const now = options.now ?? new Date();
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  const formatFn = options.formatParagraphs ?? formatDescriptionParagraphs;
  const translateFn = options.translate ?? translateText;
  const summaryFn = options.generateSummary ?? generateDescriptionSummary;

  let rows: PolishCandidateRow[];
  let hasMore = false;

  if (options.eventIds && options.eventIds.length > 0) {
    const { results } = await db
      .prepare(
        `SELECT id, description_es, description_en, description_display_es, description_display_en,
                description_summary_es, description_summary_en
         FROM events
         WHERE id IN (SELECT value FROM json_each(?))
           AND (trim(coalesce(description_es, '')) <> '' OR trim(coalesce(description_en, '')) <> '')
         ORDER BY id ASC`
      )
      .bind(JSON.stringify(options.eventIds))
      .all<PolishCandidateRow>();
    rows = results;
  } else {
    const windowStartIso = new Date(
      now.getTime() - 28 * 3_600_000
    ).toISOString();
    const nowIso = now.toISOString();
    const afterId = options.afterId ?? "";
    const { results } = await db
      .prepare(
        `SELECT id, description_es, description_en, description_display_es, description_display_en,
                description_summary_es, description_summary_en
         FROM events
         WHERE status = 'scheduled'
           AND (starts_at >= ? OR (ends_at IS NOT NULL AND ends_at >= ?))
           AND (trim(coalesce(description_es, '')) <> '' OR trim(coalesce(description_en, '')) <> '')
           AND id > ?
         ORDER BY id ASC
         LIMIT ?`
      )
      .bind(windowStartIso, nowIso, afterId, limit + 1)
      .all<PolishCandidateRow>();
    hasMore = results.length > limit;
    rows = hasMore ? results.slice(0, limit) : results;
  }

  if (rows.length === 0) {
    return {
      scanned: 0,
      updated: 0,
      formatted: 0,
      translated: 0,
      skippedLocked: 0,
      failed: 0,
      lastId: options.afterId ?? null,
      hasMore: false,
    };
  }

  const locks = await loadPublisherLocks(
    db,
    rows.map((r) => r.id)
  );

  const outcomes = await mapWithConcurrency(rows, concurrency, async (row) => {
    options.abortSignal?.throwIfAborted();
    const rowLocks = locks.get(row.id) ?? new Set<string>();

    try {
      const baseEs = buildDisplayDescription(
        row.description_display_es || row.description_es
      );
      const baseEn = buildDisplayDescription(
        row.description_display_en || row.description_en
      );

      const [esResult, enResult] = await Promise.all([
        rowLocks.has("description_display_es")
          ? Promise.resolve({
              text: row.description_display_es,
              formatted: false,
            })
          : formatIfNeeded(baseEs, "spanish", formatFn),
        rowLocks.has("description_display_en")
          ? Promise.resolve({
              text: row.description_display_en,
              formatted: false,
            })
          : formatIfNeeded(baseEn, "english", formatFn),
      ]);

      let nextDisplayEs = esResult.text;
      let nextDisplayEn = enResult.text;
      let nextDescriptionEs = row.description_es;
      let nextDescriptionEn = row.description_en;
      let didTranslate = false;
      let lockedSkips = 0;

      if (nextDisplayEs && !nextDisplayEn) {
        if (rowLocks.has("description_display_en")) {
          lockedSkips++;
        } else {
          const translated = buildDisplayDescription(
            await safeTranslate(translateFn, nextDisplayEs, "es-to-en")
          );
          if (translated) {
            nextDisplayEn = translated;
            didTranslate = true;
          }
        }
      } else if (nextDisplayEn && !nextDisplayEs) {
        if (rowLocks.has("description_display_es")) {
          lockedSkips++;
        } else {
          const translated = buildDisplayDescription(
            await safeTranslate(translateFn, nextDisplayEn, "en-to-es")
          );
          if (translated) {
            nextDisplayEs = translated;
            didTranslate = true;
          }
        }
      }

      if (!row.description_en?.trim() && nextDisplayEn) {
        nextDescriptionEn = nextDisplayEn;
      }
      if (!row.description_es?.trim() && nextDisplayEs) {
        nextDescriptionEs = nextDisplayEs;
      }

      let nextSummaryEs = row.description_summary_es;
      let nextSummaryEn = row.description_summary_en;

      if (
        !nextSummaryEs?.trim() &&
        nextDisplayEs &&
        !rowLocks.has("description_summary_es")
      ) {
        if (!baseEs && nextSummaryEn?.trim()) {
          nextSummaryEs = await safeTranslate(
            translateFn,
            nextSummaryEn,
            "en-to-es"
          );
        } else {
          nextSummaryEs = await safeSummary(
            summaryFn,
            nextDisplayEs,
            "spanish"
          );
        }
      }

      if (
        !nextSummaryEn?.trim() &&
        nextDisplayEn &&
        !rowLocks.has("description_summary_en")
      ) {
        if (!baseEn && nextSummaryEs?.trim()) {
          nextSummaryEn = await safeTranslate(
            translateFn,
            nextSummaryEs,
            "es-to-en"
          );
        } else {
          nextSummaryEn = await safeSummary(
            summaryFn,
            nextDisplayEn,
            "english"
          );
        }
      }

      const patch: DescriptionPresentationPatch = {};
      const pushIfUnlocked = (
        col: keyof DescriptionPresentationPatch,
        nextVal: string | null,
        prevVal: string | null
      ) => {
        if (nextVal === prevVal) return;
        if (rowLocks.has(col)) {
          lockedSkips++;
          return;
        }
        patch[col] = nextVal;
      };

      pushIfUnlocked("description_es", nextDescriptionEs, row.description_es);
      pushIfUnlocked("description_en", nextDescriptionEn, row.description_en);
      pushIfUnlocked(
        "description_display_es",
        nextDisplayEs,
        row.description_display_es
      );
      pushIfUnlocked(
        "description_display_en",
        nextDisplayEn,
        row.description_display_en
      );
      pushIfUnlocked(
        "description_summary_es",
        nextSummaryEs,
        row.description_summary_es
      );
      pushIfUnlocked(
        "description_summary_en",
        nextSummaryEn,
        row.description_summary_en
      );

      if (Object.keys(patch).length === 0) {
        return {
          updated: false,
          formatted: false,
          translated: false,
          skippedLocked: lockedSkips,
          failed: false,
        };
      }

      const writeResult = await polishEventDescriptionFields(db, {
        id: row.id,
        patch,
        guard: {
          sql: "description_es IS ? AND description_en IS ? AND description_display_es IS ? AND description_display_en IS ?",
          values: [
            row.description_es,
            row.description_en,
            row.description_display_es,
            row.description_display_en,
          ],
        },
      });
      const changed = writeResult.updated;

      return {
        updated: changed,
        formatted: changed && (esResult.formatted || enResult.formatted),
        translated: changed && didTranslate,
        skippedLocked: lockedSkips + writeResult.skippedLocked,
        failed: false,
      };
    } catch (error) {
      if (
        error instanceof DOMException &&
        (error.name === "AbortError" || error.name === "TimeoutError")
      ) {
        throw error;
      }
      return {
        updated: false,
        formatted: false,
        translated: false,
        skippedLocked: 0,
        failed: true,
      };
    }
  });

  return {
    scanned: rows.length,
    updated: outcomes.filter((o) => o.updated).length,
    formatted: outcomes.filter((o) => o.formatted).length,
    translated: outcomes.filter((o) => o.translated).length,
    skippedLocked: outcomes.reduce((acc, o) => acc + o.skippedLocked, 0),
    failed: outcomes.filter((o) => o.failed).length,
    lastId: rows[rows.length - 1]?.id ?? options.afterId ?? null,
    hasMore,
  };
}
