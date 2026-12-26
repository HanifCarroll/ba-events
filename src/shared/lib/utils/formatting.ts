import { readBrowserLocale, type AppLocale } from "#shared/copy/index.ts";
import { BA_TIMEZONE } from "#shared/domain/ba-time.ts";

/**
 * Format time only in the user's locale (Buenos Aires wall-clock).
 */
export function formatTime(
  date: Date | string,
  locale: AppLocale = readBrowserLocale()
): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return d.toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: BA_TIMEZONE,
  });
}
