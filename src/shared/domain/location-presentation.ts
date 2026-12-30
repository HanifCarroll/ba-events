function normalizeLocationText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("es-AR")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const CITY_BOILERPLATE =
  "(?:argentina|buenos aires|caba|c\\.a\\.b\\.a\\.?|capital federal|(?:ciudad|cdad\\.?)(?:\\s+aut[oó]noma)?\\s+de\\s+buenos\\s+aires|autonomous\\s+city\\s+of\\s+buenos\\s+aires)";
const CPA_POSTAL = "c\\d{4}[a-z]{0,3}";
const COMBINED_POSTAL = `(?:${CPA_POSTAL}|\\d{4})`;

// Matches standalone city/country, CPA postal codes ("C1414", "C1414BGD"),
// or combined postal+city segments ("C1085 CABA", "1414 Buenos Aires",
// "C1152 Cdad. Autónoma de Buenos Aires").
const REDUNDANT_CITY_OR_CPA_SEGMENT = new RegExp(
  `^(?:${CITY_BOILERPLATE}|${CPA_POSTAL}|${COMBINED_POSTAL}\\s+${CITY_BOILERPLATE}|${CITY_BOILERPLATE}\\s+${COMBINED_POSTAL})$`,
  "i"
);
const FOUR_DIGIT_POSTAL = /^\d{4}$/;
const STRAY_CPA_LETTERS = /^[A-Z]{3}$/;
const PURE_HOUSE_NUMBER = /^\d{1,5}[a-z]?$/i;

const LEADING_NUMBER_STREET = /^(\d{1,5})\s+(.+)$/;
const STREET_TYPE_PREFIX =
  /^(?:\d{1,5}\s+)?(?:av\.?|avenida|calle|pasaje|pje\.?|boulevard|bv\.?|diag\.?|diagonal)\b/i;
const NUMBERED_BA_STREET_ONLY =
  /^(?:(?:av\.?|avenida|calle|pasaje|pje\.?|boulevard|bv\.?|diag\.?|diagonal)\s+)?(?:\d{1,2}\s+(?:de\s+(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?:\s+de\s+\d{4})?|orientales))$/i;
const NUMBERED_BA_STREET_TAIL =
  /^(?:de\s+(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)|orientales)\b/i;

/**
 * Format stored venue addresses for local display without mutating stored data:
 * drops trailing Buenos Aires / CABA / postal code boilerplate and reorders
 * Google-Maps leading-number addresses ("1200 Julián Álvarez" -> "Julián Álvarez 1200",
 * "201 25 de Mayo" -> "25 de Mayo 201", "Loyola, 1200, CABA" -> "Loyola 1200").
 */
export function formatDisplayVenueAddress(
  venueAddress: string | null | undefined
): string | null {
  const trimmed = venueAddress?.trim();
  if (!trimmed) return null;

  const { segments } = stripRedundantAddressSuffixes(trimmed);

  // Merge trailing comma-separated street + house number
  // ("Loyola, 1200" -> "Loyola 1200", "Centro Cultural, Loyola, 1200" -> "Centro Cultural, Loyola 1200").
  if (segments.length >= 2) {
    const last = segments[segments.length - 1];
    const street = segments[segments.length - 2];
    if (
      last &&
      street &&
      PURE_HOUSE_NUMBER.test(last) &&
      (NUMBERED_BA_STREET_ONLY.test(street) ||
        !/\b\d{1,5}[a-z]?$/i.test(street))
    ) {
      segments[segments.length - 2] = `${street} ${last}`;
      segments.pop();
    }
  }

  const head = segments[0];
  if (head) {
    const match = LEADING_NUMBER_STREET.exec(head);
    if (match) {
      const num = match[1];
      const rest = match[2]?.trim() ?? "";
      // Case 1: Leading house number before a numbered BA street ("201 25 de Mayo", "1200 33 Orientales").
      if (num && rest && NUMBERED_BA_STREET_ONLY.test(rest)) {
        segments[0] = `${rest} ${num}`;
      } else {
        const alreadyHasHeight = /\b\d{1,5}[a-z]?$/i.test(rest);
        const isIntersection = /\s(?:y|e|&|\/)\s/i.test(rest);
        const isNamedDateStreet = NUMBERED_BA_STREET_TAIL.test(rest);
        const startsWithLetter = /^[\p{L}]/u.test(rest);
        if (
          num &&
          rest &&
          startsWithLetter &&
          !alreadyHasHeight &&
          !isIntersection &&
          !isNamedDateStreet
        ) {
          segments[0] = `${rest} ${num}`;
        }
      }
    }
  }

  const formatted = segments.join(", ").trim();
  return formatted || trimmed;
}

/**
 * Format a venue's display name when the importer stored a raw Google-Maps
 * street address as the venue name itself. Ordinary venue names are unchanged.
 */
