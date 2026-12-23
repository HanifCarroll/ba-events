import {
  HOME_DOORS_ONLY_DURATION_MS,
  HOME_EVENT_DEFAULT_DURATION_MS,
  HOME_FALLBACK_LIMIT,
  homeDay,
  homeWindow,
  occurrenceEnd,
  type HomeAgendaEvent,
  type HomeEventCard,
  type HomeWindow,
} from "#shared/contracts/agenda.ts";
import { isFreeAdmission as isFreeAdmissionDomain } from "#shared/domain/admission.ts";
import { normalizeText } from "#shared/lib/utils/normalize-text.ts";

export {
  HOME_DOORS_ONLY_DURATION_MS,
  HOME_EVENT_DEFAULT_DURATION_MS,
  HOME_FALLBACK_LIMIT,
  homeDay,
  homeWindow,
  occurrenceEnd,
  type HomeAgendaEvent,
  type HomeEventCard,
  type HomeWindow,
};

export const HOME_FILTERS = [
  "hoy",
  "finde",
  "gratis",
  "musica",
  "teatro",
] as const;
export type HomeFilter = (typeof HOME_FILTERS)[number];
export const HOME_PAGE_SIZE = 24;
export const HOME_FEED_FRESH_SECONDS = 60;
export const HOME_FEED_STALE_SECONDS = 300;
export const HOME_FEED_HEADERS = {
  // Explicit no-cache prevents the zone's minimum browser TTL from extending freshness.
  "Cache-Control": "no-cache",
  "CDN-Cache-Control": "public, max-age=60, stale-while-revalidate=300",
  "Cloudflare-CDN-Cache-Control":
    "public, max-age=60, stale-while-revalidate=300",
};

export function parseHomeFilter(value: string | null): HomeFilter | null {
  return HOME_FILTERS.find((filter) => filter === value) ?? null;
}

/** A current listing that began on an earlier date belongs under Today, without changing its stored start. */
export function agendaDisplayDay(
  event: Pick<HomeAgendaEvent, "starts_at">,
  today: string | undefined
): string {
  const startDay = homeDay(event.starts_at);
  return today && startDay < today ? today : startDay;
}

export type HomeAgenda = {
  window: HomeWindow;
  events: HomeAgendaEvent[];
  asOf: number;
};
export type HomeAgendaCardEvent = HomeAgendaEvent & { slotStarts?: string[] };
export type HomeView = {
  events: HomeAgendaCardEvent[];
  empty: HomeFilter | "feed" | null;
};
export type HomeViewPage = HomeView & { total: number };
export type HomeAgendaPage = {
  view: HomeViewPage;
  flyers: HomeAgendaCardEvent[];
  refreshInMs: number;
  day: string;
};

export function pageHomeView(
  view: HomeView,
  requested: string | null
): HomeViewPage {
  const n = requested && /^\d+$/.test(requested) ? Number(requested) : 0;
  const pages = Number.isSafeInteger(n) ? Math.floor(n / HOME_PAGE_SIZE) : 0;
  const total = view.events.length;
  const count = Math.min(total, Math.max(1, pages) * HOME_PAGE_SIZE);
  return { ...view, events: view.events.slice(0, count), total };
}

export function overlaps(
  event: HomeAgendaEvent,
  start: number,
  end: string
): boolean {
  return event.starts_at < end && occurrenceEnd(event) > start;
}

function currentWindow(agenda: HomeAgenda, now: number): HomeWindow {
  return now < Date.parse(agenda.window.tomorrow)
    ? agenda.window
    : homeWindow(new Date(now));
}

export function nextHomeViewChange(agenda: HomeAgenda, now: number): number {
  let next = Date.parse(currentWindow(agenda, now).tomorrow);
  for (const event of agenda.events) {
    const start = Date.parse(event.starts_at);
    const end = occurrenceEnd(event);
    if (start > now && start < next) next = start;
    if (end > now && end < next) next = end;
  }
  return next;
}

export function groupOccurrences(
  events: HomeAgendaEvent[],
  now: number
): HomeAgendaCardEvent[] {
  const groups = new Map<string, HomeAgendaEvent[]>();
  for (const event of events) {
    const title = normalizeText(event.name);
    const key =
      event.venue_id && title && !event.time_tba && !event.is_all_day
        ? JSON.stringify([event.venue_id, title, homeDay(event.starts_at)])
        : event.id;
    const existing = groups.get(key);
    if (existing) existing.push(event);
    else groups.set(key, [event]);
  }
  return [...groups.values()]
    .map((group): HomeAgendaCardEvent => {
      if (group.length === 1) return group[0];
      const event =
        group.find((slot) => Date.parse(slot.starts_at) > now) ?? group[0];
      const slotStarts = [...new Set(group.map((slot) => slot.starts_at))];
      return { ...event, slotStarts };
    })
    .sort(
      (a, b) =>
        homeDay(a.starts_at).localeCompare(homeDay(b.starts_at)) ||
        Date.parse((a.time_tba && a.doors_at) || a.starts_at) -
          Date.parse((b.time_tba && b.doors_at) || b.starts_at)
    );
}

