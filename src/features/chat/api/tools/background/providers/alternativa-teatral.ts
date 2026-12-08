/**
 * Alternativa Teatral lookup for Buenos Aires independent theater and dance productions.
 */

import {
  USER_AGENT,
  combineSignals,
  extractMetaContent,
  extractTitle,
  isBoilerplateDescription,
  normalizeForMatch,
  readBoundedText,
  significantTokens,
} from '../http.ts'
import type { BackgroundQueryContext, FetchLike, ProviderSnippetMatch } from '../types.ts'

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
        const obraHtml = await readBoundedText(obraRes)
        const excerpt =
          extractMetaContent(obraHtml, 'og:description') ??
          extractMetaContent(obraHtml, 'description')
        if (!excerpt || excerpt.length < 30 || isBoilerplateDescription(excerpt)) continue

        const title = extractTitle(obraHtml) ?? ctx.subject
        const normBody = normalizeForMatch(obraHtml)
        const venueMatched =
          venueTokens.length > 0 &&
          venueTokens.filter((t) => t.length >= 4).some((t) => normBody.includes(t))
        const creatorMatched =
          creatorTokens.length > 0 &&
          creatorTokens.filter((t) => t.length >= 4).some((t) => normBody.includes(t))

        const result: ProviderSnippetMatch = {
          snippet: {
            sourceTitle: title.replace(/\s+[-|]\s+Alternativa Teatral.*$/i, '').trim(),
            sourceDomain: 'alternativateatral.com',
            sourceUrl: obraUrl,
            excerpt,
          },
          confirmed: venueMatched || creatorMatched,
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
