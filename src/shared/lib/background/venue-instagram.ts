/**
 * Automated discovery and backfill for venue Instagram handles across
 * D1 source observations, official venue websites, and Serper search.
 */

import type { D1Database } from "@cloudflare/workers-types";
import { generateObject } from "ai";
import { Schema } from "effect";

import { toStandardToolSchema } from "#shared/contracts/primitives.ts";
import {
  areaOnlyVenueName,
  isAddressLikeVenueName,
  isGarbageVenueName,
} from "#shared/domain/ba-geo.ts";
import { NO_THINKING, textModel } from "#shared/lib/ai/providers.ts";
import { isProcessReadOnly } from "#shared/lib/db/read-only.ts";
import { fetchViaHttpLayer } from "#shared/lib/effect/http.ts";
import { normalizeInstagramHandle } from "#shared/lib/utils/instagram.ts";

import {
  USER_AGENT,
  combineSignals,
  fetchSafePublicUrl,
  normalizeForMatch,
  readBoundedText,
  significantTokens,
} from "./http.ts";
import type { FetchLike } from "./types.ts";

export { normalizeInstagramHandle };

export interface VenueInstagramCandidate {
  id: string;
  name: string;
  neighborhood: string | null;
  address: string | null;
  website: string | null;
}

export interface SerperInstagramCandidate {
  handle: string;
  title: string;
  snippet: string;
  url: string;
}

export type VerifyVenueInstagramFn = (input: {
  venue: VenueInstagramCandidate;
  candidates: readonly SerperInstagramCandidate[];
  abortSignal?: AbortSignal;
}) => Promise<{ handle: string | null; confident: boolean }>;

const PLATFORM_IGNORED_HANDLES = new Set([
  "wix",
  "wixsite",
  "squarespace",
  "wordpress",
  "wordpressdotcom",
  "shopify",
  "linktr.ee",
  "linktree",
  "passline",
  "passline_argentina",
  "eventbrite",
  "eventbritearg",
  "facebook",
  "meta",
  "google",
  "whatsapp",
  "tiktok",
  "youtube",
  "spotify",
  "instagram",
]);

const GENERIC_VENUE_STOP_WORDS = new Set([
  "teatro",
  "cine",
  "centro",
  "cultural",
  "espacio",
  "sala",
  "club",
  "museo",
  "casa",
  "bar",
  "galeria",
  "auditorio",
  "buenos",
  "aires",
  "nacional",
  "ciudad",
  "fundacion",
  "instituto",
  "biblioteca",
  "municipal",
  "complejo",
  "estudio",
  "anfiteatro",
  "salon",
  "san",
  "arte",
  "cultura",
  "nacion",
  "sede",
  "social",
]);

const compactAscii = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");

function distinctiveVenueTokens(venueName: string): string[] {
  return significantTokens(venueName).filter(
    (t) => t.length >= 3 && !GENERIC_VENUE_STOP_WORDS.has(t)
  );
}

/**
 * Checks whether an Instagram handle plausibly belongs to `venueName`
 * by normalized containment (including `cc` -> `centrocultural`) or
 * matching all distinctive non-generic tokens of the venue name.
 */
export function instagramHandleMatchesVenue(
  handle: string,
  venueName: string
): boolean {
  const normalizedHandle = normalizeInstagramHandle(handle);
  if (!normalizedHandle) return false;
  const account = compactAscii(normalizedHandle).replace(
    /^cc/,
    "centrocultural"
  );
  const rawCompact = compactAscii(venueName);
  const trimmedArticle = rawCompact.replace(/^(la|el|los|las)(?=.{4})/, "");
  const candidates = [rawCompact, trimmedArticle].filter(
    (name) => name.length >= 4
  );

  if (
    candidates.some(
      (name) =>
        account.includes(name) ||
        (account.length >= 4 && name.includes(account))
    )
  ) {
    return true;
  }

  const tokens = distinctiveVenueTokens(venueName);
  if (tokens.length === 0) return false;
  return tokens.every((token) => account.includes(token));
}

