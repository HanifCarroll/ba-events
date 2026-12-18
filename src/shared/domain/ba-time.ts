import { BA_TIMEZONE } from "#shared/lib/constants.ts";

export { BA_TIMEZONE };

/** Buenos Aires has observed UTC-03:00 year-round since 2009. */
export const BA_UTC_OFFSET = "-03:00";

/** Magnitude of the Buenos Aires UTC offset in milliseconds (UTC - BA = +3h). */
export const BA_OFFSET_MS = 3 * 60 * 60 * 1000;

const BA_DATE_FORMAT = new Intl.DateTimeFormat("en-CA", {
  timeZone: BA_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const BA_CLOCK_FORMAT = new Intl.DateTimeFormat("en-GB", {
  timeZone: BA_TIMEZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Calendar date (`YYYY-MM-DD`) in `America/Argentina/Buenos_Aires`. */
export function baCalendarDay(instant: Date | string): string {
  const date = typeof instant === "string" ? new Date(instant) : instant;
  const parts = BA_DATE_FORMAT.formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value ?? "";
  const month = parts.find((p) => p.type === "month")?.value ?? "";
  const day = parts.find((p) => p.type === "day")?.value ?? "";
  return `${year}-${month}-${day}`;
}

/** 24-hour wall-clock time (`HH:MM`) in `America/Argentina/Buenos_Aires`. */
export function baClockTime(instant: Date | string): string {
  const date = typeof instant === "string" ? new Date(instant) : instant;
  const parts = BA_CLOCK_FORMAT.formatToParts(date);
  const hour = parts.find((p) => p.type === "hour")?.value ?? "";
  const minute = parts.find((p) => p.type === "minute")?.value ?? "";
  return `${hour}:${minute}`;
}

/** Local midnight ISO string (`YYYY-MM-DDT00:00:00-03:00`) for a BA calendar day. */
export function baDayStartLocalIso(day: string): string {
  return `${day}T00:00:00${BA_UTC_OFFSET}`;
}

/** End-of-day local ISO string (`YYYY-MM-DDT23:59:59.999-03:00`) for a BA calendar day. */
export function baDayEndLocalIso(day: string): string {
  return `${day}T23:59:59.999${BA_UTC_OFFSET}`;
}

/** UTC ISO string (`YYYY-MM-DDT03:00:00.000Z`) for the start of a BA calendar day. */
export function baDayStartIso(day: string): string {
  return new Date(baDayStartLocalIso(day)).toISOString();
}

/** UTC ISO string for the end of a BA calendar day (`23:59:59.999-03:00`). */
export function baDayEndIso(day: string): string {
  return new Date(baDayEndLocalIso(day)).toISOString();
}

/** Parse a Buenos Aires calendar day (`YYYY-MM-DD`) and 24-hour clock (`HH:MM`) to UTC ISO. */
export function baWallTimeToUtcIso(day: string, hhmm: string): string | null {
  const parsed = new Date(`${day}T${hhmm}:00${BA_UTC_OFFSET}`);
  if (Number.isNaN(parsed.getTime())) return null;
  const iso = parsed.toISOString();
  return baCalendarDay(iso) === day ? iso : null;
}
