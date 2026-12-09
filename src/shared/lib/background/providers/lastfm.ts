/**
 * Last.fm artist metadata lookup (bio summary, community tags, similar artists).
 * Optional LASTFM_API_KEY; cleanly returns null when unconfigured.
 */

import {
  USER_AGENT,
  cleanText,
  combineSignals,
  normalizeForMatch,
  parseSafePublicHttpsUrl,
  stripHtml,
} from '../http.ts'
import type { BackgroundQueryContext, FetchLike, ProviderSnippetMatch } from '../types.ts'

interface LastfmArtistResponse {
  artist?: {
    name?: string
    url?: string
    tags?: { tag?: Array<{ name?: string }> }
    similar?: { artist?: Array<{ name?: string }> }
    bio?: { summary?: string }
  }
}

export function cleanLastfmBio(raw: string | undefined): string {
  if (!raw) return ''
  const withoutReadMore = raw.replace(/<a\b[^>]*>\s*Read more on Last\.fm\s*<\/a>\.?/gi, '')
  return cleanText(stripHtml(withoutReadMore))
}

export async function fetchLastfmArtistSnippet(
  ctx: BackgroundQueryContext,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal,
  apiKey = process.env.LASTFM_API_KEY
): Promise<ProviderSnippetMatch | null> {
  if (ctx.kind !== 'artist' && !(ctx.kind === 'work' && ctx.workType === 'music')) {
    return null
  }
  const key = apiKey?.trim()
  if (!key) return null

  const subject = ctx.subject.trim()
  if (!subject) return null
  const url = `https://ws.audioscrobbler.com/2.0/?method=artist.getinfo&artist=${encodeURIComponent(subject)}&autocorrect=1&api_key=${encodeURIComponent(key)}&format=json`

  try {
    const response = await fetchFn(url, {
      method: 'GET',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
      signal: combineSignals(abortSignal, 2_500),
    })
    if (!response.ok) return null
    const data = (await response.json()) as LastfmArtistResponse
    const artist = data.artist
    if (!artist?.name) return null

    const normSubject = normalizeForMatch(subject)
    const normName = normalizeForMatch(artist.name)
    if (!normName || (normName !== normSubject && !normName.includes(normSubject) && !normSubject.includes(normName))) {
      return null
    }

    const bio = cleanLastfmBio(artist.bio?.summary)
    const tags = (artist.tags?.tag ?? [])
      .map((t) => t.name?.trim())
      .filter((t): t is string => typeof t === 'string' && t.length > 0 && t.toLowerCase() !== 'seen live')
      .slice(0, 4)

    if (bio.length < 30 && tags.length === 0) return null

    const similar = (artist.similar?.artist ?? [])
      .map((a) => a.name?.trim())
      .filter((n): n is string => Boolean(n))
      .slice(0, 3)

    const parts: string[] = []
    if (bio.length >= 30) {
      parts.push(bio)
    } else {
      parts.push(`${artist.name} (${tags.join(', ')})`)
    }
    if (tags.length > 0 && bio.length >= 30) {
      parts.push(`Tags: ${tags.join(', ')}`)
    }
    if (similar.length > 0 && parts.join(' ').length < 240) {
      parts.push(`Similar: ${similar.join(', ')}`)
    }

    const excerpt = cleanText(parts.join('. '))
    if (excerpt.length < 25) return null

    const isAr = /\b(argentin|buenos aires|porteñ|la plata|c[oó]rdoba|rosario|mendoza)\b/i.test(`${bio} ${tags.join(' ')}`)
    const confirmed = isAr && (tags.length > 0 || bio.length >= 60)
    const sourceUrl = parseSafePublicHttpsUrl(artist.url)?.toString() ?? 'https://www.last.fm/'

    return {
      snippet: {
        sourceTitle: artist.name.trim(),
        sourceDomain: 'last.fm',
        sourceUrl,
        excerpt,
      },
      confirmed,
      metadata: {
        canonicalTitle: artist.name.trim(),
        ...(tags.length > 0 ? { genres: tags } : {}),
        externalUrl: sourceUrl,
        ...(confirmed ? { matchSignals: ['lastfm_ar_match'] } : {}),
      },
    }
  } catch {
    abortSignal?.throwIfAborted()
    return null
  }
}
