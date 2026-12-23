// All 48 official CABA neighborhoods
export const NEIGHBORHOODS = [
  "Agronomía",
  "Almagro",
  "Balvanera",
  "Barracas",
  "Belgrano",
  "Boedo",
  "Caballito",
  "Chacarita",
  "Coghlan",
  "Colegiales",
  "Constitución",
  "Flores",
  "Floresta",
  "La Boca",
  "La Paternal",
  "Liniers",
  "Mataderos",
  "Monte Castro",
  "Monserrat",
  "Nueva Pompeya",
  "Núñez",
  "Palermo",
  "Parque Avellaneda",
  "Parque Chacabuco",
  "Parque Chas",
  "Parque Patricios",
  "Puerto Madero",
  "Recoleta",
  "Retiro",
  "Saavedra",
  "San Cristóbal",
  "San Nicolás",
  "San Telmo",
  "Vélez Sársfield",
  "Versalles",
  "Villa Crespo",
  "Villa del Parque",
  "Villa Devoto",
  "Villa General Mitre",
  "Villa Lugano",
  "Villa Luro",
  "Villa Ortúzar",
  "Villa Pueyrredón",
  "Villa Real",
  "Villa Riachuelo",
  "Villa Santa Rita",
  "Villa Soldati",
  "Villa Urquiza",
] as const;

export type Neighborhood = (typeof NEIGHBORHOODS)[number];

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

/**
 * Patterns that indicate a venue name is actually a street address.
 * These are common Buenos Aires address formats.
 */
const ADDRESS_PATTERNS = [
  /^Av\.?\s+/i, // Av. Corrientes, Av Santa Fe
  /^Avenida\s+/i, // Avenida de Mayo
  /^Calle\s+/i, // Calle Florida
  /^Pasaje\s+/i, // Pasaje Something
  /^Cnel\.?\s+/i, // Cnel. Niceto Vega
  /^\d+\s+[A-Za-z]/, // 1234 Thames (number first)
  /[A-Za-z]+\s+\d{2,5}$/, // Thames 1234 (street + number at end)
  /[A-Za-z]+\s+\d{2,5}\s*,/, // Thames 1234, CABA
  /\s+(y|&)\s+/i, // Corrientes y Callao (intersection)
  /\s+esq\.?\s+/i, // Corrientes esq. Callao
  /\s+entre\s+/i, // Maure 3955 entre Fraga y Guevara
  /,\s*(piso|local|of|depto|dto)/i, // ..., Piso 5
  /^(Piso|Local|Oficina|Depto)\s+/i, // Piso 5 (starts with floor/unit)
];

/**
 * Check if a venue name looks like a street address rather than a business name.
 */
export function isAddressLikeVenueName(name: string): boolean {
  if (!name) return false;
  const trimmed = name.trim();
  return ADDRESS_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/**
 * Patterns that indicate a placeholder address rather than a real venue.
 * These are shown by event platforms when the host hides the address until registration.
 */
const PLACEHOLDER_PATTERNS = [
  /register\s*(to\s*)?see\s*address/i,
  /address\s*(to\s*be\s*)?(confirmed|tba|tbd)/i,
  /location\s*(to\s*be\s*)?(confirmed|tba|tbd|announced)/i,
  /^tba$/i,
  /^tbd$/i,
  /^to\s*be\s*(announced|confirmed|determined)$/i,
];

/**
 * Patterns that indicate garbage/invalid venue names.
 * These catch AI-generated explanatory text that slipped through extraction.
 */
const GARBAGE_VENUE_PATTERNS = [
  /^null\b/i, // Starts with "null" (AI saying no venue)
  /no\s*(specific\s*)?(physical\s*)?venue/i, // "no venue", "no specific venue", etc.
  /needs\s*a\s*location/i, // "Needs a location"
  /location\s*(field|section)/i, // "location field", "location section"
  /the\s*event\s*page/i, // "The event page shows..."
  /not\s*been\s*(specified|designated|assigned)/i, // "has not been specified"
  /n\/a/i, // "N/A"
  /^online\s*event$/i, // "Online event"
  /^virtual$/i, // "Virtual"
];

/**
 * Check if a venue name or address is a placeholder (not a real location).
 * Returns true for text like "Register to See Address", "TBA", etc.
 */
export function isPlaceholderVenue(text: string | null | undefined): boolean {
  if (!text) return false;
  const trimmed = text.trim();
  if (!trimmed) return false;
  return PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(trimmed));
}

// Barrios named after a real park: "Parque Chacabuco" is also a place you can hold an event in.
const PLACE_BARRIOS = new Set([
  "parque avellaneda",
  "parque chacabuco",
  "parque patricios",
]);
const BARRIO_WORDS = [
  ...NEIGHBORHOODS.map(foldDiacritics).filter(
    (name) => !PLACE_BARRIOS.has(name)
  ),
  "microcentro",
];
const CITY_WORDS = [
  "ciudad autonoma de buenos aires",
  "cdad autonoma de buenos aires",
  "provincia de buenos aires",
  "capital federal",
  "buenos aires",
  "caba",
  "argentina",
  "comuna \\d+",
];
const wordsPattern = (list: string[]) =>
  new RegExp(
    `\\b(?:${[...list].sort((a, b) => b.length - a.length).join("|")})\\b`,
    "g"
  );
const BARRIO_PATTERN = wordsPattern(BARRIO_WORDS);
const CITY_PATTERN = new RegExp(
  `${wordsPattern(CITY_WORDS).source}|\\b[a-z]\\d{4}[a-z]{0,3}\\b`,
  "g"
);

/**
 * What a "venue" name is when it names only an area: `'city'` for a city, region,
 * or postal code ("Buenos Aires, Argentina", "C1437EFA C1437EFA, Argentina", "CABA"),
 * `'barrio'` when a barrio is in it ("Caballito", "Palermo, Buenos Aires"), and null
 * for anything else. Sources fill these in when the real address is hidden or unknown.
 */
export function areaOnlyVenueName(
  text: string | null | undefined
): "city" | "barrio" | null {
  if (!text) return null;
  const folded = foldDiacritics(text)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  if (!folded) return null;
  const withoutCity = folded.replace(CITY_PATTERN, " ").trim();
  if (!withoutCity) return "city";
  return withoutCity.replace(BARRIO_PATTERN, " ").trim() ? null : "barrio";
}

/**
 * Check if a venue name is garbage/invalid (AI-generated explanation, not a real venue).
 * Returns true for text like "null The event page...", "No specific venue", etc.
 */
export function isGarbageVenueName(text: string | null | undefined): boolean {
  if (!text) return true; // Empty is garbage
  const trimmed = text.trim();
  if (!trimmed) return true;

  // Too short to be a real venue name
  if (trimmed.length < 3) return true;

  // Too long - real venue names are rarely over 100 chars
  if (trimmed.length > 150) return true;

  // Check garbage patterns
  return GARBAGE_VENUE_PATTERNS.some((pattern) => pattern.test(trimmed));
}