const HTML_INSTAGRAM_URL_RE =
  /https?:\\?\/\\?\/(?:www\.|m\.)?(?:instagram\.com|instagr\.am)\\?\/[A-Za-z0-9_.%/?=&-]+/gi;

/** Extracts a venue's Instagram handle from its own homepage HTML. */
export function extractInstagramHandleFromHtml(
  html: string,
  venueName: string
): string | null {
  if (!html) return null;
  const seen = new Set<string>();
  const handles: string[] = [];

  let match: RegExpExecArray | null;
  HTML_INSTAGRAM_URL_RE.lastIndex = 0;
  while ((match = HTML_INSTAGRAM_URL_RE.exec(html)) !== null) {
    const cleanUrl = match[0].replace(/\\\//g, "/");
    const handle = normalizeInstagramHandle(cleanUrl);
    if (!handle || PLATFORM_IGNORED_HANDLES.has(handle) || seen.has(handle))
      continue;
    seen.add(handle);
    handles.push(handle);
    if (handles.length >= 12) break;
  }

  if (handles.length === 0) return null;
  const matched = handles.find((h) =>
    instagramHandleMatchesVenue(h, venueName)
  );
  if (matched) return matched;
  return handles.length === 1 ? handles[0]! : null;
}

/**
 * Tier 1: Matches an Instagram handle from BA Eventos' own D1 tables:
 * 1) verified `venue`-authority `intake_observations` that linked events to this venue,
 * 2) exact / unambiguous matches in `instagram_sources` (`authority = 'venue'`).
 */
export async function matchVenueInstagramFromD1(
  db: D1Database,
  venue: Pick<VenueInstagramCandidate, "id" | "name">,
  venueSourceUsernames?: ReadonlySet<string>
): Promise<string | null> {
  const { results } = await db
    .prepare(
      `SELECT LOWER(TRIM(o.source_username)) AS username, COUNT(DISTINCT e.id) AS evts
       FROM events e
       JOIN event_source_evidence ese ON ese.event_id = e.id
       JOIN intake_observations o ON o.id = ese.observation_id
       JOIN instagram_sources s ON LOWER(TRIM(s.username)) = LOWER(TRIM(o.source_username))
       WHERE e.venue_id = ? AND s.authority = 'venue'
       GROUP BY 1
       ORDER BY evts DESC, 1 ASC
       LIMIT 5`
    )
    .bind(venue.id)
    .all<{ username: string; evts: number }>();

  for (const row of results) {
    const handle = normalizeInstagramHandle(row.username);
    if (handle && instagramHandleMatchesVenue(handle, venue.name)) {
      return handle;
    }
  }

  if (!venueSourceUsernames || venueSourceUsernames.size === 0) return null;
  const nameCompact = compactAscii(venue.name).replace(
    /^(la|el|los|las)(?=.{4})/,
    ""
  );
  const exactMatches: string[] = [];
  const fuzzyMatches: string[] = [];

  for (const rawUsername of venueSourceUsernames) {
    const handle = normalizeInstagramHandle(rawUsername);
    if (!handle) continue;
    const handleCompact = compactAscii(handle).replace(/^cc/, "centrocultural");
    if (nameCompact.length >= 5 && handleCompact === nameCompact) {
      exactMatches.push(handle);
    } else if (
      nameCompact.length >= 6 &&
      distinctiveVenueTokens(venue.name).length >= 1 &&
      instagramHandleMatchesVenue(handle, venue.name)
    ) {
      fuzzyMatches.push(handle);
    }
  }

  if (exactMatches.length === 1) return exactMatches[0]!;
  if (exactMatches.length === 0 && fuzzyMatches.length === 1)
    return fuzzyMatches[0]!;
  return null;
}

const verificationSchema = toStandardToolSchema(
  Schema.Struct({
    handle: Schema.NullOr(Schema.String),
    confident: Schema.Boolean,
  })
);

async function defaultVerifyVenueInstagram(input: {
  venue: VenueInstagramCandidate;
  candidates: readonly SerperInstagramCandidate[];
  abortSignal?: AbortSignal;
}): Promise<{ handle: string | null; confident: boolean }> {
  try {
    const { object } = await generateObject({
      model: textModel,
      schema: verificationSchema,
      prompt: `Verify which (if any) Instagram handle officially belongs to this cultural venue in Buenos Aires.

VENUE:
- Name: ${input.venue.name}
- Neighborhood: ${input.venue.neighborhood ?? "unknown"}
- Address: ${input.venue.address ?? "unknown"}
- Website: ${input.venue.website ?? "none"}

CANDIDATES FROM GOOGLE SEARCH:
${input.candidates.map((c, i) => `[${i + 1}] @${c.handle} | Title: ${c.title} | Snippet: ${c.snippet} | URL: ${c.url}`).join("\n")}

RULES:
- Return confident=true and the exact lowercase handle (without @) ONLY if the candidate is clearly this specific Buenos Aires venue's own Instagram account.
- Reject personal accounts, unrelated bands/events, fan pages, or venues in other cities.
- If uncertain or no candidate clearly matches, set handle=null and confident=false.`,
      ...NO_THINKING,
      maxRetries: 1,
      abortSignal: combineSignals(input.abortSignal, 15_000),
    });
    return object;
  } catch {
    input.abortSignal?.throwIfAborted();
    return { handle: null, confident: false };
  }
}

function addressWordsForMatch(address: string | null): string[] {
  if (!address) return [];
  return significantTokens(address).filter(
    (t) =>
      t.length >= 4 &&
      !GENERIC_VENUE_STOP_WORDS.has(t) &&
      !/^\d+$/.test(t) &&
      t !== "calle" &&
      t !== "avenida" &&
      t !== "pasaje"
  );
}

function candidateHasLocationCorroboration(
  candidate: SerperInstagramCandidate,
  venue: VenueInstagramCandidate
): boolean {
  const text = normalizeForMatch(`${candidate.title} ${candidate.snippet}`);
  if (!text) return false;
  if (
    text.includes("buenos aires") ||
    text.includes("caba") ||
    text.includes("argentina")
  ) {
    return true;
  }
  if (venue.neighborhood) {
    const normBarrio = normalizeForMatch(venue.neighborhood);
    if (normBarrio && text.includes(normBarrio)) return true;
  }
  return addressWordsForMatch(venue.address).some((w) => text.includes(w));
}

function isSkippableVenueName(name: string): boolean {
  return (
    isAddressLikeVenueName(name) ||
    areaOnlyVenueName(name) !== null ||
    isGarbageVenueName(name)
  );
}

/** Tier 3: Searches `site:instagram.com` via Serper and validates the official venue handle. */
export async function discoverVenueInstagramFromSerper(
  venue: VenueInstagramCandidate,
  options: {
    fetchFn?: FetchLike | undefined;
    abortSignal?: AbortSignal | undefined;
    serperApiKey?: string | undefined;
    verifyFn?: VerifyVenueInstagramFn | undefined;
  } = {}
): Promise<{ handle: string | null; serperExhausted?: boolean }> {
  const apiKey = options.serperApiKey?.trim();
  if (!apiKey || isSkippableVenueName(venue.name)) {
    return { handle: null };
  }

  const fetchFn: FetchLike = options.fetchFn ?? fetchViaHttpLayer;
  const verifyFn: VerifyVenueInstagramFn =
    options.verifyFn ?? defaultVerifyVenueInstagram;
  const shortName = significantTokens(venue.name).length < 2;
  const barrioPart =
    shortName && venue.neighborhood ? ` ${venue.neighborhood}` : "";
  const query = `site:instagram.com "${venue.name.trim()}"${barrioPart} Buenos Aires`;

  let response: Response;
  try {
    response = await fetchFn("https://google.serper.dev/search", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-KEY": apiKey,
        "User-Agent": USER_AGENT,
      },
      body: JSON.stringify({ q: query, gl: "ar", hl: "es", num: 5 }),
      signal: combineSignals(options.abortSignal, 6_000),
    });
  } catch {
    options.abortSignal?.throwIfAborted();
    return { handle: null };
  }

  if (
    response.status === 400 ||
    response.status === 402 ||
    response.status === 403 ||
    response.status === 429
  ) {
    await response.body?.cancel().catch(() => {});
    return { handle: null, serperExhausted: true };
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return { handle: null };
  }

  let payload: {
    organic?: Array<{ title?: string; link?: string; snippet?: string }>;
  };
  try {
    payload = (await response.json()) as {
      organic?: Array<{ title?: string; link?: string; snippet?: string }>;
    };
  } catch {
    return { handle: null };
  }

  const seenHandles = new Set<string>();
  const candidates: SerperInstagramCandidate[] = [];
  for (const item of payload.organic ?? []) {
    if (!item.link) continue;
    const handle = normalizeInstagramHandle(item.link);
    if (
      !handle ||
      PLATFORM_IGNORED_HANDLES.has(handle) ||
      seenHandles.has(handle)
    )
      continue;
    seenHandles.add(handle);
    candidates.push({
      handle,
      title: item.title?.trim() ?? "",
      snippet: item.snippet?.trim() ?? "",
      url: item.link,
    });
  }

  if (candidates.length === 0) return { handle: null };

  const fastMatch = candidates.find(
    (c) =>
      instagramHandleMatchesVenue(c.handle, venue.name) &&
      candidateHasLocationCorroboration(c, venue)
  );
  if (fastMatch) {
    return { handle: fastMatch.handle };
  }

  const verified = await verifyFn({
    venue,
    candidates,
    ...(options.abortSignal !== undefined
      ? { abortSignal: options.abortSignal }
      : {}),
  });
  if (!verified.confident || !verified.handle) {
    return { handle: null };
  }

  const verifiedHandle = normalizeInstagramHandle(verified.handle);
  if (!verifiedHandle || !seenHandles.has(verifiedHandle)) {
    return { handle: null };
  }
  return { handle: verifiedHandle };
}

