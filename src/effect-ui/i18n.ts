import type { ExternalActionKind } from "#features/events/lib/source-presentation.ts";
import {
  Admission,
  resolveAdmission,
  type AdmissionInput,
} from "#shared/domain/admission.ts";
import { BA_TIMEZONE } from "#shared/lib/constants.ts";
import type { EventKind } from "#shared/lib/event-kind.ts";

import enRaw from "../../messages/en.json" with { type: "json" };
import esRaw from "../../messages/es.json" with { type: "json" };

export type AppLocale = "es" | "en";

type RawMessages = typeof enRaw;
export type MessageKey = Exclude<keyof RawMessages, "$schema">;

const dictionaries: Record<AppLocale, Readonly<Record<string, string>>> = {
  en: enRaw,
  es: esRaw,
};

/**
 * Concurrency-safe bilingual message lookup with `{param}` substitution.
 */
export function t(
  locale: AppLocale,
  key: MessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  const template = dictionaries[locale][key] ?? dictionaries.es[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : match
  );
}

export function getDictionaryKeys(): {
  readonly es: ReadonlyArray<string>;
  readonly en: ReadonlyArray<string>;
} {
  return {
    es: Object.keys(esRaw)
      .filter((key) => key !== "$schema")
      .sort(),
    en: Object.keys(enRaw)
      .filter((key) => key !== "$schema")
      .sort(),
  };
}

export function formatShortDateForLocale(
  date: Date | string,
  locale: AppLocale
): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return d.toLocaleDateString(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: BA_TIMEZONE,
  });
}

export function formatTimeForLocale(
  date: Date | string,
  locale: AppLocale
): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return d.toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: BA_TIMEZONE,
  });
}

function baCalendarDay(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return d.toLocaleDateString("en-CA", { timeZone: BA_TIMEZONE });
}

function isMultiDaySpan(
  startsAt: string,
  endsAt: string | null
): endsAt is string {
  if (!endsAt) return false;
  if (Number.isNaN(Date.parse(startsAt)) || Number.isNaN(Date.parse(endsAt))) {
    return false;
  }
  return baCalendarDay(endsAt) > baCalendarDay(startsAt);
}

export function formatEventDateSpanForLocale(
  startsAt: string,
  endsAt: string | null,
  locale: AppLocale
): string {
  const startDate = formatShortDateForLocale(startsAt, locale);
  if (!isMultiDaySpan(startsAt, endsAt)) return startDate;
  return `${startDate} – ${formatShortDateForLocale(endsAt, locale)}`;
}

export function formatDoorsTimeForLocale(
  date: string,
  eventStartsAt: string,
  locale: AppLocale
): string {
  const doors = new Date(date);
  const time = doors.toLocaleTimeString(locale, {
    hour: locale === "en" ? "numeric" : "2-digit",
    minute: "2-digit",
    hourCycle: locale === "en" ? "h12" : "h23",
    timeZone: BA_TIMEZONE,
  });
  const label = t(locale, "event_doors", { time });
  if (baCalendarDay(doors) === baCalendarDay(eventStartsAt)) return label;
  return `${label} · ${formatShortDateForLocale(doors, locale)}`;
}

