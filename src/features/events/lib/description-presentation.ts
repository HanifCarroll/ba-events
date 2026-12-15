import type { Locale } from "#shared/lib/types.ts";

const NOISY_PREFIX_PATTERNS = [
  /^semantic\s+description\s+for\s+indexing:\s*/i,
  /^semantic\s+description:\s*/i,
  /^description\s+for\s+indexing:\s*/i,
  /^descripci[oó]n\s+sem[aá]ntica\s+para\s+indexaci[oó]n:\s*/i,
  /^descripci[oó]n\s+sem[aá]ntica:\s*/i,
];

const BOILERPLATE_LINE_PATTERNS = [
  /^(?:contact|contacto|reservas?|reservation|tickets?|entradas?)[:\s]/i,
  /^(?:whatsapp|instagram|facebook|tiktok|email|mail)[:\s]/i,
];

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

function stripHtmlPreservingBreaks(value: string): string {
  return value
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|section|article|li|h[1-6])>/gi, "\n\n")
    .replace(/<(?:p|div|section|article|ul|ol|h[1-6])[^>]*>/gi, "")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<[^>]*>/g, " ");
}

function cleanPrefix(value: string): string {
  let cleaned = value.trim();
  for (const pattern of NOISY_PREFIX_PATTERNS) {
    cleaned = cleaned.replace(pattern, "");
  }
  return cleaned.trim();
}

function normalizeParagraph(paragraph: string): string {
  return paragraph
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/[ \t]+/g, " ")
    .replace(/\s+([.,!?;:])/g, "$1")
    .trim();
}

function isBoilerplateParagraph(paragraph: string): boolean {
  if (!paragraph) return true;
  const compact = paragraph.replace(/\s+/g, " ").trim();
  if (compact.length < 8) return true;
  if (BOILERPLATE_LINE_PATTERNS.some((pattern) => pattern.test(compact))) {
    return true;
  }
  return false;
}

/**
 * Build paragraph-preserving plain text for UI display.
 */
