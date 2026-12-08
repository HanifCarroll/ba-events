/**
 * SSRF-safe HTTP helpers, bounded readers, HTML/JSON-LD extraction,
 * text normalization, and ticket-boilerplate filtering for background lookups.
 */

export const USER_AGENT = 'BAEventos/1.0 (+https://baeventos.com)'
export const MAX_RESPONSE_BYTES = 65_536
export const MAX_SNIPPET_CHARS = 360

const BOILERPLATE_PATTERNS = [
  /\bcompra tus entradas\b/i,
  /\bconsigue tus entradas\b/i,
  /\bven y disfruta de\b/i,
  /\basegura tu asistencia\b/i,
  /\bexperiencias? inolvidables?\b/i,
  /\bmejores conciertos,\s*eventos deportivos\b/i,
  /\bbusc[aá] pel[ií]culas y personas del cine argentino\b/i,
]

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

export function decodeHtmlEntities(text: string): string {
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

export function cleanText(raw: string, maxChars = MAX_SNIPPET_CHARS): string {
  const collapsed = decodeHtmlEntities(raw).replace(/\s+/g, ' ').trim()
  if (collapsed.length <= maxChars) return collapsed
  const sliced = collapsed.slice(0, maxChars - 1)
  const lastSpace = sliced.lastIndexOf(' ')
  return `${(lastSpace > maxChars * 0.6 ? sliced.slice(0, lastSpace) : sliced).trimEnd()}…`
}

export function stripHtml(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg|head)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
}

export function extractMetaContent(html: string, nameOrProp: string): string | null {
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

export function extractTitle(html: string): string | null {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  return match?.[1] ? cleanText(match[1], 140) : null
}

function findDescriptionInJsonLd(node: unknown): string | null {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findDescriptionInJsonLd(item)
      if (found) return found
    }
    return null
  }
  const obj = node as Record<string, unknown>
  if (typeof obj.description === 'string') {
    const cleaned = cleanText(stripHtml(obj.description))
    if (cleaned.length >= 30 && !isBoilerplateDescription(cleaned)) return cleaned
  }
  if (obj['@graph']) {
    const found = findDescriptionInJsonLd(obj['@graph'])
    if (found) return found
  }
  return null
}

export function extractJsonLdDescription(html: string): string | null {
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  let match: RegExpExecArray | null
  while ((match = re.exec(html)) !== null) {
    try {
      const parsed: unknown = JSON.parse(match[1].trim())
      const desc = findDescriptionInJsonLd(parsed)
      if (desc) return desc
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }
  return null
}

export function isBoilerplateDescription(text: string): boolean {
  const normalized = normalizeForMatch(text)
  if (!normalized) return true
  return BOILERPLATE_PATTERNS.some((pattern) => pattern.test(text) || pattern.test(normalized))
}

export function domainOf(url: URL): string {
  return url.hostname.replace(/^www\./i, '').toLowerCase()
}

export function combineSignals(parent?: AbortSignal, timeoutMs = 3_000): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  return parent ? AbortSignal.any([parent, timeout]) : timeout
}

export async function readBoundedText(
  response: Response,
  maxBytes = MAX_RESPONSE_BYTES
): Promise<string> {
  if (!response.body) {
    return (await response.text()).slice(0, maxBytes)
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let result = ''
  let bytes = 0
  try {
    while (bytes < maxBytes) {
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

export function normalizeForMatch(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function significantTokens(text: string): string[] {
  const stopWords = new Set([
    'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'de', 'del', 'en',
    'y', 'o', 'a', 'con', 'por', 'para', 'al', 'lo', 'su', 'the', 'and', 'of',
    'in', 'on', 'at', 'to', 'for', 'with',
  ])
  return normalizeForMatch(text)
    .split(' ')
    .filter((token) => token.length >= 2 && !stopWords.has(token))
}

export function slugifyAscii(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}
