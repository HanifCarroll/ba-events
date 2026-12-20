/** Which catalog events a post shows (brief "Selection"). Pure: the D1 read lives in runtime.ts. */
import { isFreeAdmission } from "#shared/domain/admission.ts";
import { isExternalArtworkOriginAllowed } from "#shared/lib/artwork-origins.ts";
import { decodeArtworkRef, type ArtworkRef } from "#shared/lib/artwork-ref.ts";
import { isArtworkEventId } from "#shared/lib/artwork-url.ts";
import type { EventKind } from "#shared/lib/event-kind.ts";
import { normalizeInstagramHandle } from "#shared/lib/utils/instagram.ts";

import {
  baLocal,
  descriptionLine,
  displayTitle,
  priceLabel,
  timeLabel,
} from "./format.ts";
import {
  FORMATS,
  type FormatKey,
  type FormatSpec,
  type RunWindow,
} from "./formats.ts";

/** One row of the read-only catalog query: an intake-backed event with its venue. */
export interface CatalogEvent {
  id: string;
  name: string;
  startsAt: string;
  endsAt: string | null;
  price: number | null;
  isFree: boolean;
  payWhatYouWant: boolean;
  priceAdvance?: boolean;
  status: string;
  timeTba: boolean;
  isAllDay: boolean;
  categories: string[];
  eventKind?: EventKind | null;
  summary: string | null;
  /** The catalog's raw `image_url` value. */
  imageUrl: string | null;
  venue: string | null;
  barrio: string | null;
  venueHandle: string | null;
  sourceAccount: string | null;
  /** True when an intake candidate (not a link to a scraped event) left the time unknown. */
  intakeTimeUnknown: boolean;
}

/** What a card or caption line needs, already formatted. */
export interface PostEvent {
  id: string;
  date: string;
  startsAt: string;
  title: string;
  time: string;
  kind?: EventKind | null;
  description: string | null;
  venue: string;
  barrio: string;
  price: string | null;
  handle: string | null;
  artworkRef: ArtworkRef | null;
  /** True when the handle is the posting account, not the venue's own ("Vía @handle"). */
  via: boolean;
}

/**
 * Placeholder starts the catalog uses for "time unknown": 23:59 (the intake's end-of-day stand-in, seconds and all) and
 * 00:00 when an intake candidate left the time empty. Time-TBA rows are 00:00 too, and `timeTba` already covers them.
 */
export function placeholderTime(event: CatalogEvent): boolean {
  const { hour, minute } = baLocal(event.startsAt);
  return (
    (hour === 23 && minute === 59) ||
    (hour === 0 && minute === 0 && event.intakeTimeUnknown)
  );
}

const normalize = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");

/**
 * Whether a posting account is the venue's own, judged by name: "salalucida" is Sala Lúcida, "ccmacedonia" is Centro
 * Cultural Macedonia, "bibliotecacafemusica" is La Biblioteca Café. "vamos_gratis" at Facultad de Derecho is not.
 */
export function accountIsVenue(handle: string, venue: string): boolean {
  const account = normalize(handle).replace(/^cc/, "centrocultural");
  const names = [
    normalize(venue),
    normalize(venue).replace(/^(la|el|los|las)(?=.{4})/, ""),
  ];
  return names.some(
    (name) =>
      name.length >= 4 &&
      (account.includes(name) ||
        (account.length >= 4 && name.includes(account)))
  );
}

/** Drop a trailing "@ {venue}" from a title when it names the event's own venue. */
export function stripVenueSuffix(title: string, venue: string): string {
  const match = /^(.*?\S)\s*@\s*([^@]+)$/u.exec(title);
  return match && normalize(match[2]!) === normalize(venue)
    ? match[1]!.trim()
    : title;
}

