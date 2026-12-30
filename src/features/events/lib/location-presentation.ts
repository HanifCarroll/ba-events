function normalizeLocationText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("es-AR")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const REDUNDANT_CITY_SEGMENT =
  /^(?:argentina|buenos aires|caba|c\.a\.b\.a\.?|capital federal|(?:ciudad|cdad\.?)(?:\s+aut[oó]noma)?\s+de\s+buenos\s+aires|autonomous\s+city\s+of\s+buenos\s+aires|c\d{4}[a-z]{0,3}|\d{4})$/i;

const LEADING_NUMBER_STREET = /^(\d{1,5})\s+(.+)$/;
const NUMBERED_BA_STREET =
  /^(?:de\s+(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)|orientales)\b/i;

/**
 * Format stored venue addresses for local display without mutating stored data:
 * drops trailing Buenos Aires / CABA / postal code boilerplate and reorders
 * Google-Maps leading-number addresses ("1200 Julián Álvarez" -> "Julián Álvarez 1200").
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

  while (
    segments.length > 1 &&
    REDUNDANT_CITY_SEGMENT.test(segments[segments.length - 1] ?? "")
  ) {
    segments.pop();
  }

  const head = segments[0];
  if (head) {
    const match = LEADING_NUMBER_STREET.exec(head);
    if (match) {
      const num = match[1];
      const street = match[2]?.trim() ?? "";
      const alreadyHasHeight = /\b\d{1,5}[a-z]?$/.test(street);
      const isIntersection = /\s(?:y|e|&|\/)\s/i.test(street);
      const isNamedDateStreet = NUMBERED_BA_STREET.test(street);
      const startsWithLetter = /^[\p{L}]/u.test(street);
      if (
        num &&
        street &&
        startsWithLetter &&
        !alreadyHasHeight &&
        !isIntersection &&
        !isNamedDateStreet
      ) {
        segments[0] = `${street} ${num}`;
      }
    }
  }

  const formatted = segments.join(", ").trim();
  return formatted || trimmed;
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

  const normalizedVenue = normalizeLocationText(venueName);
  if (
    normalizedVenue === normalizeLocationText(displayAddress) ||
    (venueAddress && normalizedVenue === normalizeLocationText(venueAddress))
  ) {
    return null;
  }
  return displayAddress;
}