export function buildDisplayDescription(
  raw: string | null | undefined
): string | null {
  if (!raw) return null;

  const stripped = stripHtmlPreservingBreaks(raw.replace(/\r/g, ""));
  const decoded = decodeHtmlEntities(stripped);
  const withoutPrefix = cleanPrefix(decoded);

  if (!withoutPrefix) return null;

  const split = withoutPrefix
    .replace(/\u00a0/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .split(/\n\s*\n/g)
    .map(normalizeParagraph)
    .filter((paragraph) => !isBoilerplateParagraph(paragraph));

  if (split.length === 0) return null;

  return split.join("\n\n");
}

const ABBREVIATIONS = new Set([
  "dir",
  "sr",
  "sra",
  "srta",
  "dr",
  "dra",
  "prof",
  "lic",
  "ing",
  "arq",
  "av",
  "gral",
  "cnel",
  "hs",
  "hrs",
  "min",
  "seg",
  "etc",
  "ej",
  "nro",
  "num",
  "núm",
  "ed",
  "vol",
  "cap",
  "pag",
  "pág",
  "fig",
  "tel",
  "cfr",
  "approx",
  "vs",
  "st",
  "mr",
  "mrs",
  "ms",
]);

const CREDIT_SECTION_PATTERN =
  /^(?:artistas(?:\s+seg[uú]n[^:]*)?|curadur[ií]a|direcci[oó]n|dir\.?|elenco|int[eé]rpretes|dramaturgia|autor[ií]a|m[uú]sicos|participan|invitad[oa]s|organiza|presenta|producci[oó]n)\s*:/i;

const LOGISTICS_SECTION_PATTERN =
  /^(?:(?:entrada(?:s)?|inscripci[oó]n|reservas?|cierre|duraci[oó]n|lugar|ubicaci[oó]n|sala)\s*:|(?:entrada(?:s)?\s+(?:libre|gratuita|a\s+la\s+gorra|anticipada)|inscripci[oó]n\s+previa|fotogaler[ií]a\s+del|sala\s+del))/i;

const INLINE_CREDIT_OR_LOGISTICS_AFTER_SENTENCE =
  /[.!?…]["»”')]*\s+(?:(?:artistas(?:\s+seg[uú]n[^:]*)?|curadur[ií]a|direcci[oó]n|dir\.?|elenco|int[eé]rpretes|dramaturgia|autor[ií]a|m[uú]sicos|participan|invitad[oa]s|organiza|presenta|producci[oó]n|cierre|duraci[oó]n|inscripci[oó]n|entradas?|reservas?)\s*:|(?:entrada(?:s)?\s+(?:libre|gratuita|a\s+la\s+gorra|anticipada)|inscripci[oó]n\s+previa|fotogaler[ií]a\s+del|sala\s+del))/i;

function endsWithAbbreviation(beforeDot: string): boolean {
  const tokenMatch = beforeDot.match(
    /(?:^|[\s(«"“])([A-Za-zÁÉÍÓÚáéíóúÑñ]{1,8})\.$/
  );
  if (!tokenMatch) return false;
  const token = tokenMatch[1];
  if (token.length === 1 && /^[A-ZÁÉÍÓÚÑ]$/.test(token)) return true;
  return ABBREVIATIONS.has(token.toLowerCase());
}

function splitSentences(text: string): string[] {
  const sentences: string[] = [];
  const boundaryRe = /([.!?…]["»”')]*)\s+(?=[A-ZÁÉÍÓÚÑ¡¿«"“0-9])/g;
  let start = 0;

  for (const match of text.matchAll(boundaryRe)) {
    const idx = match.index ?? 0;
    const punct = match[1];
    const endOfPunct = idx + punct.length;
    if (
      punct.startsWith(".") &&
      endsWithAbbreviation(text.slice(start, idx + 1))
    ) {
      continue;
    }
    const piece = text.slice(start, endOfPunct).trim();
    if (piece) {
      sentences.push(piece);
      start = idx + match[0].length;
    }
  }

  const tail = text.slice(start).trim();
  if (tail) sentences.push(tail);
  return sentences;
}

/**
 * Return true when a display description is a dense single block or packs
 * distinct credit/logistics sections inline without paragraph breaks.
 */
export function needsParagraphFormatting(
  text: string | null | undefined
): boolean {
  if (!text) return false;
  const trimmed = text.trim();
  if (!trimmed || trimmed.includes("\n\n")) return false;
  if (INLINE_CREDIT_OR_LOGISTICS_AFTER_SENTENCE.test(trimmed)) return true;
  if (trimmed.length >= 180 && splitSentences(trimmed).length >= 2) return true;
  return false;
}

/**
 * Verify a paragraph-formatted string preserves the original text verbatim
 * (allowing only whitespace/blank-line adjustments) and caps paragraph count.
 */
export function preserveExactTextGuard(
  original: string,
  formatted: string
): string | null {
  if (!original || !formatted) return null;
  const paragraphs = formatted
    .replace(/\r/g, "")
    .replace(/\u00a0/g, " ")
    .split(/\n\s*\n/g)
    .map((paragraph) =>
      paragraph
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .join(" ")
        .replace(/[ \t]+/g, " ")
        .trim()
    )
    .filter(Boolean);

  if (paragraphs.length === 0 || paragraphs.length > 5) return null;
  const normalized = paragraphs.join("\n\n");
  if (normalized.replace(/\s+/g, "") !== original.replace(/\s+/g, "")) {
    return null;
  }
  return normalized;
}

type SentenceKind = "narrative" | "credit" | "logistics";

function classifySentence(sentence: string): SentenceKind {
  if (CREDIT_SECTION_PATTERN.test(sentence)) return "credit";
  if (LOGISTICS_SECTION_PATTERN.test(sentence)) return "logistics";
  return "narrative";
}

/**
 * Deterministic fallback that inserts paragraph breaks around credit/logistics
 * sections and balances long multi-sentence blocks without changing any words.
 */
export function formatParagraphsDeterministic(text: string): string {
  const trimmed = text.trim();
  if (!trimmed || trimmed.includes("\n\n")) return trimmed;

  const sentences = splitSentences(trimmed);
  if (sentences.length < 2) return trimmed;

  const groups: { kind: SentenceKind; items: string[] }[] = [];
  for (const sentence of sentences) {
    const kind = classifySentence(sentence);
    const prev = groups[groups.length - 1];
    if (prev && prev.kind === kind) {
      prev.items.push(sentence);
    } else {
      groups.push({ kind, items: [sentence] });
    }
  }

  const paragraphs: string[] = [];
  for (const group of groups) {
    const joined = group.items.join(" ");
    if (group.items.length >= 3 && joined.length >= 280) {
      for (let i = 0; i < group.items.length; i += 2) {
        const chunk = group.items.slice(i, i + 2);
        if (group.items.length - i === 3) {
          paragraphs.push(group.items.slice(i).join(" "));
          break;
        }
        paragraphs.push(chunk.join(" "));
      }
    } else {
      paragraphs.push(joined);
    }
  }

  if (
    paragraphs.length === 1 &&
    sentences.length >= 3 &&
    trimmed.length >= 220
  ) {
    const midpoint = Math.ceil(sentences.length / 2);
    const candidate = `${sentences.slice(0, midpoint).join(" ")}\n\n${sentences.slice(midpoint).join(" ")}`;
    return preserveExactTextGuard(trimmed, candidate) ?? trimmed;
  }

  const candidate = paragraphs.join("\n\n");
  return preserveExactTextGuard(trimmed, candidate) ?? trimmed;
}

function truncateSummary(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const truncated = text.slice(0, maxLength - 1);
  const safe = truncated.replace(/\s+\S*$/, "").trim();
  return `${safe || truncated}…`;
}

/**
 * Non-persisted summary fallback for rendering when AI summary is not ready.
 */
export function buildFallbackSummary(
  raw: string | null | undefined,
  maxLength: number = 200
): string | null {
  const display = buildDisplayDescription(raw);
  if (!display) return null;

  const firstParagraph = display.split(/\n\n/)[0]?.trim();
  if (!firstParagraph) return null;

  const firstSentence =
    firstParagraph.match(/^.*?[.!?](?:\s|$)/)?.[0]?.trim() ?? firstParagraph;
  return truncateSummary(firstSentence, maxLength);
}

interface DescriptionFieldSource {
  description_summary_en?: string | null;
  description_summary_es?: string | null;
  description_display_en?: string | null;
  description_display_es?: string | null;
  description_en?: string | null;
  description_es?: string | null;
}

/**
 * Locale-aware summary fallback chain for card surfaces.
 */
export function pickDescriptionSummary(
  event: DescriptionFieldSource,
  locale: Locale
): string | null {
  if (locale === "es") {
    return (
      event.description_summary_es ??
      event.description_summary_en ??
      buildFallbackSummary(event.description_display_es) ??
      buildFallbackSummary(event.description_display_en) ??
      buildFallbackSummary(event.description_es) ??
      buildFallbackSummary(event.description_en) ??
      null
    );
  }

  return (
    event.description_summary_en ??
    event.description_summary_es ??
    buildFallbackSummary(event.description_display_en) ??
    buildFallbackSummary(event.description_display_es) ??
    buildFallbackSummary(event.description_en) ??
    buildFallbackSummary(event.description_es) ??
    null
  );
}

/**
 * Locale-strict summary chain for SEO meta descriptions and JSON-LD.
 * Never falls back to opposite-language prose before a localized place fallback.
 */
export function pickLocaleOnlyDescriptionSummary(
  event: DescriptionFieldSource,
  locale: Locale
): string | null {
  if (locale === "es") {
    return (
      event.description_summary_es ??
      buildFallbackSummary(event.description_display_es) ??
      buildFallbackSummary(event.description_es) ??
      null
    );
  }

  return (
    event.description_summary_en ??
    buildFallbackSummary(event.description_display_en) ??
    buildFallbackSummary(event.description_en) ??
    null
  );
}

/**
 * Locale-aware full description fallback chain for detail surfaces.
 */
export function pickDisplayDescription(
  event: DescriptionFieldSource,
  locale: Locale
): string | null {
  if (locale === "es") {
    return (
      event.description_display_es ??
      event.description_display_en ??
      buildDisplayDescription(event.description_es) ??
      buildDisplayDescription(event.description_en) ??
      null
    );
  }

  return (
    event.description_display_en ??
    event.description_display_es ??
    buildDisplayDescription(event.description_en) ??
    buildDisplayDescription(event.description_es) ??
    null
  );
}
