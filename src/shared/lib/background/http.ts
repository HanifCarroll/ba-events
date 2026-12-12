/**
 * SSRF-safe HTTP helpers, bounded readers, HTML/JSON-LD extraction,
 * text normalization, and ticket-boilerplate filtering for background lookups.
 */

export const USER_AGENT = "BAEventos/1.0 (+https://baeventos.com)";
export const MAX_RESPONSE_BYTES = 65_536;
export const MAX_SNIPPET_CHARS = 360;

const BOILERPLATE_PATTERNS = [
  /\bcompra tus entradas\b/i,
  /\bcompr[aá] tu entrada\b/i,
  /\bconsigue tus entradas\b/i,
  /\bconsegu[ií] tus entradas\b/i,
  /\bven y disfruta de\b/i,
  /\basegura tu asistencia\b/i,
  /\basegur[aá] tu lugar\b/i,
  /\bexperiencias? inolvidables?\b/i,
  /\bmejores conciertos,\s*eventos deportivos\b/i,
  /\bbusc[aá] pel[ií]culas y personas del cine argentino\b/i,
  /\beventbrite\b.*\bdescubre\b/i,
  /\bpassline\b.*\bplataforma\b/i,
  /\bventi\b.*\bentradas digitales\b/i,
  /\balpogo\b.*\brecitales y eventos\b/i,
  /\bplateanet\b.*\bcompr[aá] tus entradas\b/i,
  /\bticketek\b.*\beventos en vivo\b/i,
];

/** Allow only public HTTPS URLs (blocks SSRF to loopback, private IPv4/IPv6, link-local, or non-https schemes). */
export function parseSafePublicHttpsUrl(
  raw: string | null | undefined
): URL | null {
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (!host || !host.includes(".")) return null;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localdomain") ||
    host.endsWith(".arpa")
  ) {
    return null;
  }
  if (host.startsWith("[") || /^[\d.]+$/.test(host)) return null;
  return parsed;
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  quot: '"',
  apos: "'",
  lt: "<",
  gt: ">",
  aacute: "á",
  eacute: "é",
  iacute: "í",
  oacute: "ó",
  uacute: "ú",
  ntilde: "ñ",
  uuml: "ü",
  Aacute: "Á",
  Eacute: "É",
  Iacute: "Í",
  Oacute: "Ó",
  Uacute: "Ú",
  Ntilde: "Ñ",
  Uuml: "Ü",
  iquest: "¿",
  iexcl: "¡",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  ldquo: '"',
  rdquo: '"',
  lsquo: "'",
  rsquo: "'",
  ordm: "º",
  ordf: "ª",
};

export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&([a-zA-Z]+);/g, (full, name: string) => {
      if (Object.hasOwn(NAMED_HTML_ENTITIES, name))
        return NAMED_HTML_ENTITIES[name];
      const lower = name.toLowerCase();
      return Object.hasOwn(NAMED_HTML_ENTITIES, lower)
        ? NAMED_HTML_ENTITIES[lower]
        : full;
    })
    .replace(/&#x([0-9a-f]+);/gi, (full, hex: string) => {
      const n = Number.parseInt(hex, 16);
      return Number.isFinite(n) && n >= 32 && n <= 0x10ffff
        ? String.fromCodePoint(n)
        : full;
    })
    .replace(/&#(\d+);/g, (full, code: string) => {
      const n = Number(code);
      return Number.isFinite(n) && n >= 32 && n <= 0x10ffff
        ? String.fromCodePoint(n)
        : full;
    });
}

export function cleanText(raw: string, maxChars = MAX_SNIPPET_CHARS): string {
  const collapsed = decodeHtmlEntities(raw).replace(/\s+/g, " ").trim();
  if (collapsed.length <= maxChars) return collapsed;
  const sliced = collapsed.slice(0, maxChars - 1);
  const lastSpace = sliced.lastIndexOf(" ");
  return `${(lastSpace > maxChars * 0.6 ? sliced.slice(0, lastSpace) : sliced).trimEnd()}…`;
}

