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
} from '../http.ts'
import type { FetchLike } from '../types.ts'

export const EXA_CONTENTS_URL = 'https://api.exa.ai/contents'
const MAX_EXA_URLS_PER_EVENT = 2
const EXA_MAX_CHARACTERS = 1800
const EXA_EXCERPT_CHARS = 650

const EXCLUDED_EXA_DOMAINS = [
  // Social shells (rarely index clean article copy and often hit login walls)
  'instagram.com',
  'facebook.com',
  'tiktok.com',
  'x.com',
  'twitter.com',
  // Video / streaming shells (prefer metadata links rather than page scrapes)
  'youtube.com',
  'youtu.be',
  'open.spotify.com',
  'spotify.com',
  'music.apple.com',
  // Google redirectors
  'google.com',
  'google.com.ar',
  // Ticketing-only sellers
  'passline.com',
  'venti.com.ar',
  'alpogo.com',
  'eventbrite.com',
  'eventbrite.com.ar',
  'entradasba.buenosaires.gob.ar',
  'tickethoy.com',
  'plateanet.com',
  'fanz.com.ar',
  'ticketek.com.ar',
  'allaccess.com.ar',
  'tuentrada.com',
  'entradauno.com',
  'centralticket.net',
  'etickets.com.ar',
] as const

function matchesDomainOrSubdomain(domain: string, domains: readonly string[]): boolean {
  return domains.some((excluded) => domain === excluded || domain.endsWith(`.${excluded}`))
}

export function isEligibleForExaContents(rawUrl: string | null | undefined): boolean {
  const parsed = parseSafePublicHttpsUrl(rawUrl)
  if (!parsed) return false
  return !matchesDomainOrSubdomain(domainOf(parsed), EXCLUDED_EXA_DOMAINS)
}

export interface ExaContentSnippet {
  title: string
  text: string
}

interface ExaContentsResponse {
  results?: Array<{
    url?: string
    id?: string
    title?: string
    text?: string
  }>
}

export async function fetchExaContentsSnippets(
  urls: readonly string[],
  fetchFn: FetchLike,
  abortSignal?: AbortSignal,
  apiKey = process.env.EXA_API_KEY
): Promise<Map<string, ExaContentSnippet>> {
  const results = new Map<string, ExaContentSnippet>()
  const key = apiKey?.trim()
  if (!key) return results

  const eligibleUrls: string[] = []
  const seen = new Set<string>()
  for (const raw of urls) {
    if (!isEligibleForExaContents(raw)) continue
    const parsed = parseSafePublicHttpsUrl(raw)
    if (!parsed) continue
    const normalized = parsed.toString()
    if (seen.has(normalized)) continue
    seen.add(normalized)
    eligibleUrls.push(normalized)
    if (eligibleUrls.length >= MAX_EXA_URLS_PER_EVENT) break
  }

  if (eligibleUrls.length === 0) return results

  try {
    const response = await fetchFn(EXA_CONTENTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': key,
        'User-Agent': USER_AGENT,
      },
      body: JSON.stringify({
        urls: eligibleUrls,
        text: { maxCharacters: EXA_MAX_CHARACTERS },
      }),
      signal: combineSignals(abortSignal, 4_500),
    })
    if (!response.ok) return results

    const payload = (await response.json()) as ExaContentsResponse
    for (const [idx, item] of (payload.results ?? []).entries()) {
      const cleaned = cleanText(item.text ?? '', EXA_EXCERPT_CHARS)
      if (cleaned.length < 60 || isBoilerplateDescription(cleaned)) continue

      const entry: ExaContentSnippet = {
        title: cleanText(item.title ?? '', 120),
        text: cleaned,
      }

      const returnedParsed = parseSafePublicHttpsUrl(item.url ?? item.id)
      if (returnedParsed) {
        results.set(returnedParsed.toString(), entry)
      }
      const requestedUrl = eligibleUrls[idx]
      if (requestedUrl && !results.has(requestedUrl)) {
        results.set(requestedUrl, entry)
      }
    }
  } catch {
    abortSignal?.throwIfAborted()
  }

  return results
}
