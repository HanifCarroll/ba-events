/**
 * Fetch and extract background snippets and structured metadata from trusted
 * cultural event pages, BA ticket platforms, or verified catalog venue websites,
 * rejecting ticket-seller SEO boilerplate.
 */

import {
  USER_AGENT,
  cleanText,
  combineSignals,
  domainOf,
  extractJsonLdEventMetadata,
  extractMetaContent,
  extractTitle,
  isBoilerplateDescription,
  parseSafePublicHttpsUrl,
  readBoundedText,
  stripHtml,
} from '../http.ts'
import type { BackgroundSnippet, FetchLike, ProviderSnippetMatch } from '../types.ts'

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

export const TICKET_EVENT_DOMAINS = [
  'passline.com',
  'venti.com.ar',
  'alpogo.com',
  'eventbrite.com.ar',
  'eventbrite.com',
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

function matchesDomainList(domain: string, list: readonly string[]): boolean {
  const clean = domain.replace(/^www\./i, '').toLowerCase()
  return list.some((allowed) => clean === allowed || clean.endsWith(`.${allowed}`))
}

export function isRichCulturalDomain(domain: string): boolean {
  return matchesDomainList(domain, RICH_CULTURAL_DOMAINS)
}

export function isTicketEventDomain(domain: string): boolean {
  return matchesDomainList(domain, TICKET_EVENT_DOMAINS)
}

export function isAllowedEventPageDomain(domain: string): boolean {
  return isRichCulturalDomain(domain) || isTicketEventDomain(domain)
}

export async function fetchTrustedEventPageMatch(
  rawUrl: string | null | undefined,
  subject: string,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal,
  options: { allowAnyDomain?: boolean; timeoutMs?: number } = {}
): Promise<ProviderSnippetMatch | null> {
  const safeUrl = parseSafePublicHttpsUrl(rawUrl)
  if (!safeUrl) return null
  const domain = domainOf(safeUrl)
  const isRich = isRichCulturalDomain(domain)
  const isTicket = isTicketEventDomain(domain)
  if (!options.allowAnyDomain && !isRich && !isTicket) {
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
    const jsonLd = extractJsonLdEventMetadata(html)
    const metaDesc = extractMetaContent(html, 'description')
    const ogDesc = extractMetaContent(html, 'og:description')

    // On ticket-seller domains, avoid raw stripHtml(html) fallback so nav/footer noise is never ingested.
    const candidates = isTicket && !isRich
      ? [jsonLd.description, ogDesc, metaDesc]
      : [jsonLd.description, ogDesc, metaDesc, cleanText(stripHtml(html))]

    const excerpt = candidates.find(
      (candidate): candidate is string =>
        Boolean(candidate) && candidate!.length >= 30 && !isBoilerplateDescription(candidate!)
    )
    if (!excerpt) return null

    const matchSignals = [isTicket && !isRich ? 'ticket_page' : 'official_page']

    return {
      snippet: {
        sourceTitle: title,
        sourceDomain: domain,
        sourceUrl: safeUrl.toString(),
        excerpt,
      },
      confirmed: true,
      metadata: {
        ...(jsonLd.durationMinutes ? { runtimeMinutes: jsonLd.durationMinutes } : {}),
        ...(jsonLd.originalLanguage ? { originalLanguage: jsonLd.originalLanguage } : {}),
        matchSignals,
      },
    }
  } catch {
    abortSignal?.throwIfAborted()
    return null
  }
}

export async function fetchTrustedEventPageSnippet(
  rawUrl: string | null | undefined,
  subject: string,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal,
  options: { allowAnyDomain?: boolean; timeoutMs?: number } = {}
): Promise<BackgroundSnippet | null> {
  const match = await fetchTrustedEventPageMatch(rawUrl, subject, fetchFn, abortSignal, options)
  return match?.snippet ?? null
}
