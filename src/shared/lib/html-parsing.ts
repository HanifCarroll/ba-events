/**
 * Shared HTML Parsing Utilities
 *
 * Provides reusable functions for extracting structured data from HTML content.
 * Used by scrapers to extract JSON-LD, __NEXT_DATA__, and other embedded data.
 *
 * These utilities work with fetch + HTML parsing (no Playwright needed) for
 * serverless compatibility.
 */

import { Effect } from "effect";

import { effectFetchOrDefault, httpErrorMessage } from "./effect/http.ts";
import { HttpError } from "./errors.ts";

/**
 * Extract all JSON-LD structured data from HTML
 * Returns array of parsed JSON objects from <script type="application/ld+json"> tags
 */
export function extractJsonLd(html: string): unknown[] {
  const pattern =
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  const results: unknown[] = [];
  let match;

  while ((match = pattern.exec(html)) !== null) {
    try {
      results.push(JSON.parse(match[1].trim()));
    } catch {
      // Skip invalid JSON
    }
  }

  return results;
}

/**
 * Find JSON-LD data matching a Schema.org type
 * Handles both direct objects and @graph arrays
 */
export function findJsonLdByType(html: string, schemaType: string): unknown {
  const allData = extractJsonLd(html);

  for (const data of allData) {
    if (typeof data === "object" && data !== null) {
      const obj = data as Record<string, unknown>;

      // Direct type match
      if (obj["@type"] === schemaType) return data;

      // Handle @graph arrays
      if (Array.isArray(obj["@graph"])) {
        const graph = obj["@graph"] as Record<string, unknown>[];
        const found = graph.find((item) => item["@type"] === schemaType);
        if (found) return found;
      }
    }
  }

  return null;
}

/**
 * Extract __NEXT_DATA__ from Next.js pages
 * Returns the parsed JSON object from the #__NEXT_DATA__ script tag
 */