export function stripHtml(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg|head)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ");
}

export function extractMetaContent(
  html: string,
  nameOrProp: string
): string | null {
  const escaped = nameOrProp.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re1 = new RegExp(
    `<meta[^>]+(?:name|property)=["']${escaped}["'][^>]+content=["']([^"']+)["']`,
    "i"
  );
  const re2 = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["']${escaped}["']`,
    "i"
  );
  const match = html.match(re1) ?? html.match(re2);
  return match?.[1] ? cleanText(match[1]) : null;
}

export function extractTitle(html: string): string | null {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match?.[1] ? cleanText(match[1], 140) : null;
}

export interface JsonLdEventMetadata {
  description?: string;
  durationMinutes?: number;
  originalLanguage?: string;
  performers?: string[];
}

/**
 * Parse ISO 8601 durations (PT90M, PT1H30M) or ES/EN duration strings
 * (e.g. "Duración: 75 minutos", "1h 20m", "90 min") bounded to 15..360 minutes.
 */
export function extractDurationMinutes(
  raw: string | null | undefined
): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  const isoMatch = /^P(?:T(?:(\d+)H)?(?:(\d+)M)?)$/i.exec(trimmed);
  if (isoMatch) {
    const hours = Number(isoMatch[1] ?? 0);
    const mins = Number(isoMatch[2] ?? 0);
    const total = hours * 60 + mins;
    return total >= 15 && total <= 360 ? total : undefined;
  }
  const hmMatch =
    /(\d+)\s*h(?:s|oras?|ours?)?\s*(?:y\s*)?(\d+)\s*m(?:in(?:utos?|utes?)?)?/i.exec(
      trimmed
    );
  if (hmMatch) {
    const total = Number(hmMatch[1]) * 60 + Number(hmMatch[2]);
    return total >= 15 && total <= 360 ? total : undefined;
  }
  const minsMatch =
    /(?:duraci[oó]n|duration|runtime)?\s*:?\s*(\d{2,3})\s*(?:min(?:utos?|utes?)?|['’])/i.exec(
      trimmed
    );
  if (minsMatch) {
    const total = Number(minsMatch[1]);
    return total >= 15 && total <= 360 ? total : undefined;
  }
  return undefined;
}

function collectJsonLdEventMetadata(
  node: unknown,
  out: JsonLdEventMetadata
): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdEventMetadata(item, out);
    return;
  }
  const obj = node as Record<string, unknown>;

  if (!out.description && typeof obj.description === "string") {
    const cleaned = cleanText(stripHtml(obj.description));
    if (cleaned.length >= 30 && !isBoilerplateDescription(cleaned)) {
      out.description = cleaned;
    }
  }
  if (!out.durationMinutes && typeof obj.duration === "string") {
    const parsed = extractDurationMinutes(obj.duration);
    if (parsed) out.durationMinutes = parsed;
  }
  if (!out.originalLanguage && typeof obj.inLanguage === "string") {
    const lang = cleanText(obj.inLanguage, 32);
    if (lang) out.originalLanguage = lang;
  }
  if (!out.performers && obj.performer) {
    const items = Array.isArray(obj.performer)
      ? obj.performer
      : [obj.performer];
    const names = items
      .map((item) => {
        if (typeof item === "string") return cleanText(item, 80);
        if (
          item &&
          typeof item === "object" &&
          typeof (item as { name?: unknown }).name === "string"
        ) {
          return cleanText((item as { name: string }).name, 80);
        }
        return "";
      })
      .filter(Boolean);
    if (names.length > 0) out.performers = [...new Set(names)].slice(0, 6);
  }
  if (obj.workFeatured) collectJsonLdEventMetadata(obj.workFeatured, out);
  if (obj["@graph"]) collectJsonLdEventMetadata(obj["@graph"], out);
}

