import { readAppConfig } from "#shared/lib/effect/config.ts";
/**
 * Exa Contents API provider used as a low-cost targeted snippet-expansion step
 * when Serper returns promising non-social cultural URLs whose 2-line Google snippet
 * was too thin to confirm subject + venue/creator.
 *
 * Uses a single content type (`text`, capped) with default cache fallback ($1 / 1,000 pages)
 * and never crawls social/streaming/ticketing shells or private addresses.
 */

import {
  USER_AGENT,
  cleanText,
  combineSignals,
  domainOf,
  isBoilerplateDescription,
  parseSafePublicHttpsUrl,
} from "../http.ts";
import type { FetchLike } from "../types.ts";

export const EXA_CONTENTS_URL = "https://api.exa.ai/contents";
const MAX_EXA_URLS_PER_EVENT = 2;
const EXA_MAX_CHARACTERS = 1800;
const EXA_EXCERPT_CHARS = 650;

const EXCLUDED_EXA_DOMAINS = [
  // Social & link-in-bio shells (rarely index clean article copy and often hit login walls)
  "instagram.com",
  "facebook.com",
  "tiktok.com",
  "x.com",
  "twitter.com",
  "threads.net",
  "threads.com",
  "linkedin.com",
  "linktr.ee",
  // Video / streaming shells (prefer metadata links rather than page scrapes)
  "youtube.com",
  "youtu.be",
  "open.spotify.com",
  "spotify.com",
  "music.apple.com",
  // Google redirectors
  "google.com",
  "google.com.ar",
  // Ticketing-only sellers
  "passline.com",
  "venti.com.ar",
  "alpogo.com",
  "eventbrite.com",
  "eventbrite.com.ar",
  "entradasba.buenosaires.gob.ar",
  "tickethoy.com",
  "plateanet.com",
  "fanz.com.ar",
  "ticketek.com.ar",
  "allaccess.com.ar",
  "tuentrada.com",
  "entradauno.com",
  "centralticket.net",
  "etickets.com.ar",
] as const;

function matchesDomainOrSubdomain(
  domain: string,
  domains: readonly string[]
): boolean {
  return domains.some(
    (excluded) => domain === excluded || domain.endsWith(`.${excluded}`)
  );
}

export function isEligibleForExaContents(
  rawUrl: string | null | undefined
): boolean {
  const parsed = parseSafePublicHttpsUrl(rawUrl);
  if (!parsed) return false;
  return !matchesDomainOrSubdomain(domainOf(parsed), EXCLUDED_EXA_DOMAINS);
}

export interface ExaContentSnippet {
  title: string;
  text: string;
}

export interface ExaContentsFetchResult {
  snippets: Map<string, ExaContentSnippet>;
  quotaOrRateLimited: boolean;
}

interface ExaContentsResponse {
  results?: Array<{
    url?: string;
    id?: string;
    title?: string;
    text?: string;
  }>;
}

function canonicalExaKey(url: URL): string {
  const path = url.pathname.replace(/\/+$/, "") || "/";
  return `${domainOf(url)}${path}${url.search}`;
}

export async function fetchExaContentsWithStatus(
  urls: readonly string[],
  fetchFn: FetchLike,
  abortSignal?: AbortSignal,
  apiKey = readAppConfig().exaApiKey
): Promise<ExaContentsFetchResult> {
  const snippets = new Map<string, ExaContentSnippet>();
  const key = apiKey?.trim();
  if (!key) return { snippets, quotaOrRateLimited: false };

  const eligibleUrls: string[] = [];
  const canonicalToRequested = new Map<string, string>();
  const seen = new Set<string>();
  for (const raw of urls) {
    if (!isEligibleForExaContents(raw)) continue;
    const parsed = parseSafePublicHttpsUrl(raw);
    if (!parsed) continue;
    const normalized = parsed.toString();
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    eligibleUrls.push(normalized);
    const canonical = canonicalExaKey(parsed);
    if (!canonicalToRequested.has(canonical)) {
      canonicalToRequested.set(canonical, normalized);
    }
    if (eligibleUrls.length >= MAX_EXA_URLS_PER_EVENT) break;
  }

  if (eligibleUrls.length === 0) return { snippets, quotaOrRateLimited: false };

  try {
    const response = await fetchFn(EXA_CONTENTS_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": key,
        "User-Agent": USER_AGENT,
      },
      body: JSON.stringify({
        urls: eligibleUrls,
        text: { maxCharacters: EXA_MAX_CHARACTERS },
      }),
      signal: combineSignals(abortSignal, 4_000),
    });
    if (!response.ok) {
      const quotaOrRateLimited =
        response.status === 402 || response.status === 429;
      console.warn("[exa-contents] HTTP", response.status);
      return { snippets, quotaOrRateLimited };
    }

    const payload = (await response.json()) as ExaContentsResponse;
    const items = payload.results ?? [];
    for (const [idx, item] of items.entries()) {
      const cleaned = cleanText(item.text ?? "", EXA_EXCERPT_CHARS);
      if (cleaned.length < 60 || isBoilerplateDescription(cleaned)) continue;

      const entry: ExaContentSnippet = {
        title: cleanText(item.title ?? "", 120),
        text: cleaned,
      };

      const returnedParsed = parseSafePublicHttpsUrl(item.url ?? item.id);
      if (returnedParsed) {
        snippets.set(returnedParsed.toString(), entry);
        const matchedRequested = canonicalToRequested.get(
          canonicalExaKey(returnedParsed)
        );
        if (matchedRequested) {
          snippets.set(matchedRequested, entry);
        }
      } else if (
        !item.url &&
        !item.id &&
        items.length === eligibleUrls.length
      ) {
        const requestedUrl = eligibleUrls[idx];
        if (requestedUrl) snippets.set(requestedUrl, entry);
      }
    }
    return { snippets, quotaOrRateLimited: false };
  } catch {
    abortSignal?.throwIfAborted();
    return { snippets, quotaOrRateLimited: false };
  }
}

export async function fetchExaContentsSnippets(
  urls: readonly string[],
  fetchFn: FetchLike,
  abortSignal?: AbortSignal,
  apiKey = readAppConfig().exaApiKey
): Promise<Map<string, ExaContentSnippet>> {
  const { snippets } = await fetchExaContentsWithStatus(
    urls,
    fetchFn,
    abortSignal,
    apiKey
  );
  return snippets;
}
