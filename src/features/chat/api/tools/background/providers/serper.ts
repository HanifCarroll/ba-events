/**
 * Serper.dev Google Search JSON fallback for hyper-local BA artists/musicians
 * and missed theater/film listings where free structured databases have gaps.
 */

import {
  USER_AGENT,
  cleanText,
  combineSignals,
  domainOf,
  isBoilerplateDescription,
  parseSafePublicHttpsUrl,
} from '../http.ts'
import type { BackgroundQueryContext, BackgroundSnippet, FetchLike } from '../types.ts'

const MAX_SERPER_SNIPPETS = 2

const PREFERRED_DOMAINS = [
  'alternativateatral.com',
  'cinenacional.com',
  'themoviedb.org',
  'filmaffinity.com',
  'imdb.com',
  'letterboxd.com',
  'bandcamp.com',
  'indiehoy.com',
  'pagina12.com.ar',
  'lanacion.com.ar',
  'clarin.com',
  'complejoteatral.gob.ar',
  'es.wikipedia.org',
  'en.wikipedia.org',
  'spotify.com',
  'music.apple.com',
]

const LOW_SIGNAL_SOCIAL_DOMAINS = ['instagram.com', 'facebook.com', 'tiktok.com', 'x.com', 'twitter.com']

const SOCIAL_SHELL_RE =
  /(\bfollowers,\s*[\d,.]+\s*following\b|\bsee instagram photos and videos\b|\bcreate an account or log in\b|\biniciar sesi[oó]n\b|\búnete a facebook\b)/i

interface SerperResponse {
  knowledgeGraph?: {
    title?: string
    description?: string
    descriptionLink?: string
    website?: string
  }
  organic?: Array<{
    title?: string
    link?: string
    snippet?: string
  }>
}

export function buildSerperQuery(ctx: BackgroundQueryContext): string {
  const subject = ctx.subject.trim()
  const creator = ctx.creator ? ` ${ctx.creator.trim()}` : ''
  const isEs = ctx.locale === 'es'

  if (ctx.kind === 'venue') {
    return `${subject} Buenos Aires`
  }

  if (ctx.kind === 'work') {
    switch (ctx.workType) {
      case 'film':
        return isEs
          ? `${subject}${creator} película sinopsis`
          : `${subject}${creator} film synopsis`
      case 'theater':
      case 'dance':
        return isEs
          ? `${subject}${creator} obra teatro Buenos Aires`
          : `${subject}${creator} theater play Buenos Aires`
      case 'literature':
        return isEs
          ? `${subject}${creator} libro sinopsis`
          : `${subject}${creator} book synopsis`
      case 'exhibition':
        return isEs
          ? `${subject}${creator} muestra exposición Buenos Aires`
          : `${subject}${creator} exhibition Buenos Aires`
      case 'music':
        return isEs
          ? `${subject}${creator} música OR banda OR jazz Buenos Aires`
          : `${subject}${creator} music OR band OR jazz Buenos Aires`
      default:
        return `${subject}${creator} Buenos Aires`
    }
  }

  return isEs
    ? `${subject} música OR banda OR jazz OR artista Buenos Aires OR Argentina`
    : `${subject} music OR band OR jazz OR artist Argentina`
}

function rankDomain(domain: string, excerpt: string): number {
  if (PREFERRED_DOMAINS.some((allowed) => domain === allowed || domain.endsWith(`.${allowed}`))) {
    return 100
  }
  if (LOW_SIGNAL_SOCIAL_DOMAINS.some((soc) => domain === soc || domain.endsWith(`.${soc}`))) {
    return SOCIAL_SHELL_RE.test(excerpt) ? -50 : 10
  }
  return 40
}

export async function fetchSerperSnippets(
  ctx: BackgroundQueryContext,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal,
  apiKey = process.env.SERPER_API_KEY
): Promise<BackgroundSnippet[]> {
  const key = apiKey?.trim()
  if (!key) return []

  try {
    const response = await fetchFn('https://google.serper.dev/search', {
      method: 'POST',
      headers: {
        'X-API-KEY': key,
        'Content-Type': 'application/json',
        'User-Agent': USER_AGENT,
      },
      body: JSON.stringify({
        q: buildSerperQuery(ctx),
        gl: 'ar',
        hl: ctx.locale,
        num: 6,
      }),
      signal: combineSignals(abortSignal, 3_000),
    })
    if (!response.ok) return []
    const payload = (await response.json()) as SerperResponse

    const candidates: Array<{ snippet: BackgroundSnippet; score: number }> = []

    const kg = payload.knowledgeGraph
    if (kg?.description) {
      const kgUrl = parseSafePublicHttpsUrl(kg.descriptionLink ?? kg.website)
      const kgExcerpt = cleanText(kg.description)
      if (kgUrl && kgExcerpt.length >= 30 && !isBoilerplateDescription(kgExcerpt)) {
        const domain = domainOf(kgUrl)
        candidates.push({
          score: rankDomain(domain, kgExcerpt) + 20,
          snippet: {
            sourceTitle: cleanText(kg.title ?? ctx.subject, 120),
            sourceDomain: domain,
            sourceUrl: kgUrl.toString(),
            excerpt: kgExcerpt,
          },
        })
      }
    }

    for (const [idx, item] of (payload.organic ?? []).entries()) {
      const safeUrl = parseSafePublicHttpsUrl(item.link)
      if (!safeUrl) continue
      const title = cleanText(item.title ?? '', 120)
      const excerpt = cleanText(item.snippet ?? '')
      if (!title || excerpt.length < 30 || isBoilerplateDescription(excerpt)) continue
      const domain = domainOf(safeUrl)
      const domainScore = rankDomain(domain, excerpt)
      if (domainScore < 0) continue
      candidates.push({
        score: domainScore - idx * 3,
        snippet: {
          sourceTitle: title,
          sourceDomain: domain,
          sourceUrl: safeUrl.toString(),
          excerpt,
        },
      })
    }

    candidates.sort((a, b) => b.score - a.score)

    const snippets: BackgroundSnippet[] = []
    const seenDomains = new Set<string>()
    for (const candidate of candidates) {
      if (snippets.length >= MAX_SERPER_SNIPPETS) break
      if (seenDomains.has(candidate.snippet.sourceDomain)) continue
      seenDomains.add(candidate.snippet.sourceDomain)
      snippets.push(candidate.snippet)
    }

    return snippets
  } catch {
    abortSignal?.throwIfAborted()
    return []
  }
}
