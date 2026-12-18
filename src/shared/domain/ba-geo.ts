import { NEIGHBORHOODS, type Neighborhood } from "#shared/lib/types.ts";

/**
 * Canonical Buenos Aires (CABA) geographic, street, and barrio normalization helpers.
 *
 * Shared across catalog venue identity, Instagram Intake USIG verification,
 * publisher review barrio lookups, and Nominatim neighborhood mapping.
 */

export const CABA_BOUNDS = {
  minLat: -34.705, // South boundary
  maxLat: -34.527, // North boundary
  minLng: -58.531, // West boundary
  maxLng: -58.335, // East boundary
} as const;

export function foldDiacritics(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function foldDiacriticsUpper(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .replace(/\s+/gu, " ")
    .trim();
}

/** Exact accent-folded match against the 48 official CABA barrios. */
export function normalizeBarrioExact(
  given: string | null | undefined
): Neighborhood | null {
  if (!given) return null;
  const target = foldDiacritics(given.trim()).replace(/\s+/gu, " ");
  if (!target) return null;
  return (
    NEIGHBORHOODS.find(
      (item) => foldDiacritics(item).replace(/\s+/gu, " ") === target
    ) ?? null
  );
}

/** Matches a marked Spanish ordinal inside a street name or address key (e.g. "humberto 1º"). */
export const MARKED_ORDINAL_RE = /\d[ºª](?= |$)/u;

export function hasMarkedOrdinal(streetOrKey: string): boolean {
  return MARKED_ORDINAL_RE.test(streetOrKey);
}

/** Verified canonical street spelling aliases confirmed against USIG. */
const CANONICAL_STREET_ALIASES: Readonly<Record<string, string>> = {
  "humberto primo": "humberto 1º",
};

export function canonicalStreetName(street: string): string {
  return CANONICAL_STREET_ALIASES[street] ?? street;
}

/** Format a street name for USIG `/datos_utiles` queries (handles CALLE, AV/AVDA/AVENIDA, PJE/PASAJE, and verified aliases). */
export function normalizeStreetForUsig(street: string): string {
  const folded = foldDiacriticsUpper(street)
    .replace(/^CALLE /u, "")
    .replace(/^(?:AV\.?|AVDA\.?|AVENIDA) (.+)$/u, "$1 AV.")
    .replace(/^(?:PJE\.?|PASAJE) (.+)$/u, "$1")
    .replace(/ AV$/u, " AV.");
  if (folded === "HUMBERTO PRIMO") return "HUMBERTO 1°";
  return folded;
}