export function qualifies(
  event: CatalogEvent,
  format: FormatKey,
  window: RunWindow
): boolean {
  const spec = FORMATS[format];
  if (
    event.status !== "scheduled" ||
    event.timeTba ||
    event.isAllDay ||
    !event.venue ||
    !event.barrio
  )
    return false;
  if (placeholderTime(event)) return false;
  // Over by the time the post goes out (no end time: by its start). A Reel may publish until its deadline, so its
  // events must still be running or upcoming then, or the pre-publish check would hold it.
  const over = Date.parse(event.endsAt ?? event.startsAt);
  if (
    format === "reel"
      ? over <= window.deadline.getTime()
      : over < window.publishAt.getTime()
  )
    return false;
  if (
    spec.freeOnly &&
    !isFreeAdmission({
      is_free: event.isFree,
      price: event.price,
      payWhatYouCan: event.payWhatYouWant,
    })
  )
    return false;
  const local = baLocal(event.startsAt);
  if (local.date < window.from || local.date > window.to) return false;
  return spec.fromHour === null || local.hour >= spec.fromHour;
}

export function toPostEvent(event: CatalogEvent): PostEvent {
  const venue = event.venue!.replace(/[\s—–-]+$/u, "");
  const venueHandle = normalizeInstagramHandle(event.venueHandle);
  const handle = venueHandle || event.sourceAccount || null;
  return {
    id: event.id,
    date: baLocal(event.startsAt).date,
    startsAt: event.startsAt,
    title: displayTitle(stripVenueSuffix(event.name, venue)),
    time: timeLabel(event.startsAt, event.endsAt),
    ...(event.eventKind ? { kind: event.eventKind } : {}),
    description: descriptionLine(event.summary),
    venue,
    barrio: event.barrio!,
    price: priceLabel(event),
    handle,
    artworkRef: publisherArtworkRef(event),
    via:
      handle !== null &&
      handle !== venueHandle &&
      !accountIsVenue(handle, venue),
  };
}

const venueKey = (event: CatalogEvent) => normalize(event.venue!);

const OUTING_KINDS = new Set<EventKind>([
  "music",
  "theater",
  "festival",
  "dance",
  "film",
  "exhibition",
  "fair",
  "literature",
]);

const EDUCATIONAL_KINDS = new Set<EventKind>([
  "workshop",
  "talk",
  "guided_visit",
]);

const FAMILY_KIDS_PATTERN =
  /\b(para las familias|actividad(?:es)? familiar(?:es)?|taller(?:es)? familiar(?:es)?|para chicos|infantil(?:es)?|ninos|ninas|nineces|chicos y chicas)\b/;