interface DiscoverVenueInstagramOptions {
  venueSourceUsernames?: ReadonlySet<string> | undefined;
  fetchFn?: FetchLike | undefined;
  abortSignal?: AbortSignal | undefined;
  serperApiKey?: string | undefined;
  skipSerper?: boolean | undefined;
  verifyFn?: VerifyVenueInstagramFn | undefined;
}

interface DiscoveredVenueInstagram {
  handle: string | null;
  source: "d1" | "website" | "serper" | null;
  skippedAddress?: boolean | undefined;
  serperExhausted?: boolean | undefined;
}

/**
 * True for a fair's account at a venue that isn't a fair. A fair held at a park or square runs its own account
 * ("feriaartesanalparquecentenario"), which isn't the place's. "Periferia" isn't a fair.
 */
function isHostedFairAccount(handle: string, venueName: string): boolean {
  const namesFair = (text: string) => /(?<!peri)feria/.test(compactAscii(text));
  return namesFair(handle) && !namesFair(venueName);
}

/**
 * Finds a venue's Instagram handle, or none when the lookup lands on the account of a fair held there. The check runs
 * on the final answer so it covers every lookup step and changes no search or verifier request.
 */
export async function discoverVenueInstagramHandle(
  db: D1Database,
  venue: VenueInstagramCandidate,
  options: DiscoverVenueInstagramOptions = {}
): Promise<DiscoveredVenueInstagram> {
  const found = await lookUpVenueInstagramHandle(db, venue, options);
  return found.handle && isHostedFairAccount(found.handle, venue.name)
    ? { ...found, handle: null, source: null }
    : found;
}