export const isFreeAdmission = (event: HomeAgendaEvent) =>
  isFreeAdmissionDomain(event);

export function selectHomeEvents<T extends HomeAgendaEvent>(
  agenda: { window: HomeWindow; events: T[]; asOf: number },
  filter: HomeFilter | null,
  now = agenda.asOf
): T[] {
  const window = currentWindow(agenda, now);
  const week = agenda.events.filter(
    (event) => event.starts_at < window.end && occurrenceEnd(event) > now
  );
  if (filter === "hoy")
    return week.filter((event) =>
      overlaps(event, Date.parse(window.start), window.tomorrow)
    );
  if (filter === "finde")
    return week.filter((event) =>
      overlaps(event, Date.parse(window.weekendStart), window.weekendEnd)
    );
  if (filter === "gratis") return week.filter(isFreeAdmission);
  if (filter === "musica")
    return week.filter((event) => event.music || event.event_kind === "music");
  if (filter === "teatro")
    return week.filter((event) => event.event_kind === "theater");
  return week;
}

export function selectHomeView(
  agenda: HomeAgenda,
  filter: HomeFilter | null,
  now = agenda.asOf
): HomeView {
  const matches = selectHomeEvents(agenda, filter, now);
  if (matches.length)
    return { events: groupOccurrences(matches, now), empty: null };
  if (!filter || !agenda.events.length) return { events: [], empty: "feed" };
  if (filter === "hoy" || filter === "finde") {
    const window = currentWindow(agenda, now);
    const end = filter === "hoy" ? window.tomorrow : window.weekendEnd;
    const later = agenda.events.filter(
      (event) => event.starts_at >= end && occurrenceEnd(event) > now
    );
    return {
      events: groupOccurrences(later, now).slice(0, HOME_FALLBACK_LIMIT),
      empty: filter,
    };
  }
  return { events: [], empty: filter };
}

function flyerRank(day: string, id: string): number {
  let hash = 2166136261;
  for (const char of `${day}:${id}`)
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619);
  return hash >>> 0;
}

export function selectHomeCollage(
  agenda: HomeAgenda,
  now = agenda.asOf
): HomeAgendaCardEvent[] {
  const { day, weekendStart, weekendEnd } = currentWindow(agenda, now);
  const weekendStartMs = Date.parse(weekendStart);
  const candidates = selectHomeView(agenda, null, now)
    .events.slice(5)
    .filter((event) => event.image_url.trim())
    .map((event) => {
      const { id, image_width: width, image_height: height } = event;
      return {
        event,
        weekend: overlaps(event, weekendStartMs, weekendEnd),
        portrait:
          width != null &&
          height != null &&
          width > 0 &&
          height > 0 &&
          width / height <= 0.9,
        rank: flyerRank(day, id),
      };
    })
    .sort((a, b) => Number(b.portrait) - Number(a.portrait) || a.rank - b.rank);

  const selected: HomeAgendaCardEvent[] = [];
  const venues = new Set<string>();
  function fill(weekendOnly: boolean) {
    for (const { event, weekend } of candidates) {
      if (selected.length === 4) break;
      if (
        weekend !== weekendOnly ||
        (event.venue_id && venues.has(event.venue_id))
      )
        continue;
      selected.push(event);
      if (event.venue_id) venues.add(event.venue_id);
    }
  }
  fill(true);
  if (selected.length < 3) fill(false);
  return selected.length >= 3 ? selected : [];
}

export function toCompactHomeCard(event: HomeAgendaEvent): HomeEventCard {
  const {
    id,
    name,
    starts_at,
    time_tba,
    image_url,
    image_width,
    image_height,
    venue_name,
    venue_neighborhood,
    price,
    is_free,
  } = event;
  return {
    id,
    name,
    starts_at,
    time_tba,
    image_url,
    image_width: image_width ?? null,
    image_height: image_height ?? null,
    venue_name,
    venue_neighborhood,
    price,
    is_free,
  };
}

export function formatHomeVenueCount(
  count: number,
  locale: "es" | "en"
): string {
  const effective = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  if (!effective)
    return locale === "en" ? "over 150 venues" : "más de 150 salas";
  const rounded = Math.floor(effective / 10) * 10;
  if (rounded >= 10 && rounded < effective) {
    return locale === "en"
      ? `over ${rounded} venues`
      : `más de ${rounded} salas`;
  }
  return locale === "en"
    ? `${effective} ${effective === 1 ? "venue" : "venues"}`
    : `${effective} ${effective === 1 ? "sala" : "salas"}`;
}
