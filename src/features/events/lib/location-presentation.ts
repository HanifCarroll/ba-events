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

// Matches standalone city/country, CPA postal codes ("C1414", "C1414BGD"),
// or combined postal+city segments ("C1085 CABA", "C1152 Cdad. Autónoma de Buenos Aires").
const REDUNDANT_CITY_OR_CPA_SEGMENT = new RegExp(
  `^(?:${CITY_BOILERPLATE}|${CPA_POSTAL}|${CPA_POSTAL}\\s+${CITY_BOILERPLATE}|${CITY_BOILERPLATE}\\s+${CPA_POSTAL})$`,
  "i"
);
const FOUR_DIGIT_POSTAL = /^\d{4}$/;
const PURE_HOUSE_NUMBER = /^\d{1,5}[a-z]?$/i;

const LEADING_NUMBER_STREET = /^(\d{1,5})\s+(.+)$/;
const NUMBERED_BA_STREET_ONLY =
  /^(?:\d{1,2}\s+(?:de\s+(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)|orientales))$/i;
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

  const segments = trimmed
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
    // Only strip a bare 4-digit segment if it sits after an explicit city/country
    // segment (e.g. "..., Buenos Aires, 1414") or another redundant suffix, never
    // when it directly follows a street name ("Loyola, 1200").
    const prev = segments[segments.length - 2] ?? "";
    if (
      FOUR_DIGIT_POSTAL.test(tail) &&
      (REDUNDANT_CITY_OR_CPA_SEGMENT.test(prev) ||
        (strippedCityOrCpa && segments.length > 2))
    ) {
      segments.pop();
      continue;
    }
    break;
  }

  // Merge comma-separated street + house number ("Loyola, 1200" -> "Loyola 1200").
  if (
    segments.length === 2 &&
    segments[0] &&
    segments[1] &&
    PURE_HOUSE_NUMBER.test(segments[1]) &&
    !/\b\d{1,5}[a-z]?$/i.test(segments[0])
  ) {
    segments[0] = `${segments[0]} ${segments[1]}`;
    segments.pop();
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
export function formatDisplayVenueName(
  venueName: string | null | undefined,
  venueAddress?: string | null
): string | null {
  const trimmed = venueName?.trim();
  if (!trimmed) return null;
  const formattedName = formatDisplayVenueAddress(trimmed);
  if (!formattedName || formattedName === trimmed) return trimmed;
  if (venueAddress) {
    const formattedAddress = formatDisplayVenueAddress(venueAddress);
    if (
      formattedAddress &&
      (normalizeLocationText(trimmed) === normalizeLocationText(venueAddress) ||
        normalizeLocationText(formattedName) ===
          normalizeLocationText(formattedAddress))
    ) {
      return formattedName;
    }
  }
  const segments = trimmed.split(",").map((s) => s.trim());
  if (
    segments.length > 1 &&
    REDUNDANT_CITY_OR_CPA_SEGMENT.test(segments[segments.length - 1] ?? "")
  ) {
    return formattedName;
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