function stripRedundantAddressSuffixes(value: string): {
  segments: string[];
  strippedCityOrCpa: boolean;
} {
  const segments = value
    .split(",")
    .map((segment) => segment.trim())
    .filter(Boolean);

  let strippedCityOrCpa = false;
  while (segments.length > 1) {
    const tail = segments[segments.length - 1] ?? "";
    if (REDUNDANT_CITY_OR_CPA_SEGMENT.test(tail)) {
      segments.pop();
      strippedCityOrCpa = true;
      continue;
    }
    // Strip a bare 4-digit postal code when it follows a city/CPA segment
    // ("..., Buenos Aires, 1414"), or sits between a street that already has a
    // house number and stripped city/CPA boilerplate ("1530 Av. Corrientes, 1042, Buenos Aires").
    // Never strip it when it follows an unnumbered street ("Loyola, 1200" or "Centro Cultural, Loyola, 1200").
    const prev = segments[segments.length - 2] ?? "";
    const prevIsNumberedStreetOnly = NUMBERED_BA_STREET_ONLY.test(prev);
    const prevHasHouseNumber =
      !prevIsNumberedStreetOnly &&
      (/\b\d{1,5}[a-z]?$/i.test(prev) || /^\d{1,5}\s+/.test(prev));
    if (
      FOUR_DIGIT_POSTAL.test(tail) &&
      (REDUNDANT_CITY_OR_CPA_SEGMENT.test(prev) ||
        (strippedCityOrCpa && prevHasHouseNumber))
    ) {
      segments.pop();
      strippedCityOrCpa = true;
      continue;
    }
    // Strip stray 3-letter CPA suffixes ("2155 Paraguay, ABG, Cdad. Autónoma..., C1121")
    // when they sat right before stripped city/CPA boilerplate and after a numbered street.
    if (
      strippedCityOrCpa &&
      STRAY_CPA_LETTERS.test(tail) &&
      (/\b\d{1,5}[a-z]?$/i.test(prev) || /^\d{1,5}\s+/.test(prev))
    ) {
      segments.pop();
      continue;
    }
    break;
  }

  return { segments, strippedCityOrCpa };
}

function hasRedundantAddressSuffix(value: string): boolean {
  return stripRedundantAddressSuffixes(value).strippedCityOrCpa;
}

function looksLikeExplicitStreet(value: string): boolean {
  if (STREET_TYPE_PREFIX.test(value)) return true;
  const match = LEADING_NUMBER_STREET.exec(value);
  return Boolean(match?.[2] && NUMBERED_BA_STREET_ONLY.test(match[2].trim()));
}

export function formatDisplayVenueName(
  venueName: string | null | undefined,
  venueAddress?: string | null
): string | null {
  const trimmed = venueName?.trim();
  if (!trimmed) return null;
  const formattedName = formatDisplayVenueAddress(trimmed);
  if (!formattedName || formattedName === trimmed) return trimmed;
  // Format whenever the venue name itself carries trailing Buenos Aires/CPA
  // boilerplate (works even on card projections without venue_address).
  if (hasRedundantAddressSuffix(trimmed)) {
    return formattedName;
  }
  // When venueAddress is present, reorder a street-only venue name only when
  // there is positive address evidence (city/CPA boilerplate on venueAddress
  // or an explicit street prefix), never plain venue titles like "5 a La Cara".
  if (venueAddress) {
    const trimmedAddress = venueAddress.trim();
    const formattedAddress = formatDisplayVenueAddress(trimmedAddress);
    const hasAddressEvidence =
      hasRedundantAddressSuffix(trimmedAddress) ||
      looksLikeExplicitStreet(trimmed);
    if (
      hasAddressEvidence &&
      formattedAddress &&
      (normalizeLocationText(trimmed) ===
        normalizeLocationText(trimmedAddress) ||
        normalizeLocationText(formattedName) ===
          normalizeLocationText(formattedAddress))
    ) {
      return formattedName;
    }
  }
  return trimmed;
}

/**
 * Hide a separate address row when the source used the street address as the
 * venue name. The stored source fields remain unchanged.
 */
export function getDistinctVenueAddress(
  venueName: string | null,
  venueAddress: string | null
): string | null {
  const displayAddress = formatDisplayVenueAddress(venueAddress);
  if (!displayAddress) return null;
  if (!venueName) return displayAddress;

  const displayName =
    formatDisplayVenueName(venueName, venueAddress) ?? venueName;
  const normalizedVenue = normalizeLocationText(displayName);
  const normalizedRawVenue = normalizeLocationText(venueName);
  const normalizedAddress = normalizeLocationText(displayAddress);
  if (
    normalizedVenue === normalizedAddress ||
    normalizedRawVenue === normalizedAddress ||
    (venueAddress && normalizedRawVenue === normalizeLocationText(venueAddress))
  ) {
    return null;
  }
  return displayAddress;
}

/**
 * Format a venue address for structured data (JSON-LD `streetAddress`).
 * Keeps the address even when it equals `venueName` (unlike visible rows),
 * while preserving plain venue titles like "5 a La Cara" unchanged.
 */
export function formatStructuredVenueAddress(
  venueName: string | null | undefined,
  venueAddress: string | null | undefined
): string | null {
  const trimmed = venueAddress?.trim();
  if (!trimmed) return null;
  if (
    venueName &&
    normalizeLocationText(venueName) === normalizeLocationText(trimmed) &&
    !hasRedundantAddressSuffix(trimmed) &&
    !looksLikeExplicitStreet(trimmed)
  ) {
    return trimmed;
  }
  return formatDisplayVenueAddress(trimmed);
}