export function extractJsonLdEventMetadata(html: string): JsonLdEventMetadata {
  const out: JsonLdEventMetadata = {};
  const re =
    /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    try {
      const parsed: unknown = JSON.parse(match[1].trim());
      collectJsonLdEventMetadata(parsed, out);
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }
  return out;
}

export async function fetchSafePublicUrl(
  rawUrl: string | null | undefined,
  fetchFn: (
    input: string | URL | Request,
    init?: RequestInit
  ) => Promise<Response>,
  options: {
    allowAnyDomain?: boolean | undefined;
    isAllowedDomain?: ((domain: string) => boolean) | undefined;
    timeoutMs?: number | undefined;
    maxRedirects?: number | undefined;
    headers?: Record<string, string> | undefined;
    abortSignal?: AbortSignal | undefined;
  } = {}
): Promise<{ response: Response; finalUrl: URL; domain: string } | null> {
  const initial = parseSafePublicHttpsUrl(rawUrl);
  if (!initial) return null;
  const isAllowed = (url: URL) =>
    Boolean(
      options.allowAnyDomain ||
      !options.isAllowedDomain ||
      options.isAllowedDomain(domainOf(url))
    );
  if (!isAllowed(initial)) return null;

  const maxRedirects = options.maxRedirects ?? 3;
  let currentUrl = initial;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const response = await fetchFn(currentUrl.toString(), {
      method: "GET",
      redirect: "manual",
      ...(options.headers !== undefined ? { headers: options.headers } : {}),
      signal: combineSignals(options.abortSignal, options.timeoutMs ?? 3_000),
    });

    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => {});
      if (hop === maxRedirects) return null;
      const location = response.headers.get("location");
      if (!location) return null;
      let resolved: URL;
      try {
        resolved = new URL(location, currentUrl);
      } catch {
        return null;
      }
      const nextSafe = parseSafePublicHttpsUrl(resolved.toString());
      if (!nextSafe || !isAllowed(nextSafe)) return null;
      currentUrl = nextSafe;
      continue;
    }

    if (response.url) {
      const responseUrl = parseSafePublicHttpsUrl(response.url);
      if (!responseUrl || !isAllowed(responseUrl)) {
        await response.body?.cancel().catch(() => {});
        return null;
      }
      currentUrl = responseUrl;
    }

    return { response, finalUrl: currentUrl, domain: domainOf(currentUrl) };
  }
  return null;
}

export function isBoilerplateDescription(text: string): boolean {
  const normalized = normalizeForMatch(text);
  if (!normalized) return true;
  return BOILERPLATE_PATTERNS.some(
    (pattern) => pattern.test(text) || pattern.test(normalized)
  );
}

export function domainOf(url: URL): string {
  return url.hostname.replace(/^www\./i, "").toLowerCase();
}

export function combineSignals(
  parent?: AbortSignal,
  timeoutMs = 3_000
): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return parent ? AbortSignal.any([parent, timeout]) : timeout;
}

export async function readBoundedText(
  response: Response,
  maxBytes = MAX_RESPONSE_BYTES
): Promise<string> {
  if (!response.body) {
    return (await response.text()).slice(0, maxBytes);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let result = "";
  let bytes = 0;
  try {
    while (bytes < maxBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        bytes += value.byteLength;
        result += decoder.decode(value, { stream: true });
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  result += decoder.decode();
  return result;
}

export function normalizeForMatch(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function significantTokens(text: string): string[] {
  const stopWords = new Set([
    "el",
    "la",
    "los",
    "las",
    "un",
    "una",
    "unos",
    "unas",
    "de",
    "del",
    "en",
    "y",
    "o",
    "a",
    "con",
    "por",
    "para",
    "al",
    "lo",
    "su",
    "the",
    "and",
    "of",
    "in",
    "on",
    "at",
    "to",
    "for",
    "with",
  ]);
  return normalizeForMatch(text)
    .split(" ")
    .filter((token) => token.length >= 2 && !stopWords.has(token));
}

export function slugifyAscii(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
