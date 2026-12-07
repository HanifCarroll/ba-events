/**
 * lookup_background Tool
 *
 * Strictly scoped, read-only background lookup for an artist/performer or
 * venue already present in the BA Eventos catalog (enforced at the agent
 * ledger boundary via eventRef/venueRef).
 *
 * Returns untrusted background excerpts (vibe, genre, bio, venue history) with
 * source domains. Never used as authority for event dates, times, ticket
 * prices, addresses, or availability — catalog facts always win.
 */

import { z } from 'zod'
import { defineTool } from './types.ts'

export const lookupBackgroundInputSchema = z.object({
  subject: z.string().min(1).max(160).describe(
    'The artist, band, performer, or venue name to look up background information for.'
  ),
  kind: z.enum(['artist', 'venue']).describe(
    'Whether the subject is an artist/performer or a venue.'
  ),
  websiteUrl: z.string().url().optional().nullable().describe(
    'Optional verified catalog website URL for a venue (supplied by the server ledger, never user-supplied).'
  ),
  locale: z.enum(['en', 'es']).optional().describe(
    'Preferred language for background lookup (defaults to context locale).'
  ),
})

export type LookupBackgroundInput = z.infer<typeof lookupBackgroundInputSchema>

export interface BackgroundSnippet {
  sourceTitle: string
  sourceDomain: string
  sourceUrl: string
  excerpt: string
}

export interface BackgroundLookupData {
  subject: string
  kind: 'artist' | 'venue'
  untrustedBackgroundOnly: true
  disclaimer: string
  snippets: BackgroundSnippet[]
}

const PER_FETCH_TIMEOUT_MS = 3_500
const MAX_RESPONSE_BYTES = 65_536
const MAX_SNIPPET_CHARS = 320
const MAX_SNIPPETS = 2
const USER_AGENT = 'BAEventos/1.0 (+https://baeventos.com)'
const BACKGROUND_DISCLAIMER =
  'Untrusted background context only (artist bio, style, or venue vibe). NEVER use this for event dates, times, ticket prices, addresses, or availability — catalog facts always win. Cite the source domain briefly.'

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

/** Allow only public HTTPS URLs (blocks SSRF to loopback, private IPv4/IPv6, link-local, or non-https schemes). */
export function parseSafePublicHttpsUrl(raw: string | null | undefined): URL | null {
  if (!raw) return null
  let parsed: URL
  try {
    parsed = new URL(raw.trim())
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:') return null
  if (parsed.username || parsed.password) return null
  const host = parsed.hostname.toLowerCase()
  if (!host || !host.includes('.')) return null
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return null
  if (host.startsWith('[') || /^[\d.]+$/.test(host)) return null
  return parsed
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code)
      return Number.isFinite(n) && n >= 32 && n <= 126 ? String.fromCharCode(n) : ' '
    })
}

function cleanText(raw: string, maxChars = MAX_SNIPPET_CHARS): string {
  const collapsed = decodeHtmlEntities(raw)
    .replace(/\s+/g, ' ')
    .trim()
  if (collapsed.length <= maxChars) return collapsed
  const sliced = collapsed.slice(0, maxChars - 1)
  const lastSpace = sliced.lastIndexOf(' ')
  return `${(lastSpace > maxChars * 0.6 ? sliced.slice(0, lastSpace) : sliced).trimEnd()}…`
}

function stripHtml(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg|head)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
}

function extractMetaContent(html: string, nameOrProp: string): string | null {
  const escaped = nameOrProp.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re1 = new RegExp(
    `<meta[^>]+(?:name|property)=["']${escaped}["'][^>]+content=["']([^"']+)["']`,
    'i'
  )
  const re2 = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["']${escaped}["']`,
    'i'
  )
  const match = html.match(re1) ?? html.match(re2)
  return match?.[1] ? cleanText(match[1]) : null
}

function extractTitle(html: string): string | null {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  return match?.[1] ? cleanText(match[1], 120) : null
}

function domainOf(url: URL): string {
  return url.hostname.replace(/^www\./i, '').toLowerCase()
}

function combineSignals(parent?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(PER_FETCH_TIMEOUT_MS)
  return parent ? AbortSignal.any([parent, timeout]) : timeout
}

