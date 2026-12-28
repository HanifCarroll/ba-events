import { baCalendarDay, baDayStartIso } from "#shared/domain/ba-time.ts";
import { UNKNOWN_END_DURATION_MS } from "#shared/domain/event-status.ts";
import type { EventKind } from "#shared/lib/event-kind.ts";
import type { ChatEventPayload } from "#shared/lib/types.ts";

/** Public shape of the compact compatibility feed. */
export type HomeEventCard = Pick<
  ChatEventPayload,
  | "id"
  | "name"
  | "starts_at"
  | "time_tba"
  | "image_url"
  | "image_width"
  | "image_height"
  | "venue_name"
  | "venue_neighborhood"
  | "price"
  | "is_free"
>;

export type HomeAgendaEvent = HomeEventCard & {
  image_url: string;
  ends_at: string | null;
  doors_at?: string | null | undefined;
  venue_id: string | null;
  is_all_day: boolean;
  location_hidden: boolean;
  location_tba: boolean;
  event_kind?: EventKind | null;
  music: boolean;
  payWhatYouCan: boolean;
  priceAdvance?: boolean;
  sourceUrl: string | null;
};

export const HOME_FALLBACK_LIMIT = 4;
export const RELATED_EVENT_LIMIT = 4;
export const HOME_EVENT_DEFAULT_DURATION_MS = UNKNOWN_END_DURATION_MS;
// The catalog's date-only night ends at 04:00 Buenos Aires time (28 hours from local midnight).
export const HOME_DOORS_ONLY_DURATION_MS = 28 * 60 * 60 * 1000;

export const homeDay = (time: Date | string) => baCalendarDay(time);

export function homeWindow(now: Date) {
  const day = homeDay(now);
  const date = new Date(`${day}T00:00:00Z`);
  const friday = date.getUTCDay() === 0 ? -2 : 5 - date.getUTCDay();
  const midnight = (offset: number) => {
    const shifted = new Date(date);
    shifted.setUTCDate(date.getUTCDate() + offset);
    return baDayStartIso(shifted.toISOString().slice(0, 10));
  };
  return {
    day,
    start: midnight(0),
    tomorrow: midnight(1),
    end: midnight(7),
    weekendStart: midnight(friday),
    weekendEnd: midnight(friday + 3),
  };
}

export type HomeWindow = ReturnType<typeof homeWindow>;

type OccurrenceTimes = Pick<
  HomeAgendaEvent,
  "starts_at" | "ends_at" | "doors_at" | "is_all_day" | "time_tba"
>;

export function occurrenceEnd(event: OccurrenceTimes): number {
  const explicitEnd = event.ends_at ? Date.parse(event.ends_at) : NaN;
  const start = Date.parse(event.starts_at);
  if (event.is_all_day || event.time_tba) {
    const midnight = Date.parse(homeWindow(new Date(start)).tomorrow);
    const cutoff =
      event.time_tba && event.doors_at
        ? start + HOME_DOORS_ONLY_DURATION_MS
        : midnight;
    return Math.max(cutoff, explicitEnd || midnight);
  }
  return Number.isFinite(explicitEnd)
    ? explicitEnd
    : start + HOME_EVENT_DEFAULT_DURATION_MS;
}