export function extractNextData(html: string): unknown {
  const match = html.match(
    /<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i
  );
  if (!match) return null;

  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

/**
 * Navigate a nested object path safely
 * Returns undefined if any part of the path doesn't exist
 *
 * @example
 * getNestedValue(obj, 'props.pageProps.event') // obj.props.pageProps.event
 */
export function getNestedValue(obj: unknown, path: string): unknown {
  return path.split(".").reduce((current, key) => {
    if (current && typeof current === "object" && key in current) {
      return (current as Record<string, unknown>)[key];
    }
    return undefined;
  }, obj);
}

/**
 * Venue data extracted from HTML
 */
export interface ExtractedVenue {
  name: string;
  address: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

/**
 * Extract venue data from JSON-LD Event location
 * Looks for Event type with a Place location
 */
export function extractVenueFromJsonLdEvent(
  html: string
): ExtractedVenue | null {
  const eventData = findJsonLdByType(html, "Event") as Record<
    string,
    unknown
  > | null;
  if (!eventData?.location) return null;

  const loc = eventData.location as Record<string, unknown>;
  if (loc["@type"] !== "Place" || !loc.name) return null;

  const address = loc.address as Record<string, unknown> | string | undefined;

  return {
    name: loc.name as string,
    address:
      typeof address === "string"
        ? address
        : (address?.streetAddress as string) || null,
    latitude:
      ((loc.geo as Record<string, unknown>)?.latitude as number | null) ?? null,
    longitude:
      ((loc.geo as Record<string, unknown>)?.longitude as number | null) ??
      null,
  };
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  quot: '"',
  apos: "'",
  lt: "<",
  gt: ">",
  aacute: "á",
  eacute: "é",
  iacute: "í",
  oacute: "ó",
  uacute: "ú",
  ntilde: "ñ",
  uuml: "ü",
  Aacute: "Á",
  Eacute: "É",
  Iacute: "Í",
  Oacute: "Ó",
  Uacute: "Ú",
  Ntilde: "Ñ",
  Uuml: "Ü",
  iquest: "¿",
  iexcl: "¡",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  ldquo: '"',
  rdquo: '"',
  lsquo: "'",
  rsquo: "'",
  ordm: "º",
  ordf: "ª",
};

/** Decode common named, hex, and decimal HTML entities in a single pass (no double-decoding). */
export function decodeHtmlEntities(text: string): string {
  return text.replace(
    /&(?:#x([0-9a-f]+)|#(\d+)|([a-zA-Z]+));/gi,
    (full, hex?: string, dec?: string, name?: string) => {
      if (hex !== undefined) {
        const n = Number.parseInt(hex, 16);
        return Number.isFinite(n) &&
          (n === 9 || n === 10 || n === 13 || (n >= 32 && n <= 0x10ffff))
          ? String.fromCodePoint(n)
          : full;
      }
      if (dec !== undefined) {
        const n = Number(dec);
        return Number.isFinite(n) &&
          (n === 9 || n === 10 || n === 13 || (n >= 32 && n <= 0x10ffff))
          ? String.fromCodePoint(n)
          : full;
      }
      if (name !== undefined) {
        if (Object.hasOwn(NAMED_HTML_ENTITIES, name)) {
          return NAMED_HTML_ENTITIES[name];
        }
        const lower = name.toLowerCase();
        return Object.hasOwn(NAMED_HTML_ENTITIES, lower)
          ? NAMED_HTML_ENTITIES[lower]
          : full;
      }
      return full;
    }
  );
}

/** Remove non-content HTML blocks and markup tags. */
export function stripHtml(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg|head)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ");
}

/** Extract raw `<title>` text from HTML. */
export function extractRawTitle(html: string): string | null {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match?.[1] ?? null;
}

/** Recognize Cloudflare/Imperva interstitial titles. */
export function isBotChallengeTitle(title: string | null | undefined): boolean {
  return /^(?:Just a moment\.{3}|Request Rejected|Attention Required!?\s*\|\s*Cloudflare)$/i.test(
    (title ?? "").trim()
  );
}

/** Recognize Cloudflare/Imperva bot-protection body markers (pair with a short-page guard on real sites). */
export const BOT_CHALLENGE_BODY_MARKER_RE = /cf[-_]chl|incapsula incident id/i;

export function hasBotChallengeBodyMarker(htmlOrText: string): boolean {
  return BOT_CHALLENGE_BODY_MARKER_RE.test(htmlOrText);
}

/** Recognize Cloudflare/bot-verification challenge pages from raw HTML. */
export function isBotChallengeHtml(html: string): boolean {
  return (
    /<title[^>]*>\s*(?:Just a moment|Attention Required!?\s*\|\s*Cloudflare|Request Rejected)/i.test(
      html
    ) ||
    /cf-browser-verification|challenge-platform/i.test(html) ||
    /Enable JavaScript and cookies to continue/i.test(html)
  );
}

/** Recognize Cloudflare/bot-verification challenges from rendered title + visible text. */
export function isBotChallengeSnapshot(
  title: string | null | undefined,
  visibleText: string
): boolean {
  if (isBotChallengeTitle(title)) return true;
  const combined = `${title ?? ""}\n${visibleText}`;
  return /just a moment|attention required|cf-browser-verification|checking your browser|enable javascript and cookies to continue|incapsula incident id/i.test(
    combined
  );
}

/**
 * Extract meta tag content by name or property (handles either attribute order
 * and preserves apostrophes inside double-quoted attributes or vice versa).
 *
 * @example
 * extractMetaContent(html, 'description') // <meta name="description" content="...">
 */
export function extractMetaContent(
  html: string,
  nameOrProp: string
): string | null {
  const escaped = nameOrProp.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re1 = new RegExp(
    `<meta[^>]+(?:name|property)=["']${escaped}["'][^>]+content=(["'])((?:(?!\\1)[^>])+)\\1`,
    "i"
  );
  const re2 = new RegExp(
    `<meta[^>]+content=(["'])((?:(?!\\1)[^>])+)\\1[^>]+(?:name|property)=["']${escaped}["']`,
    "i"
  );
  const match = html.match(re1) ?? html.match(re2);
  return match?.[2] ?? null;
}

/**
 * Extract meta tag content by property (for Open Graph tags)
 *
 * @example
 * extractMetaProperty(html, 'og:title') // <meta property="og:title" content="...">
 */
export function extractMetaProperty(
  html: string,
  property: string
): string | null {
  return extractMetaContent(html, property);
}

/**
 * Standard browser-like headers for web scraping
 * Mimics a real Chrome browser to avoid being blocked
 */
export const browserHeaders = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.5",
};

/**
 * Fetch HTML content from a URL with browser-like headers.
 * Throws HttpError for HTTP errors (404, 500, etc.) to allow callers to distinguish error types.
 * Returns null only for network errors (no response received).
 */
class HtmlFetchError extends Error {
  readonly _tag = "HtmlFetchError";
}

export async function fetchHtml(url: string): Promise<string | null> {
  const program = Effect.gen(function* () {
    const response = yield* effectFetchOrDefault(url, {
      headers: browserHeaders,
    }).pipe(
      Effect.mapError((error) => new HtmlFetchError(httpErrorMessage(error)))
    );

    if (!response.ok) {
      return yield* Effect.fail(
        new HttpError(response.status, response.statusText, url)
      );
    }

    return yield* Effect.tryPromise({
      try: () => response.text(),
      catch: (error) =>
        new HtmlFetchError(
          error instanceof Error ? error.message : String(error)
        ),
    });
  });

  try {
    return await Effect.runPromise(program);
  } catch (error) {
    // Re-throw HttpError as-is for upstream handling; network errors, timeouts,
    // and body-read failures preserve the historical null fallback.
    if (error instanceof HttpError) throw error;
    console.log(`[HTML Fetch] Failed to fetch ${url}:`, error);
    return null;
  }
}