/** Runs D1 -> official website HTML -> Serper cascade to find a venue's Instagram handle. */
async function lookUpVenueInstagramHandle(
  db: D1Database,
  venue: VenueInstagramCandidate,
  options: DiscoverVenueInstagramOptions
): Promise<DiscoveredVenueInstagram> {
  options.abortSignal?.throwIfAborted();
  const skippable = isSkippableVenueName(venue.name);

  if (!skippable) {
    const d1Handle = await matchVenueInstagramFromD1(
      db,
      venue,
      options.venueSourceUsernames
    );
    if (d1Handle) {
      return { handle: d1Handle, source: "d1" };
    }
  }

  if (venue.website) {
    try {
      const fetched = await fetchSafePublicUrl(
        venue.website,
        options.fetchFn ?? fetchViaHttpLayer,
        {
          allowAnyDomain: true,
          timeoutMs: 3_000,
          abortSignal: options.abortSignal,
          headers: {
            "User-Agent": USER_AGENT,
            Accept: "text/html,application/xhtml+xml",
          },
        }
      );
      if (fetched) {
        if (fetched.response.ok) {
          const contentType =
            fetched.response.headers.get("content-type") ?? "";
          if (
            contentType.includes("text/html") ||
            contentType.includes("text/plain")
          ) {
            const html = await readBoundedText(fetched.response);
            const htmlHandle = extractInstagramHandleFromHtml(html, venue.name);
            if (htmlHandle) {
              return { handle: htmlHandle, source: "website" };
            }
          } else {
            await fetched.response.body?.cancel().catch(() => {});
          }
        } else {
          await fetched.response.body?.cancel().catch(() => {});
        }
      }
    } catch {
      options.abortSignal?.throwIfAborted();
    }
  }

  if (skippable) {
    return { handle: null, source: null, skippedAddress: true };
  }

  if (!options.skipSerper) {
    const serper = await discoverVenueInstagramFromSerper(venue, {
      fetchFn: options.fetchFn,
      abortSignal: options.abortSignal,
      serperApiKey: options.serperApiKey,
      verifyFn: options.verifyFn,
    });
    if (serper.handle) {
      return {
        handle: serper.handle,
        source: "serper",
        serperExhausted: serper.serperExhausted,
      };
    }
    if (serper.serperExhausted) {
      return { handle: null, source: null, serperExhausted: true };
    }
  }

  return { handle: null, source: null };
}

