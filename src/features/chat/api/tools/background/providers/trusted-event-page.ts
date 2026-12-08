/**
 * Fetch and extract background snippets from trusted cultural event pages
 * or verified catalog venue websites, rejecting ticket-seller SEO boilerplate.
 */

import {
  USER_AGENT,
  cleanText,
  combineSignals,
  domainOf,
  extractJsonLdDescription,
  extractMetaContent,
  extractTitle,
  isBoilerplateDescription,
  parseSafePublicHttpsUrl,
  readBoundedText,
  stripHtml,
} from '../http.ts'
import type { BackgroundSnippet, FetchLike } from '../types.ts'

export const RICH_CULTURAL_DOMAINS = [
  'alternativateatral.com',
  'complejoteatral.gob.ar',
  'teatrocervantes.gob.ar',
  'teatrocolon.org.ar',
  'cosmos.uba.ar',
  'cckonex.org',
  'bebopclub.com.ar',
  'usinadelarte.ar',
  'rojas.uba.ar',
  'malba.org.ar',
  'centroculturalrecoleta.org',
  'proa.org',
  'bellasartes.gob.ar',
  'centrocultural.coop',
  'teatropicadero.com.ar',
] as const

export function isRichCulturalDomain(domain: string): boolean {
  const clean = domain.replace(/^www\./i, '').toLowerCase()
  return RICH_CULTURAL_DOMAINS.some(
    (allowed) => clean === allowed || clean.endsWith(`.${allowed}`)
  )
}

export async function fetchTrustedEventPageSnippet(
  rawUrl: string | null | undefined,
  subject: string,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal,
  options: { allowAnyDomain?: boolean; timeoutMs?: number } = {}
): Promise<BackgroundSnippet | null> {
  const safeUrl = parseSafePublicHttpsUrl(rawUrl)
  if (!safeUrl) return null
  const domain = domainOf(safeUrl)
  if (!options.allowAnyDomain && !isRichCulturalDomain(domain)) {
    return null
  }

  try {
    const response = await fetchFn(safeUrl.toString(), {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml',
      },
      signal: combineSignals(abortSignal, options.timeoutMs ?? 3_000),
    })
    if (!response.ok) return null
    const contentType = response.headers.get('content-type') ?? ''
    if (!contentType.includes('text/html') && !contentType.includes('text/plain')) return null

    const html = await readBoundedText(response)
    const title = extractTitle(html) ?? subject
    const jsonLdDesc = extractJsonLdDescription(html)
    const metaDesc = extractMetaContent(html, 'description')
    const ogDesc = extractMetaContent(html, 'og:description')

    const candidates = [jsonLdDesc, ogDesc, metaDesc, cleanText(stripHtml(html))]
    const excerpt = candidates.find(
      (candidate): candidate is string =>
        Boolean(candidate) && candidate!.length >= 30 && !isBoilerplateDescription(candidate!)
    )
    if (!excerpt) return null

    return {
      sourceTitle: title,
      sourceDomain: domain,
      sourceUrl: safeUrl.toString(),
      excerpt,
    }
  } catch {
    abortSignal?.throwIfAborted()
    return null
  }
}
