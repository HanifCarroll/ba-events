/**
 * Bounded D1 cache for untrusted external background lookups.
 * Fail-open on read/write errors, no-ops when DB_READ_ONLY=1,
 * and prunes expired rows opportunistically on writes.
 */

import { createHash } from "node:crypto";

import type { D1Database } from "@cloudflare/workers-types";

import { isProcessReadOnly } from "#shared/lib/db/read-only.ts";

import { normalizeForMatch } from "./http.ts";
import type { BackgroundLookupData, BackgroundQueryContext } from "./types.ts";

export const CACHE_VERSION = "v1";
export const CONFIRMED_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const UNVERIFIED_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function buildBackgroundCacheKey(ctx: BackgroundQueryContext): string {
  const parts = [
    CACHE_VERSION,
    ctx.kind,
    ctx.workType ?? "",
    ctx.locale,
    normalizeForMatch(ctx.subject),
    normalizeForMatch(ctx.creator ?? ""),
    normalizeForMatch(ctx.venueName ?? ""),
    ctx.ticketUrl ?? "",
    ctx.websiteUrl ?? "",
  ];
  return createHash("sha256").update(parts.join("\u0000")).digest("hex");
}

function isValidCachedBackground(
  value: unknown
): value is BackgroundLookupData {
  if (!value || typeof value !== "object") return false;
  const obj = value as Partial<BackgroundLookupData>;
  return (
    obj.untrustedBackgroundOnly === true &&
    typeof obj.subject === "string" &&
    typeof obj.kind === "string" &&
    typeof obj.disclaimer === "string" &&
    (obj.matchConfidence === "confirmed" ||
      obj.matchConfidence === "unverified_title") &&
    Array.isArray(obj.snippets) &&
    obj.snippets.length > 0
  );
}

export async function readBackgroundCache(
  db: D1Database,
  cacheKey: string,
  nowMs = Date.now()
): Promise<BackgroundLookupData | null> {
  try {
    const nowIso = new Date(nowMs).toISOString();
    const row = await db
      .prepare(
        "SELECT payload FROM background_lookup_cache WHERE cache_key = ? AND expires_at > ?"
      )
      .bind(cacheKey, nowIso)
      .first<{ payload?: unknown }>();
    if (typeof row?.payload !== "string") return null;
    const parsed: unknown = JSON.parse(row.payload);
    return isValidCachedBackground(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function writeBackgroundCache(
  db: D1Database,
  cacheKey: string,
  data: BackgroundLookupData,
  nowMs = Date.now()
): Promise<void> {
  if (isProcessReadOnly() || data.snippets.length === 0) return;
  try {
    const ttlMs =
      data.matchConfidence === "confirmed"
        ? CONFIRMED_TTL_MS
        : UNVERIFIED_TTL_MS;
    const nowIso = new Date(nowMs).toISOString();
    const expiresIso = new Date(nowMs + ttlMs).toISOString();
    const payload = JSON.stringify(data);
    await db.batch([
      db
        .prepare(
          `INSERT INTO background_lookup_cache (cache_key, payload, expires_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (cache_key) DO UPDATE SET
             payload = excluded.payload,
             expires_at = excluded.expires_at,
             updated_at = excluded.updated_at`
        )
        .bind(cacheKey, payload, expiresIso, nowIso, nowIso),
      db
        .prepare("DELETE FROM background_lookup_cache WHERE expires_at <= ?")
        .bind(nowIso),
    ]);
  } catch {
    // Cache writes are strictly best-effort and fail open.
  }
}