/** Writes `venues.instagram_handle` only when currently NULL or blank. */
export async function persistVenueInstagramIfEmpty(
  db: D1Database,
  venueId: string,
  handle: string,
  nowMs = Date.now()
): Promise<boolean> {
  if (isProcessReadOnly()) return false;
  const normalized = normalizeInstagramHandle(handle);
  if (!normalized) return false;
  const nowIso = new Date(nowMs).toISOString();
  const result = await db
    .prepare(
      `UPDATE venues
       SET instagram_handle = ?, updated_at = ?
       WHERE id = ? AND (instagram_handle IS NULL OR trim(instagram_handle) = '')`
    )
    .bind(normalized, nowIso, venueId)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

export interface BatchVenueInstagramResult {
  selected: number;
  updated: number;
  fromD1: number;
  fromWebsite: number;
  fromSerper: number;
  skippedAddress: number;
  notFound: number;
  serperExhausted: boolean;
  nextAfterId: string | null;
}

/** Backfills missing `venues.instagram_handle` values in keyset-paginated batches. */
export async function enrichVenueInstagramsBatch(
  db: D1Database,
  options: {
    limit?: number | undefined;
    scope?: "active" | "in_scope" | "all" | undefined;
    afterId?: string | undefined;
    skipSerper?: boolean | undefined;
    serperApiKey?: string | undefined;
    fetchFn?: FetchLike | undefined;
    verifyFn?: VerifyVenueInstagramFn | undefined;
    nowMs?: number | undefined;
    abortSignal?: AbortSignal | undefined;
  } = {}
): Promise<BatchVenueInstagramResult> {
  if (isProcessReadOnly()) {
    return {
      selected: 0,
      updated: 0,
      fromD1: 0,
      fromWebsite: 0,
      fromSerper: 0,
      skippedAddress: 0,
      notFound: 0,
      serperExhausted: false,
      nextAfterId: null,
    };
  }

  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const scope = options.scope ?? "active";
  const skipSerper = Boolean(options.skipSerper);
  const maxLimit = skipSerper ? 100 : 50;
  const limit = Math.max(1, Math.min(options.limit ?? maxLimit, maxLimit));
  const afterId = options.afterId ?? "";

  const { results: sourceRows } = await db
    .prepare(
      `SELECT LOWER(TRIM(username)) AS username FROM instagram_sources WHERE authority = 'venue'`
    )
    .all<{ username: string }>();
  const venueSourceUsernames = new Set(
    sourceRows.map((r) => r.username).filter(Boolean)
  );

  let scopeClause = "";
  const bindings: unknown[] = [afterId];
  if (scope === "active") {
    scopeClause = `AND EXISTS (
      SELECT 1 FROM events e
      WHERE e.venue_id = v.id
        AND e.status = 'scheduled'
        AND e.scope = 'in'
        AND e.starts_at >= ?
    )`;
    bindings.push(nowIso);
  } else if (scope === "in_scope") {
    scopeClause = `AND EXISTS (
      SELECT 1 FROM events e
      WHERE e.venue_id = v.id
        AND e.scope = 'in'
    )`;
  }
  bindings.push(limit);

  const { results } = await db
    .prepare(
      `SELECT v.id, v.name, v.neighborhood, v.address, v.website
       FROM venues v
       WHERE (v.instagram_handle IS NULL OR trim(v.instagram_handle) = '')
         AND v.id > ?
         ${scopeClause}
       ORDER BY v.id ASC
       LIMIT ?`
    )
    .bind(...bindings)
    .all<VenueInstagramCandidate>();

  const summary: BatchVenueInstagramResult = {
    selected: results.length,
    updated: 0,
    fromD1: 0,
    fromWebsite: 0,
    fromSerper: 0,
    skippedAddress: 0,
    notFound: 0,
    serperExhausted: false,
    nextAfterId:
      results.length === limit ? results[results.length - 1]!.id : null,
  };

  let serperDisabled = skipSerper;
  const concurrency = 5;
  for (let i = 0; i < results.length; i += concurrency) {
    if (options.abortSignal?.aborted) break;
    const chunk = results.slice(i, i + concurrency);
    const skipChunkSerper = serperDisabled;
    const outcomes = await Promise.all(
      chunk.map(async (venue) => {
        const res = await discoverVenueInstagramHandle(db, venue, {
          venueSourceUsernames,
          fetchFn: options.fetchFn,
          abortSignal: options.abortSignal,
          serperApiKey: skipChunkSerper ? undefined : options.serperApiKey,
          skipSerper: skipChunkSerper,
          verifyFn: options.verifyFn,
        });

        if (res.handle) {
          const changed = await persistVenueInstagramIfEmpty(
            db,
            venue.id,
            res.handle,
            nowMs
          );
          return { ...res, changed };
        }
        return { ...res, changed: false };
      })
    );
    if (outcomes.some((o) => o.serperExhausted)) {
      serperDisabled = true;
      summary.serperExhausted = true;
    }
    for (const outcome of outcomes) {
      if (outcome.handle && outcome.changed) {
        summary.updated++;
        if (outcome.source === "d1") summary.fromD1++;
        else if (outcome.source === "website") summary.fromWebsite++;
        else if (outcome.source === "serper") summary.fromSerper++;
      } else if (outcome.skippedAddress) {
        summary.skippedAddress++;
      } else if (!outcome.handle) {
        summary.notFound++;
      }
    }
  }

  return summary;
}
