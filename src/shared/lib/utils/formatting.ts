import { concierge_time_tba, event_doors } from "#paraglide/messages.js";
import { getLocale } from "#paraglide/runtime.js";
import { baCalendarDay, BA_TIMEZONE } from "#shared/domain/ba-time.ts";

/**
 * Format time only in the user's locale (Buenos Aires wall-clock).
 */
export function formatTime(date: Date | string, locale = getLocale()): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return d.toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: BA_TIMEZONE,
  });
}

export function formatDoorsTime(
  date: string,
  eventStartsAt: string,
  locale = getLocale()
): string {
  const doors = new Date(date);
  const time = doors.toLocaleTimeString(locale, {
    hour: locale === "en" ? "numeric" : "2-digit",
    minute: "2-digit",
    hourCycle: locale === "en" ? "h12" : "h23",
    timeZone: BA_TIMEZONE,
  });
  const label = event_doors({ time }, { locale });
  if (baCalendarDay(doors) === baCalendarDay(eventStartsAt)) return label;
  return `${label} · ${doors.toLocaleDateString(locale, { weekday: "short", month: "short", day: "numeric", timeZone: BA_TIMEZONE })}`;
}

export function formatEventCardTime(
  event: {
    starts_at: string;
    time_tba: boolean;
    doors_at?: string | null | undefined;
  },
  locale = getLocale()
): string {
  const doors = event.doors_at
    ? formatDoorsTime(event.doors_at, event.starts_at, locale)
    : null;
  if (event.time_tba) return doors ?? concierge_time_tba({}, { locale });
  const start = formatTime(event.starts_at, locale);
  return doors ? `${start} · ${doors}` : start;
}

/**
 * Format event time range in the user's locale (Buenos Aires wall-clock).
 */
export function formatEventTime(
  startsAt: string,
  endsAt: string | null
): string {
  const locale = getLocale();
  const start = new Date(startsAt);
  const options: Intl.DateTimeFormatOptions = {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: locale === "en" ? "numeric" : "2-digit",
    minute: "2-digit",
    timeZone: BA_TIMEZONE,
  };

  let result = start.toLocaleDateString(locale, options);

  if (endsAt) {
    const end = new Date(endsAt);
    const sameDay = baCalendarDay(start) === baCalendarDay(end);
    const endTime = sameDay
      ? end.toLocaleTimeString(locale, {
          hour: locale === "en" ? "numeric" : "2-digit",
          minute: "2-digit",
          timeZone: BA_TIMEZONE,
        })
      : end.toLocaleDateString(locale, options);
    result += ` - ${endTime}`;
  }

  return result;
}
