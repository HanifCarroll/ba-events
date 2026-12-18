/**
 * Imminent-event liveness checks for upcoming scheduled events.
 *
 * Bounded, SSRF-safe HTTP/Luma-API probes run for upcoming in-scope events
 * (default 48h window) to catch explicit cancellations/postponements, confirmed
 * 404s on canonical Luma/Meetup pages (2 consecutive checks >= 2h apart), and
 * sold-out signals while honoring publisher locks and intake protection.
 */

import type { D1Database, Vectorize } from "@cloudflare/workers-types";

import { normalizeSchemaOrgEventStatus } from "#shared/domain/event-status.ts";
import {
  USER_AGENT,
  cleanText,
  combineSignals,
  decodeHtmlEntities,
  domainOf,
  fetchSafePublicUrl,
  parseSafePublicHttpsUrl,
  readBoundedText,
} from "#shared/lib/background/http.ts";
import type { FetchLike } from "#shared/lib/background/types.ts";
import { sqlScheduledInScope } from "#shared/lib/db/event-visibility.ts";
import { writeEvent } from "#shared/lib/db/event-write.ts";
import { isReadOnly } from "#shared/lib/db/read-only.ts";
import { extractJsonLd } from "#shared/lib/html-parsing.ts";

import { lumaSlug } from "../scrapers/luma/detail.ts";
import { LUMA_API } from "../scrapers/luma/http.ts";
import { extractMeetupDetailFromHtml } from "../scrapers/meetup/detail.ts";
import {
  clearFreshnessQueueItem,
  enqueueFreshnessCheck,
  type FreshnessPriority,
  type FreshnessReason,
} from "./freshness-queue.ts";

export const DEFAULT_LIVENESS_WINDOW_HOURS = 48;
export const DEFAULT_LIVENESS_LIMIT = 10;
export const MAX_LIVENESS_LIMIT = 50;
export const LIVENESS_RECHECK_COOLDOWN_MS = 6 * 60 * 60 * 1000;
export const LIVENESS_NOT_FOUND_RECHECK_MS = 2 * 60 * 60 * 1000;
export const MAX_LIVENESS_HTML_BYTES = 131_072;

export const UNCHECKABLE_DOMAINS = new Set([
  "instagram.com",
  "facebook.com",
  "fb.me",
  "x.com",
  "twitter.com",
  "tiktok.com",
  "wa.me",
  "whatsapp.com",
  "t.me",
  "telegram.me",
  "linktr.ee",
  "linktree.com",
  "forms.gle",
  "docs.google.com",
  "youtube.com",
  "youtu.be",
  "spotify.com",
  "maps.google.com",
  "maps.app.goo.gl",
  "goo.gl",
]);

export type LivenessCheckKind =
  | "luma_api"
  | "meetup_page"
  | "ticket_or_event_page";

export type LivenessOutcome =
  | "ok"
  | "canceled"
  | "postponed"
  | "sold_out"
  | "not_found"
  | "blocked"
  | "error";

export interface ImminentLivenessCandidate {
  id: string;
  source: string;
  link: string | null;
  ticket_url: string | null;
  starts_at: string;
  prior_outcome: LivenessOutcome | null;
  prior_consecutive_not_found: number;
  prior_content_hash: string | null;
  queue_priority: FreshnessPriority | null;
}

export interface LivenessTarget {
  url: string;
  kind: LivenessCheckKind;
  lumaSlug?: string;
}

export interface LivenessProbeResult {
  outcome: LivenessOutcome;
  httpStatus: number | null;
  signal: string | null;
  contentHash?: string | null;
  isJsShell?: boolean;
}

export function extractNormalizedVisibleText(html: string): string {
  const withoutNonText = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  return cleanText(decodeHtmlEntities(withoutNonText));
}

export async function hashNormalizedText(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text)
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}

