/**
 * Alternativa Teatral lookup for Buenos Aires independent theater and dance productions,
 * plus venue directory lookup for theater/sala profiles.
 */

import {
  USER_AGENT,
  cleanText,
  combineSignals,
  extractDurationMinutes,
  extractMetaContent,
  extractTitle,
  isBoilerplateDescription,
  normalizeForMatch,
  readBoundedText,
  significantTokens,
  stripHtml,
} from '../http.ts'
import type { BackgroundQueryContext, FetchLike, ProviderSnippetMatch } from '../types.ts'

const OBRA_MAX_BYTES = 131_072

function extractLabeledField(plainText: string, labels: readonly string[]): string | undefined {
  for (const label of labels) {
    const re = new RegExp(`\\b${label}\\s*:\\s*([^.|\\n]{2,120})`, 'i')
    const match = re.exec(plainText)
    if (match?.[1]) {
      const value = cleanText(match[1], 120)
      if (value && value.length >= 2) return value
    }
  }
  return undefined
}

export async function fetchAlternativaTeatralSnippet(
  ctx: BackgroundQueryContext,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal
): Promise<ProviderSnippetMatch | null> {
  if (ctx.kind !== 'work' || (ctx.workType !== 'theater' && ctx.workType !== 'dance')) {
    return null
  }

  const subjectTokens = significantTokens(ctx.subject)
  if (subjectTokens.length === 0) return null

  const searchUrl = `https://www.alternativateatral.com/buscar.asp?objetivo=obras&texto=${encodeURIComponent(ctx.subject.trim())}`
  try {
    const searchRes = await fetchFn(searchUrl, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml',
      },
      signal: combineSignals(abortSignal, 2_200),
    })
    if (!searchRes.ok) return null
    const searchHtml = await readBoundedText(searchRes)

    const rawMatches = [...searchHtml.matchAll(/obra\d+-[a-z0-9-]+/gi)].map((m) => m[0])
    const uniquePaths = [...new Set(rawMatches)].filter((path) => {
      const slugNorm = normalizeForMatch(path.replace(/^obra\d+-/, '').replace(/-/g, ' '))
      return subjectTokens.some((token) => slugNorm.includes(token))
    })

    if (uniquePaths.length === 0) return null

    const venueTokens = ctx.venueName ? significantTokens(ctx.venueName) : []
    const creatorTokens = ctx.creator ? significantTokens(ctx.creator) : []

    let fallbackMatch: ProviderSnippetMatch | null = null
    for (const path of uniquePaths.slice(0, 2)) {
      const obraUrl = `https://www.alternativateatral.com/${path}`
      try {
        const obraRes = await fetchFn(obraUrl, {
          method: 'GET',
          redirect: 'follow',
          headers: {
            'User-Agent': USER_AGENT,
            Accept: 'text/html,application/xhtml+xml',
          },
          signal: combineSignals(abortSignal, 2_200),
        })
        if (!obraRes.ok) continue
        const obraHtml = await readBoundedText(obraRes, OBRA_MAX_BYTES)
        const excerpt =
          extractMetaContent(obraHtml, 'og:description') ??
          extractMetaContent(obraHtml, 'description')
        if (!excerpt || excerpt.length < 30 || isBoilerplateDescription(excerpt)) continue

        const rawTitle = extractTitle(obraHtml) ?? ctx.subject
        const sourceTitle = rawTitle.replace(/\s+[-|]\s+Alternativa Teatral.*$/i, '').trim()
        const normBody = normalizeForMatch(obraHtml)
        const plainBody = cleanText(stripHtml(obraHtml), 16_000)

        const venueMatched =
          venueTokens.length > 0 &&
          venueTokens.filter((t) => t.length >= 4).some((t) => normBody.includes(t))
        const creatorMatched =
          creatorTokens.length > 0 &&
          creatorTokens.filter((t) => t.length >= 4).some((t) => normBody.includes(t))

        const durationField = extractLabeledField(plainBody, ['Duraci[oó]n'])
        const runtimeMinutes = extractDurationMinutes(durationField)
        const creatorField = extractLabeledField(plainBody, ['Dramaturgia', 'Autor[ií]a', 'Direcci[oó]n'])
        const genresField = extractLabeledField(plainBody, ['Clasificaciones', 'G[eé]nero'])
        const genres = genresField
          ? genresField.split(/[,/·]/).map((s) => s.trim()).filter(Boolean).slice(0, 4)
          : []

        const matchSignals: string[] = []
        if (venueMatched) matchSignals.push('alternativa_venue_match')
        if (creatorMatched) matchSignals.push('alternativa_creator_match')

        const result: ProviderSnippetMatch = {
          snippet: {
            sourceTitle,
            sourceDomain: 'alternativateatral.com',
            sourceUrl: obraUrl,
            excerpt,
          },
          confirmed: venueMatched || creatorMatched,
          metadata: {
            canonicalTitle: sourceTitle,
            ...(creatorField ? { creator: creatorField } : {}),
            ...(runtimeMinutes ? { runtimeMinutes } : {}),
            ...(genres.length > 0 ? { genres } : {}),
            externalUrl: obraUrl,
            ...(matchSignals.length > 0 ? { matchSignals } : {}),
          },
        }

        if (result.confirmed) return result
        if (!fallbackMatch) fallbackMatch = result
      } catch {
        abortSignal?.throwIfAborted()
      }
    }

    return fallbackMatch
  } catch {
    abortSignal?.throwIfAborted()
    return null
  }
}

