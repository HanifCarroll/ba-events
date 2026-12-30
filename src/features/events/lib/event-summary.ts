import { pickLocaleOnlyDescriptionSummary } from "#features/events/lib/description-presentation.ts";
import { Admission, resolveAdmission } from "#shared/domain/admission.ts";
import {
  formatDisplayVenueName,
  formatStructuredVenueAddress,
} from "#shared/domain/location-presentation.ts";
import { isPublicLocation } from "#shared/domain/public-location.ts";
import { BA_TIMEZONE } from "#shared/lib/constants.ts";
import type { EventWithVenue } from "#shared/lib/types.ts";
import { normalizeText } from "#shared/lib/utils/normalize-text.ts";

/**
 * Locale-aware summary + fallback for meta descriptions and native-share text.
 * Defaults to English to match the legacy `head` (which used no locale).
 */
type SummaryFields = Pick<EventWithVenue, "venue_neighborhood"> &
  Parameters<typeof pickLocaleOnlyDescriptionSummary>[0];

export function buildEventSummary(
  event: SummaryFields,
  locale: "en" | "es" = "en"
): string {
  const summary = pickLocaleOnlyDescriptionSummary(event, locale);
  const fallback =
    locale === "es"
      ? event.venue_neighborhood
        ? `Evento en ${event.venue_neighborhood}`
        : "Evento en Buenos Aires"
      : event.venue_neighborhood
        ? `Event in ${event.venue_neighborhood}`
        : "Event in Buenos Aires";
  const base = summary && summary.length > 0 ? summary : fallback;
  const maxLength = 160;

  if (base.length <= maxLength) return base;
  return `${base.slice(0, maxLength - 3).trim()}...`;
}

/**
 * JSON-LD structured data for the event detail page (SEO).
 */
export function buildEventJsonLd(
  event: SummaryFields &
    Pick<
      EventWithVenue,
      | "name"
      | "starts_at"
      | "ends_at"
      | "is_all_day"
      | "time_tba"
      | "location_hidden"
      | "location_tba"
      | "venue_name"
      | "source"
      | "status"
      | "ticket_url"
      | "price"
      | "is_free"
    > &
    Partial<
      Pick<
        EventWithVenue,
        | "payWhatYouCan"
        | "doors_at"
        | "organizer_name"
        | "organizer_url"
        | "performers"
        | "offers_valid_from"
        | "venue_address"
      >
    >,
  eventUrl: string,
  imageUrl: string,
  locale: "en" | "es" = "en"
) {
  const admission = resolveAdmission(event);
  const isFree = Admission.$is("Free")(admission);
  const showVenue = isPublicLocation(event);
  const venueName = showVenue
    ? formatDisplayVenueName(event.venue_name, event.venue_address) || undefined
    : undefined;
  // Luma uses is_all_day for long events with actual start and end times.
  const dateOnly =
    event.time_tba || (event.is_all_day && event.source !== "luma");
  const localDate = (value: string) =>
    new Date(value).toLocaleDateString("en-CA", { timeZone: BA_TIMEZONE });
  const startDate = dateOnly ? localDate(event.starts_at) : event.starts_at;
  const endDate = event.ends_at
    ? dateOnly
      ? localDate(event.ends_at)
      : event.ends_at
    : undefined;
  const status = {
    scheduled: "EventScheduled",
    past: "EventScheduled",
    canceled: "EventCancelled",
    postponed: "EventPostponed",
    pending_review: undefined,
  }[event.status];

  // BA Tourism copies its info page into ticket_url even when it isn't an admission link.
  const ticketUrl = event.source !== "ba-tourism" && event.ticket_url?.trim();
  const price = Admission.$match(admission, {
    Free: () => 0,
    PayWhatYouCan: () => undefined,
    Paid: ({ amount }) => amount,
    Unknown: () => undefined,
  });
  const isUpcoming =
    event.status === "scheduled" || event.status === "postponed";
  const organizerName = event.organizer_name?.trim();
  const descriptions = ` ${normalizeText([event.description_es, event.description_en].join(" "))} `;
  const performer = event.performers?.map(({ name, url }) => {
    const label = normalizeText(name);
    const soloist =
      label &&
      ["solista", "soloist"].some((role) =>
        descriptions.includes(` ${role} ${label} `)
      );
    return {
      "@type": soloist ? "Person" : "PerformingGroup",
      name,
      ...(url ? { url } : {}),
    };
  });

  return {
    "@context": "https://schema.org",
    "@type": "Event",
    name: event.name,
    description: buildEventSummary(event, locale),
    startDate,
    endDate,
    ...(event.doors_at ? { doorTime: event.doors_at } : {}),
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    eventStatus: status ? `https://schema.org/${status}` : undefined,
    image: imageUrl,
    url: eventUrl,
    location: {
      "@type": "Place",
      name: venueName,
      address: {
        "@type": "PostalAddress",
        addressLocality: "Buenos Aires",
        addressCountry: "AR",
        streetAddress: showVenue
          ? formatStructuredVenueAddress(
              event.venue_name,
              event.venue_address ?? null
            ) || undefined
          : undefined,
      },
    },
    ...(organizerName
      ? {
          organizer: {
            "@type": "Organization",
            name: organizerName,
            url: event.organizer_url?.trim() || undefined,
          },
        }
      : {}),
    ...(performer?.length ? { performer } : {}),
    isAccessibleForFree: isFree || undefined,
    offers:
      isUpcoming && (ticketUrl || price != null)
        ? {
            "@type": "Offer",
            ...(ticketUrl
              ? {
                  url: ticketUrl,
                  ...(event.offers_valid_from
                    ? { validFrom: event.offers_valid_from }
                    : {}),
                }
              : {}),
            ...(price != null ? { price, priceCurrency: "ARS" } : {}),
          }
        : undefined,
  };
}