export interface BatchLivenessResult {
  selected: number;
  checked: number;
  ok: number;
  canceled: number;
  postponed: number;
  soldOut: number;
  notFound: number;
  blocked: number;
  errors: number;
  statusApplied: number;
  statusKept: number;
  vectorsUpdated: number;
}

export interface CheckImminentEventLivenessOptions {
  limit?: number;
  windowHours?: number;
  fetchFn?: FetchLike;
  nowMs?: number;
  abortSignal?: AbortSignal;
}

function isUncheckableDomain(domain: string): boolean {
  if (UNCHECKABLE_DOMAINS.has(domain)) return true;
  for (const blocked of UNCHECKABLE_DOMAINS) {
    if (domain.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

function isLumaHost(domain: string): boolean {
  return (
    domain === "luma.com" || domain === "lu.ma" || domain.endsWith(".luma.com")
  );
}

function isMeetupHost(domain: string): boolean {
  return domain === "meetup.com" || domain.endsWith(".meetup.com");
}

export function resolveLivenessTarget(event: {
  source?: string | null;
  ticket_url?: string | null;
  link?: string | null;
}): LivenessTarget | null {
  const candidates = [event.ticket_url, event.link];
  for (const raw of candidates) {
    const parsed = parseSafePublicHttpsUrl(raw);
    if (!parsed) continue;
    const domain = domainOf(parsed);
    if (isUncheckableDomain(domain)) continue;

    if (isLumaHost(domain) || (event.source === "luma" && raw === event.link)) {
      const slug = lumaSlug(parsed.toString());
      if (!slug) continue;
      return {
        url: parsed.toString(),
        kind: "luma_api",
        lumaSlug: slug,
      };
    }

    if (
      isMeetupHost(domain) ||
      (event.source === "meetup" && raw === event.link)
    ) {
      return {
        url: parsed.toString(),
        kind: "meetup_page",
      };
    }

    return {
      url: parsed.toString(),
      kind: "ticket_or_event_page",
    };
  }
  return null;
}

function normalizeSchemaToken(value: string): string {
  const trimmed = value.trim();
  const fragment = trimmed.split("/").pop() ?? trimmed;
  return fragment.replace(/^https?:\/\/schema\.org\//i, "").toLowerCase();
}

function normalizeEventStatusToken(
  value: unknown
): "canceled" | "postponed" | "other" | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const normalized = normalizeSchemaOrgEventStatus(value);
  if (normalized === "canceled" || normalized === "postponed") {
    return normalized;
  }
  return "other";
}

function isBotChallengeHtml(html: string): boolean {
  return (
    /<title[^>]*>\s*(?:Just a moment|Attention Required!?\s*\|\s*Cloudflare)/i.test(
      html
    ) ||
    /cf-browser-verification|challenge-platform/i.test(html) ||
    /Enable JavaScript and cookies to continue/i.test(html)
  );
}

function isEventType(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(isEventType);
  return (
    typeof value === "string" && (value === "Event" || value.endsWith("Event"))
  );
}

function collectJsonLdEventNodes(
  node: unknown,
  out: Array<Record<string, unknown>>
): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdEventNodes(item, out);
    return;
  }
  const obj = node as Record<string, unknown>;
  if (isEventType(obj["@type"])) {
    out.push(obj);
  }
  for (const [key, value] of Object.entries(obj)) {
    if (key === "@type") continue;
    if (value && typeof value === "object") {
      collectJsonLdEventNodes(value, out);
    }
  }
}

function collectOfferAvailabilities(offers: unknown, out: string[]): void {
  if (!offers || typeof offers !== "object") return;
  if (Array.isArray(offers)) {
    for (const item of offers) collectOfferAvailabilities(item, out);
    return;
  }
  const obj = offers as Record<string, unknown>;
  if (typeof obj.availability === "string") {
    const token = normalizeSchemaToken(obj.availability);
    if (token) out.push(token);
  }
  if (obj.offers) {
    collectOfferAvailabilities(obj.offers, out);
  }
}

export function extractJsonLdLiveness(html: string): {
  outcome: "ok" | "canceled" | "postponed" | "sold_out";
  signal: string | null;
} {
  const eventNodes: Array<Record<string, unknown>> = [];
  for (const block of extractJsonLd(html)) {
    collectJsonLdEventNodes(block, eventNodes);
  }
  if (eventNodes.length === 0) {
    return { outcome: "ok", signal: null };
  }

  const statuses = eventNodes.map((node) =>
    normalizeEventStatusToken(node.eventStatus)
  );
  if (statuses.every((s) => s === "canceled")) {
    return { outcome: "canceled", signal: "jsonld_event_cancelled" };
  }
  if (statuses.every((s) => s === "postponed")) {
    return { outcome: "postponed", signal: "jsonld_event_postponed" };
  }

  if (eventNodes.length === 1) {
    const availabilities: string[] = [];
    collectOfferAvailabilities(eventNodes[0].offers, availabilities);
    if (
      availabilities.length > 0 &&
      availabilities.every((a) => a === "soldout")
    ) {
      return { outcome: "sold_out", signal: "jsonld_sold_out" };
    }
  }

  return { outcome: "ok", signal: null };
}

async function probeLumaApi(
  slug: string,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal
): Promise<LivenessProbeResult> {
  const response = await fetchFn(
    `${LUMA_API}/event/get?event_api_id=${encodeURIComponent(slug)}`,
    {
      headers: { Accept: "application/json" },
      signal: combineSignals(abortSignal, 5_000),
    }
  );
  const httpStatus = response.status;
  if (httpStatus === 404 || httpStatus === 410) {
    await response.body?.cancel().catch(() => {});
    return {
      outcome: "not_found",
      httpStatus,
      signal: `luma_api_${httpStatus}`,
    };
  }
  if (httpStatus === 401 || httpStatus === 403 || httpStatus === 429) {
    await response.body?.cancel().catch(() => {});
    return { outcome: "blocked", httpStatus, signal: `http_${httpStatus}` };
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return { outcome: "error", httpStatus, signal: `http_${httpStatus}` };
  }

  let data: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = await response.json();
    data =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
  } catch {
    return { outcome: "error", httpStatus, signal: "luma_invalid_json" };
  }

  const event =
    data?.event && typeof data.event === "object" && !Array.isArray(data.event)
      ? (data.event as Record<string, unknown>)
      : null;
  if (!event) {
    return { outcome: "error", httpStatus, signal: "luma_missing_event" };
  }

  const statusToken = normalizeEventStatusToken(
    event.status ?? event.event_status
  );
  if (
    statusToken === "canceled" ||
    event.is_canceled === true ||
    Boolean(event.cancelled_at) ||
    Boolean(event.canceled_at)
  ) {
    return { outcome: "canceled", httpStatus, signal: "luma_event_canceled" };
  }
  if (statusToken === "postponed") {
    return { outcome: "postponed", httpStatus, signal: "luma_event_postponed" };
  }

  const ticketInfo =
    data?.ticket_info &&
    typeof data.ticket_info === "object" &&
    !Array.isArray(data.ticket_info)
      ? (data.ticket_info as Record<string, unknown>)
      : null;
  if (
    data?.sold_out === true ||
    event.sold_out === true ||
    ticketInfo?.is_sold_out === true
  ) {
    return { outcome: "sold_out", httpStatus, signal: "luma_sold_out" };
  }

  return { outcome: "ok", httpStatus, signal: null };
}

