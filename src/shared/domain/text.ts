/**
 * Shared text normalization for token-boundary matching.
 *
 * Lowercase, strip diacritics, collapse punctuation and whitespace.
 * "Ortúzar", "ORTUZAR" and "ortuzar" all become "ortuzar".
 */
export function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Fold typographic variants, such as mathematical bold, without removing caption line breaks. */
export const normalizeEvidenceSpelling = (value: string) =>
  value.normalize("NFKC");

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