const VENUE_STOP_WORDS = new Set([
  'teatro', 'sala', 'centro', 'cultural', 'espacio', 'club', 'casa', 'bar', 'museo', 'galeria', 'cine',
])

export async function fetchAlternativaVenueSnippet(
  venueName: string,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal
): Promise<ProviderSnippetMatch | null> {
  const tokens = significantTokens(venueName).filter((token) => !VENUE_STOP_WORDS.has(token))
  if (tokens.length === 0) return null

  const searchUrl = `https://www.alternativateatral.com/buscar.asp?objetivo=teatros&texto=${encodeURIComponent(venueName.trim())}`
  try {
    const searchRes = await fetchFn(searchUrl, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml',
      },
      signal: combineSignals(abortSignal, 2_200),
    })
    if (!searchRes.ok) return null
    const searchHtml = await readBoundedText(searchRes)
    const rawMatches = [...searchHtml.matchAll(/espacio\d+-[a-z0-9-]+/gi)].map((m) => m[0])
    const uniquePaths = [...new Set(rawMatches)].filter((path) => {
      const slugNorm = normalizeForMatch(path.replace(/^espacio\d+-/, '').replace(/-/g, ' '))
      return tokens.some((token) => slugNorm.includes(token))
    })
    const firstPath = uniquePaths[0]
    if (!firstPath) return null

    const spaceUrl = `https://www.alternativateatral.com/${firstPath}`
    const spaceRes = await fetchFn(spaceUrl, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml',
      },
      signal: combineSignals(abortSignal, 2_200),
    })
    if (!spaceRes.ok) return null
    const spaceHtml = await readBoundedText(spaceRes, OBRA_MAX_BYTES)
    const excerpt =
      extractMetaContent(spaceHtml, 'og:description') ??
      extractMetaContent(spaceHtml, 'description') ??
      cleanText(stripHtml(spaceHtml))
    if (!excerpt || excerpt.length < 25 || isBoilerplateDescription(excerpt)) return null

    const rawTitle = extractTitle(spaceHtml) ?? venueName
    const sourceTitle = rawTitle.replace(/\s+[-|]\s+Alternativa Teatral.*$/i, '').trim()

    return {
      snippet: {
        sourceTitle,
        sourceDomain: 'alternativateatral.com',
        sourceUrl: spaceUrl,
        excerpt,
      },
      confirmed: true,
      metadata: {
        canonicalTitle: sourceTitle,
        externalUrl: spaceUrl,
        matchSignals: ['alternativa_teatro_directory'],
      },
    }
  } catch {
    abortSignal?.throwIfAborted()
    return null
  }
}