export async function probeLivenessTarget(
  target: LivenessTarget,
  options: { fetchFn?: FetchLike; abortSignal?: AbortSignal } = {}
): Promise<LivenessProbeResult> {
  const fetchFn = options.fetchFn ?? fetch;
  try {
    if (target.kind === "luma_api") {
      if (!target.lumaSlug) {
        return {
          outcome: "error",
          httpStatus: null,
          signal: "missing_luma_slug",
        };
      }
      return await probeLumaApi(target.lumaSlug, fetchFn, options.abortSignal);
    }

    const fetched = await fetchSafePublicUrl(target.url, fetchFn, {
      allowAnyDomain: true,
      timeoutMs: 6_000,
      maxRedirects: 4,
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
      },
      abortSignal: options.abortSignal,
    });

    if (!fetched) {
      return {
        outcome: "blocked",
        httpStatus: null,
        signal: "unsafe_or_excess_redirects",
      };
    }

    const { response } = fetched;
    const httpStatus = response.status;
    if (httpStatus === 404 || httpStatus === 410) {
      await response.body?.cancel().catch(() => {});
      return { outcome: "not_found", httpStatus, signal: `http_${httpStatus}` };
    }
    if (httpStatus === 401 || httpStatus === 403 || httpStatus === 429) {
      await response.body?.cancel().catch(() => {});
      return { outcome: "blocked", httpStatus, signal: `http_${httpStatus}` };
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return { outcome: "error", httpStatus, signal: `http_${httpStatus}` };
    }

    const html = await readBoundedText(response, MAX_LIVENESS_HTML_BYTES);
    if (isBotChallengeHtml(html)) {
      return { outcome: "blocked", httpStatus, signal: "bot_challenge" };
    }

    if (target.kind === "meetup_page") {
      const meetup = extractMeetupDetailFromHtml(html);
      if (meetup.status === "canceled") {
        return {
          outcome: "canceled",
          httpStatus,
          signal: "meetup_status_canceled",
        };
      }
      if (meetup.status === "postponed") {
        return {
          outcome: "postponed",
          httpStatus,
          signal: "meetup_status_postponed",
        };
      }
    }

    const jsonLd = extractJsonLdLiveness(html);
    if (jsonLd.outcome === "canceled" || jsonLd.outcome === "postponed") {
      return {
        outcome: jsonLd.outcome,
        httpStatus,
        signal: jsonLd.signal,
      };
    }

    const visibleText = extractNormalizedVisibleText(html);
    const contentHash =
      visibleText.length > 0 ? await hashNormalizedText(visibleText) : null;
    const isJsShell = jsonLd.outcome === "ok" && visibleText.length < 200;
    return {
      outcome: jsonLd.outcome,
      httpStatus,
      signal: jsonLd.signal,
      ...(contentHash ? { contentHash } : {}),
      ...(isJsShell ? { isJsShell: true } : {}),
    };
  } catch (error) {
    if (options.abortSignal?.aborted) throw error;
    const message = error instanceof Error ? error.message : String(error);
    return {
      outcome: "error",
      httpStatus: null,
      signal: message.slice(0, 120) || "network_error",
    };
  }
}

