/**
 * Neighborhood Mapping Utilities
 *
 * Pure functions for mapping scraped neighborhood strings to valid Neighborhood types.
 */
import { foldDiacritics, normalizeBarrioExact } from "#shared/domain/ba-geo.ts";
import type { Neighborhood } from "#shared/lib/types.ts";
import { NEIGHBORHOODS } from "#shared/lib/types.ts";

const NEIGHBORHOOD_ALIASES: Readonly<Record<string, Neighborhood>> = {
  microcentro: "San Nicolás",
  centro: "San Nicolás",
  congreso: "Balvanera",
  once: "Balvanera",
  abasto: "Balvanera",
  tribunales: "San Nicolás",
  "barrio norte": "Recoleta",
  canitas: "Palermo",
  "las canitas": "Palermo",
  soho: "Palermo",
  "palermo soho": "Palermo",
  hollywood: "Palermo",
  "palermo hollywood": "Palermo",
  botanico: "Palermo",
};

/**
 * Map scraped neighborhood string to valid Neighborhood type.
 * Checks accent-folded exact matches, then known aliases, then safe substring matches
 * (only when the input is specific enough to contain a full barrio name).
 */
export function mapToNeighborhood(
  scraped: string | null | undefined
): Neighborhood | null {
  if (!scraped) return null;

  const exact = normalizeBarrioExact(scraped);
  if (exact) return exact;

  const folded = foldDiacritics(scraped.trim()).replace(/\s+/gu, " ");
  if (!folded) return null;

  const aliasMatch = NEIGHBORHOOD_ALIASES[folded];
  if (aliasMatch) return aliasMatch;

  // Match only when the input contains a full barrio name (e.g. "Palermo Viejo"),
  // never when a short ambiguous prefix like "Villa" is a substring of many barrios.
  const containedMatch = NEIGHBORHOODS.find((n) =>
    folded.includes(foldDiacritics(n))
  );
  return containedMatch ?? null;
}