export function formatEventTimeRangeForLocale(
  startsAt: string,
  endsAt: string | null,
  isAllDay: boolean,
  timeTba: boolean,
  locale: AppLocale,
  doorsAt?: string | null
): string {
  const dateSpan = formatEventDateSpanForLocale(startsAt, endsAt, locale);
  const doors = doorsAt
    ? formatDoorsTimeForLocale(doorsAt, startsAt, locale)
    : null;
  const withDoors = (value: string) => (doors ? `${value} · ${doors}` : value);

  if (timeTba) {
    return `${dateSpan} · ${doors ?? t(locale, "concierge_time_tba")}`;
  }

  const multiDay = isMultiDaySpan(startsAt, endsAt);
  if (isAllDay) {
    if (multiDay) return withDoors(dateSpan);
    return withDoors(
      `${dateSpan} · ${locale === "es" ? "Todo el día" : "All day"}`
    );
  }

  const startDate = formatShortDateForLocale(startsAt, locale);
  const startTime = formatTimeForLocale(startsAt, locale);
  if (multiDay && endsAt) {
    const endDate = formatShortDateForLocale(endsAt, locale);
    const endTime = formatTimeForLocale(endsAt, locale);
    return withDoors(`${startDate} · ${startTime} – ${endDate} · ${endTime}`);
  }
  if (endsAt && !Number.isNaN(Date.parse(endsAt))) {
    const endTime = formatTimeForLocale(endsAt, locale);
    const timePart =
      endTime !== startTime ? `${startTime} - ${endTime}` : startTime;
    return withDoors(`${startDate} · ${timePart}`);
  }
  return withDoors(`${startDate} · ${startTime}`);
}

export function formatPaidPriceForLocale(
  price: number,
  advance: boolean,
  locale: AppLocale
): string {
  if (!advance || price <= 0) return `$${price.toLocaleString("es-AR")} ARS`;
  const amount = `$${price.toLocaleString(locale === "en" ? "en-US" : "es-AR")}`;
  return t(locale, "event_price_advance", { amount });
}

export function formatAdmissionForLocale(
  input: AdmissionInput,
  locale: AppLocale
): string {
  return Admission.$match(resolveAdmission(input), {
    Free: () => t(locale, "event_free"),
    PayWhatYouCan: () => t(locale, "home_price_pay_what_you_can"),
    Paid: ({ amount, advance }) =>
      formatPaidPriceForLocale(amount, advance, locale),
    Unknown: () => t(locale, "event_price_tba"),
  });
}

export function formatPriceForLocale(
  price: number | null,
  isFree: boolean,
  advance: boolean,
  locale: AppLocale
): string {
  return formatAdmissionForLocale(
    { price, is_free: isFree, priceAdvance: advance, payWhatYouCan: false },
    locale
  );
}

const KIND_KEYS: Record<EventKind, MessageKey> = {
  music: "event_kind_music",
  theater: "event_kind_theater",
  exhibition: "event_kind_exhibition",
  fair: "event_kind_fair",
  workshop: "event_kind_workshop",
  literature: "event_kind_literature",
  film: "event_kind_film",
  dance: "event_kind_dance",
  talk: "event_kind_talk",
  festival: "event_kind_festival",
};

const CATEGORY_KEYS: Record<string, MessageKey> = {
  music: "event_category_music",
  arts: "event_category_arts",
  food: "event_category_food",
  social: "event_category_social",
  sports: "event_category_sports",
  festival: "event_category_festival",
};

export function formatEventKindForLocale(
  kind: EventKind,
  locale: AppLocale
): string {
  return t(locale, KIND_KEYS[kind]);
}

export function formatCategoryLabelForLocale(
  category: string,
  locale: AppLocale
): string {
  const key = CATEGORY_KEYS[category.toLowerCase()];
  if (key) return t(locale, key);
  return category
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function getExternalActionLabelForLocale(
  kind: ExternalActionKind,
  sourceLabel: string | null,
  locale: AppLocale
): string {
  switch (kind) {
    case "tickets":
      return sourceLabel
        ? t(locale, "event_get_tickets_on", { source: sourceLabel })
        : t(locale, "event_get_tickets");
    case "rsvp":
      return sourceLabel
        ? t(locale, "event_rsvp_on", { source: sourceLabel })
        : t(locale, "event_rsvp");
    case "register":
      return sourceLabel
        ? t(locale, "event_register_on", { source: sourceLabel })
        : t(locale, "event_register");
    case "source":
      return sourceLabel
        ? t(locale, "event_view_on", { source: sourceLabel })
        : t(locale, "event_open_event");
  }
}

export function formatDateTimeForLocale(
  date: Date | string,
  locale: AppLocale
): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return d.toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: BA_TIMEZONE,
  });
}