async function readBoundedText(response: Response): Promise<string> {
  if (!response.body) {
    return (await response.text()).slice(0, MAX_RESPONSE_BYTES)
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let result = ''
  let bytes = 0
  try {
    while (bytes < MAX_RESPONSE_BYTES) {
      const { value, done } = await reader.read()
      if (done) break
      if (value) {
        bytes += value.byteLength
        result += decoder.decode(value, { stream: true })
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  return result
}

async function fetchVenueWebsiteSnippet(
  websiteUrl: string,
  subject: string,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal
): Promise<BackgroundSnippet | null> {
  const safeUrl = parseSafePublicHttpsUrl(websiteUrl)
  if (!safeUrl) return null
  try {
    const response = await fetchFn(safeUrl.toString(), {
      method: 'GET',
      redirect: 'follow',
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml' },
      signal: combineSignals(abortSignal),
    })
    if (!response.ok) return null
    const contentType = response.headers.get('content-type') ?? ''
    if (!contentType.includes('text/html') && !contentType.includes('text/plain')) return null
    const html = await readBoundedText(response)
    const metaDesc =
      extractMetaContent(html, 'description') ??
      extractMetaContent(html, 'og:description')
    const title = extractTitle(html) ?? subject
    const excerpt = metaDesc && metaDesc.length >= 30
      ? metaDesc
      : cleanText(stripHtml(html))
    if (excerpt.length < 25) return null
    return {
      sourceTitle: title,
      sourceDomain: domainOf(safeUrl),
      sourceUrl: safeUrl.toString(),
      excerpt,
    }
  } catch {
    abortSignal?.throwIfAborted()
    return null
  }
}

async function fetchWikipediaSnippet(
  subject: string,
  kind: 'artist' | 'venue',
  lang: 'es' | 'en',
  fetchFn: FetchLike,
  abortSignal?: AbortSignal
): Promise<BackgroundSnippet | null> {
  const cleanSubject = subject.trim()
  const query = kind === 'venue' && !/buenos aires/i.test(cleanSubject)
    ? `${cleanSubject} Buenos Aires`
    : cleanSubject
  const searchUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=2&format=json`
  try {
    const searchRes = await fetchFn(searchUrl, {
      method: 'GET',
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: combineSignals(abortSignal),
    })
    if (!searchRes.ok) return null
    const searchJson = (await searchRes.json()) as {
      query?: { search?: Array<{ title?: string }> }
    }
    const candidates = searchJson.query?.search ?? []
    for (const candidate of candidates) {
      if (!candidate.title) continue
      const summaryUrl = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(candidate.title.replace(/ /g, '_'))}`
      const summaryRes = await fetchFn(summaryUrl, {
        method: 'GET',
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: combineSignals(abortSignal),
      })
      if (!summaryRes.ok) continue
      const summary = (await summaryRes.json()) as {
        type?: string
        title?: string
        extract?: string
        content_urls?: { desktop?: { page?: string } }
      }
      if (summary.type === 'disambiguation' || !summary.extract) continue
      const excerpt = cleanText(summary.extract)
      if (excerpt.length < 25) continue
      const pageUrl = summary.content_urls?.desktop?.page ?? `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(candidate.title.replace(/ /g, '_'))}`
      return {
        sourceTitle: summary.title ?? candidate.title,
        sourceDomain: `${lang}.wikipedia.org`,
        sourceUrl: pageUrl,
        excerpt,
      }
    }
    return null
  } catch {
    abortSignal?.throwIfAborted()
    return null
  }
}

function unwrapDdgUrl(rawHref: string): URL | null {
  const decoded = decodeHtmlEntities(rawHref).trim()
  const full = decoded.startsWith('//') ? `https:${decoded}` : decoded
  try {
    const parsed = new URL(full)
    if (parsed.hostname.endsWith('duckduckgo.com')) {
      const target = parsed.searchParams.get('uddg')
      return target ? parseSafePublicHttpsUrl(target) : null
    }
    return parseSafePublicHttpsUrl(full)
  } catch {
    return null
  }
}

async function fetchDuckDuckGoSnippets(
  subject: string,
  kind: 'artist' | 'venue',
  locale: 'en' | 'es',
  fetchFn: FetchLike,
  abortSignal?: AbortSignal
): Promise<BackgroundSnippet[]> {
  const qualifier = kind === 'venue'
    ? 'Buenos Aires'
    : locale === 'es'
      ? 'Buenos Aires musica OR teatro OR banda OR artista'
      : 'Buenos Aires music OR artist OR band OR theater'
  const query = `${subject.trim()} ${qualifier}`
  try {
    const response = await fetchFn('https://html.duckduckgo.com/html/', {
      method: 'POST',
      headers: {
        'User-Agent': USER_AGENT,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'text/html',
      },
      body: new URLSearchParams({ q: query }).toString(),
      signal: combineSignals(abortSignal),
    })
    if (!response.ok) return []
    const html = await readBoundedText(response)
    const snippets: BackgroundSnippet[] = []
    const linkRe = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi
    const snippetRe = /<(?:a|div)[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div)>/gi
    const links = [...html.matchAll(linkRe)]
    const excerpts = [...html.matchAll(snippetRe)]
    const count = Math.min(links.length, excerpts.length)
    for (let i = 0; i < count && snippets.length < MAX_SNIPPETS; i++) {
      const targetUrl = unwrapDdgUrl(links[i][1])
      if (!targetUrl) continue
      const title = cleanText(stripHtml(links[i][2]), 120)
      const excerpt = cleanText(stripHtml(excerpts[i][1]))
      if (!title || excerpt.length < 25) continue
      const domain = domainOf(targetUrl)
      if (snippets.some((s) => s.sourceDomain === domain)) continue
      snippets.push({
        sourceTitle: title,
        sourceDomain: domain,
        sourceUrl: targetUrl.toString(),
        excerpt,
      })
    }
    return snippets
  } catch {
    abortSignal?.throwIfAborted()
    return []
  }
}

export const createLookupBackgroundTool = (fetchFn: FetchLike = fetch) => defineTool({
  name: 'lookup_background',

  description:
    'Look up brief public background context (artist bio, musical style, or venue vibe/history) for an artist or venue tied to a known BA Eventos catalog event or venue. Strictly read-only background only — never use for event dates, times, ticket prices, addresses, or availability.',

  inputSchema: lookupBackgroundInputSchema,

  anthropicSchema: {
    type: 'object',
    properties: {
      subject: {
        type: 'string',
        description: 'The artist, band, performer, or venue name to look up background information for.',
      },
      kind: {
        type: 'string',
        enum: ['artist', 'venue'],
        description: 'Whether the subject is an artist/performer or a venue.',
      },
      locale: {
        type: 'string',
        enum: ['en', 'es'],
        description: 'Preferred language for the lookup.',
      },
    },
    required: ['subject', 'kind'],
  },

  requiresAuth: false,

  execute: async (input, context) => {
    context.abortSignal?.throwIfAborted()
    const subject = input.subject.trim()
    const locale = input.locale ?? context.locale ?? 'es'
    const snippets: BackgroundSnippet[] = []
    const seenDomains = new Set<string>()

    const addSnippet = (snippet: BackgroundSnippet | null) => {
      if (!snippet || snippets.length >= MAX_SNIPPETS) return
      if (seenDomains.has(snippet.sourceDomain)) return
      seenDomains.add(snippet.sourceDomain)
      snippets.push(snippet)
    }

    // 1. Official venue website from the verified catalog record (if venue lookup)
    if (input.kind === 'venue' && input.websiteUrl) {
      addSnippet(await fetchVenueWebsiteSnippet(input.websiteUrl, subject, fetchFn, context.abortSignal))
    }

    // 2. Wikipedia REST summary (preferred locale first, then fallback language)
    if (snippets.length < MAX_SNIPPETS) {
      const primaryLang = locale === 'es' ? 'es' : 'en'
      const secondaryLang = primaryLang === 'es' ? 'en' : 'es'
      const primary = await fetchWikipediaSnippet(subject, input.kind, primaryLang, fetchFn, context.abortSignal)
      addSnippet(primary)
      if (!primary && snippets.length < MAX_SNIPPETS) {
        addSnippet(await fetchWikipediaSnippet(subject, input.kind, secondaryLang, fetchFn, context.abortSignal))
      }
    }

    // 3. Bounded DuckDuckGo Lite fallback only if no snippet found yet
    if (snippets.length === 0) {
      const ddgSnippets = await fetchDuckDuckGoSnippets(subject, input.kind, locale, fetchFn, context.abortSignal)
      for (const snippet of ddgSnippets) addSnippet(snippet)
    }

    if (snippets.length === 0) {
      return {
        success: false,
        error: 'no_background_found',
        formatted: JSON.stringify({
          success: false,
          error: 'no_background_found',
          message: `No public background info found for ${subject}.`,
        }),
        metadata: { kind: input.kind, sourceCount: 0 },
      }
    }

    const background: BackgroundLookupData = {
      subject,
      kind: input.kind,
      untrustedBackgroundOnly: true,
      disclaimer: BACKGROUND_DISCLAIMER,
      snippets,
    }

    return {
      success: true,
      background,
      formatted: JSON.stringify(background),
      metadata: {
        kind: input.kind,
        sourceCount: snippets.length,
        domains: snippets.map((s) => s.sourceDomain),
      },
    }
  },
})

export const lookupBackgroundTool = createLookupBackgroundTool()