function normalizedProse(text: string | null | undefined): string {
  if (!text) return "";
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function isFamilyKidsActivity(event: CatalogEvent): boolean {
  return FAMILY_KIDS_PATTERN.test(
    `${normalizedProse(event.name)} ${normalizedProse(event.summary)}`
  );
}

function isDaytimeEducational(event: CatalogEvent): boolean {
  if (baLocal(event.startsAt).hour >= 18) return false;
  if (event.eventKind) return EDUCATIONAL_KINDS.has(event.eventKind);
  return event.categories.some((category) => {
    const key = normalize(category);
    return (
      key === "workshop" ||
      key === "talk" ||
      key === "guidedvisit" ||
      key === "taller" ||
      key === "charla" ||
      key === "visitaguiada"
    );
  });
}

const LEGACY_OUTING_CATEGORIES = new Set([
  "music",
  "musica",
  "theater",
  "theatre",
  "teatro",
  "festival",
  "dance",
  "danza",
  "film",
  "cinema",
  "cine",
  "exhibition",
  "muestra",
  "arte",
  "fair",
  "feria",
  "literature",
  "literatura",
]);

function isOutingKind(event: CatalogEvent): boolean {
  if (event.eventKind) return OUTING_KINDS.has(event.eventKind);
  return event.categories.some((category) =>
    LEGACY_OUTING_CATEGORIES.has(normalize(category))
  );
}

function appealAdjustment(event: CatalogEvent, format: FormatKey): number {
  if (format !== "finde" && format !== "reel") return 0;
  return (
    (isOutingKind(event) ? 4 : 0) -
    (isDaytimeEducational(event) ? 6 : 0) -
    (isFamilyKidsActivity(event) ? 8 : 0)
  );
}

function leadScore(event: CatalogEvent, format: FormatKey): number {
  return (
    (publisherArtworkRef(event) !== null ? 16 : 0) +
    appealAdjustment(event, format) +
    (descriptionLine(event.summary) ? 2 : 0) +
    (baLocal(event.startsAt).hour >= 18 ? 1 : 0)
  );
}

export interface CatalogCounts {
  /** Total Agenda-visible (image-bearing) qualifying events in the window. */
  readonly total: number;
  /** Agenda-visible qualifying events in the window that are not among the featured picks. */
  readonly extra: number;
  /** True when every featured pick is also in the Agenda-visible set. */
  readonly allShownVisible: boolean;
}

/** Total Agenda-visible qualifying events in the catalog window. */
export function countQualifyingEvents(
  events: CatalogEvent[],
  format: FormatKey,
  window: RunWindow,
  exclude: readonly string[] = []
): number {
  return events.filter(
    (event) =>
      !exclude.includes(event.id) &&
      Boolean(event.imageUrl?.trim()) &&
      qualifies(event, format, window)
  ).length;
}

/** Exact Agenda-visible counts relative to the featured picks, avoiding mixed-basis subtraction. */
export function catalogCounts(
  events: CatalogEvent[],
  format: FormatKey,
  window: RunWindow,
  shown: readonly Pick<PostEvent, "id">[],
  exclude: readonly string[] = []
): CatalogCounts {
  const visibleIds = new Set(
    events
      .filter(
        (event) =>
          !exclude.includes(event.id) &&
          Boolean(event.imageUrl?.trim()) &&
          qualifies(event, format, window)
      )
      .map((event) => event.id)
  );
  const shownIds = new Set(shown.map((event) => event.id));
  let extra = 0;
  for (const id of visibleIds) {
    if (!shownIds.has(id)) extra += 1;
  }
  const allShownVisible = shown.every((event) => visibleIds.has(event.id));
  return { total: visibleIds.size, extra, allShownVisible };
}

/**
 * One event per venue, including a free event when the format wants one. Multi-day picks cover as many local dates
 * as possible under those constraints. Among candidates that preserve coverage, prefer artwork, outing appeal for
 * weekend formats, variety, and a description line. Break ties by start time and ID; multi-day formats promote the
 * strongest highlight to Slide 1 and keep the rest in start order.
 */
export function selectEvents(
  events: CatalogEvent[],
  format: FormatKey,
  window: RunWindow,
  exclude: readonly string[] = []
): PostEvent[] {
  const spec = FORMATS[format];
  const qualifying = events
    .filter(
      (event) => !exclude.includes(event.id) && qualifies(event, format, window)
    )
    .sort(
      (a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id)
    );
  return pick(qualifying, spec).map(toPostEvent);
}

function publisherArtworkRef(event: CatalogEvent): ArtworkRef | null {
  const reference = decodeArtworkRef(event.imageUrl?.trim(), event.id);
  if (!reference) return null;
  const allowed =
    reference.kind === "stored"
      ? isArtworkEventId(event.id)
      : isExternalArtworkOriginAllowed(reference.url);
  return allowed ? reference : null;
}

function pick(pool: CatalogEvent[], spec: FormatSpec): CatalogEvent[] {
  const candidates = pool.map((event) => ({
    event,
    date: baLocal(event.startsAt).date,
    venue: venueKey(event),
    artwork: publisherArtworkRef(event) !== null,
  }));
  const venuesByDate = new Map<string, Set<string>>();
  if (spec.days > 1)
    for (const { date, venue } of candidates) {
      if (!venuesByDate.has(date)) venuesByDate.set(date, new Set());
      venuesByDate.get(date)!.add(venue);
    }
  const picked: CatalogEvent[] = [];
  const dates = new Set<string>();
  const venues = new Set<string>();
  const barrios = new Set<string>();
  const categories = new Set<string>();
  type Candidate = (typeof candidates)[number];
  const varietyKeys = (event: CatalogEvent) =>
    event.eventKind ? [event.eventKind] : event.categories;
  const take = ({ event, date, venue }: Candidate) => {
    picked.push(event);
    dates.add(date);
    venues.add(venue);
    barrios.add(event.barrio!);
    for (const key of varietyKeys(event)) categories.add(key);
  };
  // Match uncovered dates to distinct, unused venues. Reassign a venue's date if that frees another date to use it.
  const remainingCoverage = (after?: Candidate) => {
    const open = spec.max - picked.length - (after ? 1 : 0);
    const matched = new Map<string, string>();
    const match = (date: string, seen: Set<string>): boolean => {
      for (const venue of venuesByDate.get(date)!) {
        if (venues.has(venue) || venue === after?.venue || seen.has(venue))
          continue;
        seen.add(venue);
        const prior = matched.get(venue);
        if (prior && !match(prior, seen)) continue;
        matched.set(venue, date);
        return true;
      }
      return false;
    };
    for (const date of venuesByDate.keys()) {
      if (matched.size >= open) break;
      if (!dates.has(date) && date !== after?.date) match(date, new Set());
    }
    return matched.size;
  };
  // Artwork outweighs variety and description together (at most 9); weekend formats also prefer outings over daytime workshops or kids crafts.
  const score = ({ event, artwork }: Candidate) =>
    (artwork ? 16 : 0) +
    appealAdjustment(event, spec.key) +
    (barrios.has(event.barrio!) ? 0 : 4) +
    (varietyKeys(event).some((key) => !categories.has(key)) ? 2 : 0) +
    (descriptionLine(event.summary) ? 3 : 0);
  const ranked = (available: Candidate[]) =>
    available.sort((a, b) => score(b) - score(a));
  if (spec.wantsFree) {
    let best: Candidate | undefined;
    let bestCoverage = -1;
    const target = Math.min(spec.max, venuesByDate.size);
    for (const candidate of ranked(
      candidates.filter(({ event }) =>
        isFreeAdmission({
          is_free: event.isFree,
          price: event.price,
          payWhatYouCan: event.payWhatYouWant,
        })
      )
    )) {
      const coverage = spec.days > 1 ? 1 + remainingCoverage(candidate) : 0;
      if (coverage > bestCoverage) {
        best = candidate;
        bestCoverage = coverage;
      }
      if (coverage >= target) break;
    }
    if (best) take(best);
  }
  while (picked.length < spec.max) {
    const missing = remainingCoverage();
    // A pick on a covered date is fine if the remaining slots and venues can still cover the missing dates.
    const best = ranked(
      candidates.filter(({ venue }) => !venues.has(venue))
    ).find(
      (candidate) =>
        !missing ||
        remainingCoverage(candidate) + Number(!dates.has(candidate.date)) >=
          missing
    );
    if (!best) break;
    take(best);
  }
  const chronological = picked.sort(
    (a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id)
  );
  if (spec.key === "hoy" || chronological.length < 2) return chronological;
  let bestIndex = 0;
  let bestLead = leadScore(chronological[0]!, spec.key);
  for (let index = 1; index < chronological.length; index++) {
    const scoreHere = leadScore(chronological[index]!, spec.key);
    if (scoreHere > bestLead) {
      bestLead = scoreHere;
      bestIndex = index;
    }
  }
  if (bestIndex === 0) return chronological;
  return [
    chronological[bestIndex]!,
    ...chronological.slice(0, bestIndex),
    ...chronological.slice(bestIndex + 1),
  ];
}
