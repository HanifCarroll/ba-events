/**
 * Serper.dev Google Search JSON fallback for hyper-local BA artists/musicians,
 * gallery exhibitions, and missed theater/film listings where free structured
 * databases have gaps. Also captures Bandcamp/Apple Music outbound links.
 */

import {
  USER_AGENT,
  cleanText,
  combineSignals,
  domainOf,
  isBoilerplateDescription,
  parseSafePublicHttpsUrl,
} from '../http.ts'
import type {
  BackgroundQueryContext,
  BackgroundSnippet,
  FetchLike,
  ProviderPreviewLinks,
} from '../types.ts'

const MAX_SERPER_SNIPPETS = 2

export const PREFERRED_DOMAINS = [
  'alternativateatral.com',
  'cinenacional.com',
  'themoviedb.org',
  'filmaffinity.com',
  'imdb.com',
  'letterboxd.com',
  'mubi.com',
  'escribiendocine.com',
  'otroscines.com',
  'bandcamp.com',
  'rock.com.ar',
  'indiehoy.com',
  'discogs.com',
  'arteinformado.com',
  'arte-online.net',
  'ramona.org.ar',
  'pagina12.com.ar',
  'lanacion.com.ar',
  'clarin.com',
  'tiempoar.com.ar',
  'complejoteatral.gob.ar',
  'cultura.gob.ar',
  'buenosaires.gob.ar',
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
  const venue = ctx.venueName ? ` ${ctx.venueName.trim()}` : ''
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
          ? `${subject}${creator}${venue} muestra exposición Buenos Aires`
          : `${subject}${creator}${venue} exhibition Buenos Aires`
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

export function extractMusicPreviewLinksFromUrls(urls: readonly string[]): ProviderPreviewLinks {
  const links: ProviderPreviewLinks = {}
  for (const raw of urls) {
    const parsed = parseSafePublicHttpsUrl(raw)
    if (!parsed) continue
    const domain = domainOf(parsed)
    if (!links.bandcampUrl && (domain === 'bandcamp.com' || domain.endsWith('.bandcamp.com'))) {
      links.bandcampUrl = parsed.toString()
    } else if (!links.appleMusicUrl && domain === 'music.apple.com') {
      links.appleMusicUrl = parsed.toString()
    }
  }
  return links
}

export interface SerperResult {
  snippets: BackgroundSnippet[]
  previewLinks: ProviderPreviewLinks
}

export async function fetchSerperResults(
  ctx: BackgroundQueryContext,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal,
  apiKey = process.env.SERPER_API_KEY
): Promise<SerperResult> {
  const key = apiKey?.trim()
  if (!key) return { snippets: [], previewLinks: {} }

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
    if (!response.ok) return { snippets: [], previewLinks: {} }
    const payload = (await response.json()) as SerperResponse

    const candidates: Array<{ snippet: BackgroundSnippet; score: number }> = []
    const organicUrls: string[] = []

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
      organicUrls.push(safeUrl.toString())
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

    return {
      snippets,
      previewLinks: extractMusicPreviewLinksFromUrls(organicUrls),
    }
  } catch {
    abortSignal?.throwIfAborted()
    return { snippets: [], previewLinks: {} }
  }
}

export async function fetchSerperSnippets(
  ctx: BackgroundQueryContext,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal,
  apiKey = process.env.SERPER_API_KEY
): Promise<BackgroundSnippet[]> {
  const result = await fetchSerperResults(ctx, fetchFn, abortSignal, apiKey)
  return result.snippets
}
