/**
 * Normalizes and validates Instagram usernames from handles or profile URLs.
 * Shared across server discovery, importers, and client components.
 */

const RESERVED_INSTAGRAM_PATHS = new Set([
  "p",
  "reel",
  "reels",
  "stories",
  "explore",
  "accounts",
  "share",
  "sharer",
  "about",
  "legal",
  "directory",
  "developer",
  "tv",
  "direct",
  "tags",
  "locations",
  "graphql",
  "api",
  "oauth",
  "challenge",
  "privacy",
  "terms",
  "help",
  "nametag",
  "ar",
  "web",
]);

const INSTAGRAM_URL_HOST_RE = /^(?:www\.|m\.)?(?:instagram\.com|instagr\.am)$/i;
const INSTAGRAM_HANDLE_RE = /^[a-z0-9_.]{1,30}$/i;

function extractSegmentFromUrlString(raw: string): string | null {
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }
  if (!INSTAGRAM_URL_HOST_RE.test(parsed.hostname)) return null;
  const firstSegment = parsed.pathname.split("/").find(Boolean);
  return firstSegment ?? null;
}

/**
 * Normalizes an Instagram handle or profile URL to lowercase without `@`,
 * returning `null` for non-profile URLs (posts, reels, explore) or invalid syntax.
 */
export function normalizeInstagramHandle(
  raw: string | null | undefined
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let candidate = trimmed;
  if (
    /^https?:\/\//i.test(trimmed) ||
    /^(?:www\.|m\.)?(?:instagram\.com|instagr\.am)\//i.test(trimmed)
  ) {
    const seg = extractSegmentFromUrlString(trimmed);
    if (!seg) return null;
    candidate = seg;
  }

  candidate = candidate.replace(/^@+/, "").split(/[/?#]/)[0]?.trim() ?? "";
  if (!candidate || candidate.length > 30) return null;
  if (
    candidate.includes("..") ||
    candidate.startsWith(".") ||
    candidate.endsWith(".")
  ) {
    return null;
  }
  if (!INSTAGRAM_HANDLE_RE.test(candidate)) return null;

  const lower = candidate.toLowerCase();
  if (RESERVED_INSTAGRAM_PATHS.has(lower)) return null;
  return lower;
}

export function venueInstagramUrl(
  raw: string | null | undefined
): string | null {
  const handle = normalizeInstagramHandle(raw);
  return handle ? `https://www.instagram.com/${handle}/` : null;
}