function sqlCheckableUrl(column: string): string {
  const trimmed = `trim(coalesce(${column}, ''))`;
  return `(${trimmed} LIKE 'https://%' AND NOT EXISTS (
    SELECT 1 FROM uncheckable_domains b
    WHERE ${trimmed} = 'https://' || b.d
       OR ${trimmed} LIKE 'https://' || b.d || '/%'
       OR ${trimmed} LIKE 'https://' || b.d || '?%'
       OR ${trimmed} LIKE 'https://%.' || b.d
       OR ${trimmed} LIKE 'https://%.' || b.d || '/%'
       OR ${trimmed} LIKE 'https://%.' || b.d || '?%'
  ))`;
}

const UNCHECKABLE_DOMAINS_CTE = `WITH uncheckable_domains(d) AS (VALUES ${[...UNCHECKABLE_DOMAINS].map((d) => `('${d}')`).join(", ")})`;
const CHECKABLE_URL_PREDICATE = `(${sqlCheckableUrl("e.ticket_url")} OR ${sqlCheckableUrl("e.link")})`;

export async function checkImminentEventLiveness(
  db: D1Database,
  vectors: Vectorize | null,
  options: CheckImminentEventLivenessOptions = {}
): Promise<BatchLivenessResult> {
  const summary: BatchLivenessResult = {
    selected: 0,
    checked: 0,
    ok: 0,
    canceled: 0,
    postponed: 0,
    soldOut: 0,
    notFound: 0,
    blocked: 0,
    errors: 0,
    statusApplied: 0,
    statusKept: 0,
    vectorsUpdated: 0,
  };

  if (isReadOnly(process.env)) return summary;
  options.abortSignal?.throwIfAborted();

  const nowMs = options.nowMs ?? Date.now();
  const windowHours = Math.max(
    1,
    Math.min(options.windowHours ?? DEFAULT_LIVENESS_WINDOW_HOURS, 168)
  );
  const limit = Math.max(
    1,
    Math.min(options.limit ?? DEFAULT_LIVENESS_LIMIT, MAX_LIVENESS_LIMIT)
  );

  const nowIso = new Date(nowMs).toISOString();
  const windowEndIso = new Date(nowMs + windowHours * 3_600_000).toISOString();
  const normalBeforeIso = new Date(
    nowMs - LIVENESS_RECHECK_COOLDOWN_MS
  ).toISOString();
  const notFoundBeforeIso = new Date(
    nowMs - LIVENESS_NOT_FOUND_RECHECK_MS
  ).toISOString();

  const { results } = await db
    .prepare(
      `${UNCHECKABLE_DOMAINS_CTE}
       SELECT e.id, e.source, e.link, e.ticket_url, e.starts_at,
              lc.outcome AS prior_outcome,
              coalesce(lc.consecutive_not_found, 0) AS prior_consecutive_not_found,
              lc.content_hash AS prior_content_hash,
              q.priority AS queue_priority
       FROM events e
       LEFT JOIN event_liveness_checks lc ON lc.event_id = e.id
       LEFT JOIN event_freshness_queue q ON q.event_id = e.id
       WHERE ${sqlScheduledInScope("e")}
         AND e.starts_at >= ?
         AND ${CHECKABLE_URL_PREDICATE}
         AND (
           (q.event_id IS NOT NULL AND q.needs_tier1 = 0 AND (lc.outcome IS NOT 'not_found' OR lc.checked_at <= ?))
           OR (
             e.starts_at <= ?
             AND (
               lc.event_id IS NULL
               OR (lc.outcome = 'not_found' AND lc.checked_at <= ?)
               OR (lc.outcome != 'not_found' AND lc.checked_at <= ?)
             )
           )
         )
       ORDER BY (q.priority = 'urgent') DESC,
                (q.priority = 'high') DESC,
                (q.event_id IS NOT NULL) DESC,
                (lc.outcome = 'not_found') DESC,
                (lc.event_id IS NULL) DESC,
                e.starts_at ASC,
                e.id ASC
       LIMIT ?`
    )
    .bind(
      nowIso,
      notFoundBeforeIso,
      windowEndIso,
      notFoundBeforeIso,
      normalBeforeIso,
      limit
    )
    .all<ImminentLivenessCandidate>();

  summary.selected = results.length;
  if (results.length === 0) return summary;

  const concurrency = 3;
  for (let i = 0; i < results.length; i += concurrency) {
    if (options.abortSignal?.aborted) break;
    const chunk = results.slice(i, i + concurrency);
    await Promise.all(
      chunk.map(async (row) => {
        const target = resolveLivenessTarget(row);
        if (!target) return;

        const probe = await probeLivenessTarget(target, {
          ...(options.fetchFn !== undefined
            ? { fetchFn: options.fetchFn }
            : {}),
          ...(options.abortSignal !== undefined
            ? { abortSignal: options.abortSignal }
            : {}),
        });
        summary.checked++;

        const consecutiveNotFound =
          probe.outcome === "not_found"
            ? (row.prior_outcome === "not_found"
                ? Number(row.prior_consecutive_not_found ?? 0)
                : 0) + 1
            : 0;

        const targetStatus: "canceled" | "postponed" | null =
          probe.outcome === "canceled"
            ? "canceled"
            : probe.outcome === "postponed"
              ? "postponed"
              : probe.outcome === "not_found" &&
                  consecutiveNotFound >= 2 &&
                  (target.kind === "luma_api" || target.kind === "meetup_page")
                ? "canceled"
                : null;

        let statusApplied = false;
        if (targetStatus) {
          const write = await writeEvent(db, vectors, {
            writer: "enrichment",
            id: row.id,
            patch: { status: targetStatus },
            guard: { sql: "status = 'scheduled'", values: [] },
          });
          statusApplied = write.applied.includes("status");
          if (statusApplied) {
            summary.statusApplied++;
            if (write.vectorUpdated) summary.vectorsUpdated++;
          } else if (write.kept.includes("status")) {
            summary.statusKept++;
          }
        }

        const storedOutcome: LivenessOutcome =
          statusApplied && probe.outcome === "not_found"
            ? "canceled"
            : probe.outcome;
        const storedSignal =
          statusApplied && probe.outcome === "not_found"
            ? "confirmed_not_found"
            : probe.signal;

        if (storedOutcome === "ok") summary.ok++;
        else if (storedOutcome === "canceled") summary.canceled++;
        else if (storedOutcome === "postponed") summary.postponed++;
        else if (storedOutcome === "sold_out") summary.soldOut++;
        else if (storedOutcome === "not_found") summary.notFound++;
        else if (storedOutcome === "blocked") summary.blocked++;
        else if (storedOutcome === "error") summary.errors++;

        await db
          .prepare(
            `INSERT INTO event_liveness_checks (
               event_id, checked_url, check_kind, outcome, http_status, signal,
               consecutive_not_found, status_applied, content_hash, verification_tier, checked_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'tier0', ?, ?)
             ON CONFLICT (event_id) DO UPDATE SET
               checked_url = excluded.checked_url,
               check_kind = excluded.check_kind,
               outcome = excluded.outcome,
               http_status = excluded.http_status,
               signal = excluded.signal,
               consecutive_not_found = excluded.consecutive_not_found,
               status_applied = excluded.status_applied,
               content_hash = coalesce(excluded.content_hash, event_liveness_checks.content_hash),
               verification_tier = 'tier0',
               checked_at = excluded.checked_at,
               updated_at = excluded.updated_at`
          )
          .bind(
            row.id,
            target.url,
            target.kind,
            storedOutcome,
            probe.httpStatus,
            storedSignal,
            consecutiveNotFound,
            statusApplied ? 1 : 0,
            probe.contentHash ?? null,
            nowIso,
            nowIso
          )
          .run();

        let escalateReason: FreshnessReason | null = null;
        if (
          target.kind !== "luma_api" &&
          probe.outcome !== "canceled" &&
          probe.outcome !== "postponed"
        ) {
          if (probe.outcome === "blocked") {
            escalateReason = "blocked";
          } else if (probe.isJsShell === true) {
            escalateReason = "js_shell";
          } else if (
            probe.contentHash &&
            row.prior_content_hash &&
            probe.contentHash !== row.prior_content_hash
          ) {
            escalateReason = "text_changed";
          } else if (
            row.queue_priority !== null &&
            probe.outcome === "ok" &&
            target.kind === "ticket_or_event_page"
          ) {
            escalateReason = "text_changed";
          }
        }

        if (escalateReason) {
          const priority: FreshnessPriority =
            row.queue_priority === "urgent" || row.queue_priority === "high"
              ? row.queue_priority
              : row.starts_at <= windowEndIso
                ? "high"
                : "normal";
          await enqueueFreshnessCheck(db, {
            eventId: row.id,
            priority,
            reason: escalateReason,
            needsTier1: true,
            nowMs,
          });
        } else if (
          row.queue_priority !== null &&
          !(probe.outcome === "not_found" && consecutiveNotFound === 1)
        ) {
          await clearFreshnessQueueItem(db, row.id);
        }
      })
    );
  }

  return summary;
}
