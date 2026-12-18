import { pickLocaleOnlyDescriptionSummary } from "#features/events/lib/description-presentation.ts";
import * as m from "#paraglide/messages.js";
import { getLocale } from "#paraglide/runtime.js";
import {
  Admission,
  resolveAdmission,
} from "#shared/domain/admission.ts";
import { isPublicLocation } from "#shared/domain/public-location.ts";
import { BA_TIMEZONE } from "#shared/lib/constants.ts";
import type { EventKind } from "#shared/lib/event-kind.ts";
import type { EventWithVenue } from "#shared/lib/types.ts";
import { normalizeText } from "#shared/lib/utils/normalize-text.ts";

const KIND_MESSAGES: Record<
  EventKind,
  (inputs?: Record<string, never>, options?: { locale?: "es" | "en" }) => string
> = {
  music: m.event_kind_music,
  theater: m.event_kind_theater,
  exhibition: m.event_kind_exhibition,
  fair: m.event_kind_fair,
  workshop: m.event_kind_workshop,
  literature: m.event_kind_literature,
  film: m.event_kind_film,
  dance: m.event_kind_dance,
  talk: m.event_kind_talk,
  festival: m.event_kind_festival,
};

const CATEGORY_MESSAGES: Record<
  string,
  (inputs?: Record<string, never>, options?: { locale?: "es" | "en" }) => string
> = {
  music: m.event_category_music,
  arts: m.event_category_arts,
  food: m.event_category_food,
  social: m.event_category_social,
  sports: m.event_category_sports,
  festival: m.event_category_festival,
};

/** Localized label for a structured event kind. */
export function formatEventKind(
  kind: EventKind,
  locale: "es" | "en" = getLocale() as "es" | "en"
): string {
  return KIND_MESSAGES[kind]({}, { locale });
}

/**
 * Human-readable label for a category slug ("arts" → "Arte y cultura" / "Arts").
 * Shared by fallback category badges when `event_kind` is not set.
 */
export function formatCategoryLabel(
  category: string,
  locale: "es" | "en" = getLocale() as "es" | "en"
): string {
  const message = CATEGORY_MESSAGES[category.toLowerCase()];
  if (message) return message({}, { locale });
  return category
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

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
    ? event.venue_name?.trim() || undefined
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
    Paid: ({ price: amount }) => amount,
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
          ? event.venue_address?.trim() || undefined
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
