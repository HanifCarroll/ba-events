import { NEIGHBORHOODS, type Neighborhood } from "./ba-geo.ts";
import { normalizeText } from "./text.ts";

/** Canonical site origin, discovery route slugs, and external map links. */

export const SITE_ORIGIN = "https://baeventos.com";

export const ENGLISH_BARRIO_SLUGS = [
  "palermo",
  "recoleta",
  "san-telmo",
  "villa-crespo",
  "la-boca",
  "puerto-madero",
] as const;

export type EnglishBarrioSlug = (typeof ENGLISH_BARRIO_SLUGS)[number];

export const ENGLISH_BARRIO_PATH_SET: ReadonlySet<string> = new Set(
  ENGLISH_BARRIO_SLUGS.map((slug) => `/en/${slug}`)
);

/** Build a Google Maps place search URL for a Buenos Aires address or venue query. */
export function buildGoogleMapsSearchUrl(query: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

/** Build a Google Maps directions URL, defaulting to public transit when an origin is supplied. */
export function buildGoogleMapsDirectionsUrl(
  destination: string,
  origin?: string
): string {
  const encodedDestination = encodeURIComponent(destination);
  const trimmedOrigin = origin?.trim();
  if (trimmedOrigin) {
    return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(trimmedOrigin)}&destination=${encodedDestination}&travelmode=transit`;
  }
  return `https://www.google.com/maps/dir/?api=1&destination=${encodedDestination}`;
}

export const placeSlug = (name: string) =>
  normalizeText(name).replaceAll(" ", "-");

export const barriosBySlug: ReadonlyMap<string, Neighborhood> = new Map(
  NEIGHBORHOODS.map((name) => [placeSlug(name), name])
);

export const barrioPaths: ReadonlyMap<string, string> = new Map(
  NEIGHBORHOODS.map((name) => [name, `/agenda/barrio/${placeSlug(name)}`])
);

export const englishBarrioPaths: ReadonlyMap<string, string> = new Map(
  ENGLISH_BARRIO_SLUGS.flatMap((slug) => {
    const barrio = barriosBySlug.get(slug);
    return barrio ? [[barrio, `/en/${slug}`]] : [];
  })
);
