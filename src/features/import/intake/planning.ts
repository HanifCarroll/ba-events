import {
  baCalendarDay,
  baClockTime,
  baWallTimeToUtcIso,
} from "#shared/domain/ba-time.ts";
import { publisherSet } from "#shared/lib/db/publisher-field-authority.ts";
import {
  citesCreditName,
  isExcludedCreditName,
} from "#shared/lib/event-credit-evidence.ts";
import {
  isEntradasBaDomain,
  TICKET_SELLERS,
} from "#shared/lib/ticket-sellers.ts";
import type { EventInsert } from "#shared/lib/types.ts";

import {
  citesClock,
  citesDateAndClock,
  normalizeEvidenceText,
} from "./clock-evidence.ts";
import type { Candidate } from "./schema.ts";
import { isOfficialPage, validPublicUrl } from "./schema.ts";

export type Observation = {
  id: string;
  post_id: string;
  source_username: string;
  caption: string;
  observed_at: string;
  post_url: string;
  authority: "organizer" | "venue" | "curator";
  media_urls?: string[];
};
export type Media = {
  id: string;
  observation_id: string;
  object_key: string;
  content_type: string;
  sha256: string;
};
export type CatalogMatch = {
  id: string;
  name: string;
  starts_at: string;
  venue_id: string | null;
  ticket_url: string | null;
  link: string | null;
  updated_at: string;
  status: string;
  time_tba?: boolean;
};
export type MatchDecision = {
  action: "create" | "update" | "link" | "held";
  target: CatalogMatch | null;
  reasons: string[];
};

export const normalizeTitle = (value: string) =>
  value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const titleStopWords = new Set(
  "a al con de del el en e la las lo los o para por un una unas unos y an and at by for from in of on or the to with".split(
    " "
  )
);
const meaningfulTitleWords = (title: string) =>
  new Set(title.split(" ").filter((word) => word && !titleStopWords.has(word)));
const sellerDomains = TICKET_SELLERS.map((domain) =>
  RegExp.escape(domain)
).join("|");
const ticketTokens = new RegExp(
  String.raw`(?<![\p{L}\p{N}_.@/-])(?:https?://|www\.|(?:${sellerDomains})(?![\p{L}\p{N}-]))[^\s<>"“”]*`,
  "giu"
);

export function canonicalTicket(value: string | null): string | null {
  if (!value) return null;
  const explicitScheme = /^https?:\/\//i.test(value);
  const https = explicitScheme
    ? value.replace(/^http:\/\//i, "https://")
    : `https://${value}`;
  if (!validPublicUrl(https)) return null;
  const url = new URL(https);
  if (
    !explicitScheme &&
    !/^www\./i.test(value) &&
    !TICKET_SELLERS.includes(url.hostname)
  )
    return null;
  if (!isEntradasBaDomain(url.hostname))
    url.hostname = url.hostname.replace(/^www\./i, "");
  for (const key of Array.from(url.searchParams.keys()))
    if (/^(utm_|fbclid$|igshid$)/i.test(key)) url.searchParams.delete(key);
  url.searchParams.sort();
  return `${url.origin}${url.pathname.replace(/\/$/, "")}${url.search}`;
}
function stripTicketPunctuation(token: string): string {
  const openingFor: Readonly<Record<string, string>> = {
    ")": "(",
    "]": "[",
    "}": "{",
  };
  let url = token;
  for (;;) {
    url = url.replace(/[.,;:!?…’']+$/u, "");
    const close = url.at(-1) ?? "";
    const open = openingFor[close];
    if (!open || url.split(close).length <= url.split(open).length) return url;
    url = url.slice(0, -1);
  }
}

/** Read complete URL tokens from the source, so a quote cannot cut off a path or query. */
export function citesTicketDestination(
  excerpt: string,
  ticket: string,
  caption = excerpt
): boolean {
  const destination = canonicalTicket(ticket),
    quote = excerpt.trim();
  if (!destination || !quote) return false;
  const tokens = [...caption.matchAll(ticketTokens)].flatMap(
    ({ 0: raw, index }) => {
      const url = stripTicketPunctuation(raw);
      return canonicalTicket(url) === destination
        ? [{ start: index, end: index + url.length }]
        : [];
    }
  );
  for (
    let start = caption.indexOf(quote);
    start !== -1;
    start = caption.indexOf(quote, start + 1)
  ) {
    if (
      tokens.some(
        (token) => token.start >= start && token.end <= start + quote.length
      )
    )
      return true;
  }
  return false;
}

export function hasPostTicketEvidence(
  evidence: Candidate["evidence"],
  observations: ReadonlyArray<Record<string, unknown>>,
  media: readonly Media[],
  ticket: string | null | undefined,
  direct = false
): boolean {
  return Boolean(
    ticket &&
    evidence.some((item) => {
      if (isOfficialPage(item) || !item.fields.includes("ticket")) return false;
      const post = observations.find((post) => post.id === item.observation_id);
      if (
        !post ||
        (direct && post.authority !== "venue" && post.authority !== "organizer")
      )
        return false;
      if (item.media_id)
        return (
          media.some(
            (image) =>
              image.id === item.media_id && image.observation_id === post.id
          ) && citesTicketDestination(item.excerpt, ticket)
        );
      return (
        typeof post.caption === "string" &&
        citesTicketDestination(item.excerpt, ticket, post.caption)
      );
    })
  );
}

/** Create only: callers separately verify the official page's excerpt, identity, and allowed host. */
export function hasOfficialTicketEvidence(
  evidence: Candidate["evidence"],
  ticket: string
): boolean {
  const destination = canonicalTicket(ticket);
  return Boolean(
    destination &&
    evidence.some(
      (item) =>
        isOfficialPage(item) &&
        item.fields.includes("ticket") &&
        canonicalTicket(item.url) === destination
    )
  );
}

export function ticketDestinationChanged(
  before: unknown,
  after: string | null | undefined
): boolean {
  if (!after) return false;
  return (
    typeof before !== "string" ||
    (canonicalTicket(before) ?? before) !== (canonicalTicket(after) ?? after)
  );
}

export const descriptionChanged = (
  before: Record<string, unknown>,
  after: EventInsert
) =>
  (before.description_es ?? null) !== (after.description_es ?? null) ||
  (before.description_en ?? null) !== (after.description_en ?? null);

// Updates carry the stored facets unchanged. A venue change supplies new venue text and barrio to the builder.
export const searchInputsChanged = (
  before: Record<string, unknown>,
  after: EventInsert
) =>
  descriptionChanged(before, after) ||
  before.name !== after.name ||
  (before.venue_id ?? null) !== (after.venue_id ?? null) ||
  (before.price ?? null) !== (after.price ?? null) ||
  Boolean(before.is_free) !== Boolean(after.is_free) ||
  JSON.stringify(before.categories ?? []) !==
    JSON.stringify(after.categories ?? []);

export const baDate = (iso: string) => baCalendarDay(iso);
export const baTime = (iso: string) => baClockTime(iso);

function localTimestamp(date: string, time: string): string {
  const iso = baWallTimeToUtcIso(date, time);
  if (!iso || baDate(iso) !== date) throw new Error("Invalid calendar date");
  return iso;
}

/** The timezone is explicit even when the catalog uses a time-TBA placeholder. */
export function candidateStart(candidate: Candidate): string {
  return localTimestamp(candidate.date, candidate.time ?? "00:00");
}

export function candidateDoors(candidate: Candidate): string | undefined {
  if (!candidate.doors_time) return;
  return localTimestamp(
    candidate.doors_date ?? candidate.date,
    candidate.doors_time
  );
}

export function retainedIntakeDoors(
  doors: unknown,
  sameDay: boolean,
  startsAt: string,
  timeTba: boolean | undefined
): string | null {
  return sameDay &&
    typeof doors === "string" &&
    (timeTba || Date.parse(doors) <= Date.parse(startsAt))
    ? doors
    : null;
}

/** A same-day unknown time or the same advertised minute is not a proposal to move the event. */
export function intakeStartProposal(
  candidate: Candidate,
  previous: Record<string, unknown> | undefined,
  starts_at: string
) {
  const time_tba = candidate.time === null;
  const oldStart = previous?.starts_at;
  if (
    typeof oldStart === "string" &&
    ((time_tba && baDate(oldStart) === candidate.date) ||
      (Boolean(previous?.time_tba) === time_tba &&
        Math.floor(Date.parse(oldStart) / 60_000) ===
          Math.floor(Date.parse(starts_at) / 60_000)))
  ) {
    return { starts_at: oldStart, time_tba: Boolean(previous?.time_tba) };
  }
  return { starts_at, time_tba };
}

/** Keep the proposal for the receipt, but derive schedule side effects and evidence needs from what can apply. */
export function intakePublisherPolicy(
  previous: Record<string, unknown> | null | undefined,
  proposedStart: string,
  proposedTba: boolean | undefined
) {
  const locked = publisherSet(previous);
  const oldStart = previous?.starts_at;
  const startLocked = typeof oldStart === "string" && locked.has("starts_at");
  const discardDoors =
    startLocked && Date.parse(proposedStart) !== Date.parse(oldStart);
  const keptFacts = new Set<string>();
  for (const field of ["name", "price", "status"])
    if (locked.has(field)) keptFacts.add(field);
  if (startLocked) {
    keptFacts.add("date");
    keptFacts.add("time");
  }
  if (discardDoors) keptFacts.add("doors_time");
  return {
    keptFacts,
    discardDoors,
    startsAt: startLocked ? oldStart : proposedStart,
    timeTba: startLocked ? Boolean(previous?.time_tba) : proposedTba,
  };
}

/** Ignore official citations that support only refused facts; keep mixed citations for their remaining fields. */
export function intakePageEvidence(
  evidence: Candidate["evidence"],
  keptFacts: ReadonlySet<string>
): Candidate["evidence"] {
  return evidence.flatMap<Candidate["evidence"][number]>((item) => {
    if (!isOfficialPage(item)) return [item];
    const fields = item.fields.filter((field) => !keptFacts.has(field));
    return fields.length ? [{ ...item, fields }] : [];
  });
}

/** Unknown or refused admission leaves the last accepted qualifier in place. A
 * qualifier can still change at the same amount, even when that amount is locked.
 */
export function intakePriceQualifierChanged(
  previous: Record<string, unknown>,
  next: Pick<EventInsert, "price" | "is_free">,
  candidate:
    | Pick<Candidate, "price_kind" | "price_ars" | "price_advance">
    | undefined,
  priceKept: boolean
) {
  const kind = candidate?.price_kind;
  if (kind !== "fixed" && kind !== "free" && kind !== "conditional")
    return false;
  const price = next.price ?? null;
  if (
    priceKept &&
    ((previous.price ?? null) !== price ||
      Boolean(previous.is_free) !== Boolean(next.is_free))
  )
    return false;
  const advance =
    kind === "fixed" &&
    candidate?.price_advance === true &&
    price !== null &&
    price > 0 &&
    candidate.price_ars === price &&
    !next.is_free;
  return Boolean(previous.price_advance) !== advance;
}

export function suppliedDetailFacts(candidate: Candidate): string[] {
  return Object.entries({
    organizer: candidate.organizer,
    performers: candidate.performers,
    offers_valid_from: candidate.offers_valid_from,
    doors_time: candidate.doors_time,
  })
    .filter(([, value]) => value !== undefined)
    .map(([field]) => field);
}

const wholeLineFields: readonly string[] = [
  "organizer",
  "performers",
  "offers_valid_from",
];
export const requiresWholeCaptionExcerpt = (fields: readonly string[]) =>
  fields.some((field) => wholeLineFields.includes(field));

const captionLines = (text: string) =>
  text
    .trim()
    .split(/\r?\n/u)
    .map((line) => line.trim());

export function isWholeCaptionExcerpt(
  caption: string,
  excerpt: string
): boolean {
  const source = captionLines(caption),
    quote = captionLines(excerpt);
  return (
    Boolean(excerpt.trim()) &&
    source.some((_, start) =>
      quote.every((line, offset) => source[start + offset] === line)
    )
  );
}

const RANGE_SPACE = String.raw`[ \t\u00a0\u202f]`;
const RANGE_WEEKDAYS = [
  "lunes",
  "martes",
  "miercoles",
  "jueves",
  "viernes",
  "sabado",
  "domingo",
];
const RANGE_WEEKDAY = RANGE_WEEKDAYS.join("|")
  .replace("mie", String.raw`mi(?:é|e\u0301?)`)
  .replace("sa", String.raw`s(?:á|a\u0301?)`);
const RANGE_CLOCK = String.raw`\d{1,2}(?:[.:]\d+)?`;
const RANGE_CLOCKS = String.raw`(?<opening>${RANGE_CLOCK})(?:${RANGE_SPACE}+a${RANGE_SPACE}+|${RANGE_SPACE}*(?<dash>[-–])${RANGE_SPACE}*)(?<closing>${RANGE_CLOCK})`;
const RANGE_ZONE = String.raw`${RANGE_SPACE}+\(hora${RANGE_SPACE}+arg(?:\.|entina)\)`;
const SCHEDULE_LINE = new RegExp(
  String.raw`^(?:[ \t\u00a0\u202f\p{P}\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F\u200D]*(?:\+${RANGE_SPACE}*\d{2}${RANGE_SPACE}+)?(?=${RANGE_WEEKDAY})|${RANGE_SPACE}*)` +
    String.raw`(?<range>(?:(?<weekday>${RANGE_WEEKDAY})(?:${RANGE_SPACE}+a${RANGE_SPACE}+(?<lastWeekday>${RANGE_WEEKDAY}))?` +
    String.raw`(?:${RANGE_SPACE}*:${RANGE_SPACE}*|${RANGE_SPACE}+))?(?<opener>de${RANGE_SPACE}+)?` +
    String.raw`(?<clocks>${RANGE_CLOCKS}))(?<zone>${RANGE_ZONE})?(?<tail>[ .!?\t\u00a0\u202f]*)$`,
  "gimu"
);
const possibleDayMonth = /^(?:0?[1-9]|[12]\d|3[01])\.(?:0[1-9]|1[0-2])$/u;

function scheduleClock(clock: string) {
  const match = /^(\d{1,2})(?:[.:]([0-5]\d))?$/u.exec(clock);
  return match ? `${match[1].padStart(2, "0")}:${match[2] ?? "00"}` : "";
}

function scheduleLines(source: string) {
  return [...source.matchAll(SCHEDULE_LINE)].flatMap(
    ({ 0: line, index, groups }) => {
      if (!groups) return [];
      const {
        weekday,
        lastWeekday,
        opener,
        opening,
        closing,
        dash,
        range,
        clocks,
        zone,
        tail,
      } = groups;
      if (!weekday && (!zone || tail.trim())) return [];
      const quote = weekday ? range : clocks;
      const quoteStart = index + line.indexOf(quote);
      const quoteEnd = quoteStart + quote.length;
      const openingTime = scheduleClock(opening);
      const closingTime = scheduleClock(closing);
      const openingDayMonth = possibleDayMonth.test(opening);
      // A single weekday followed by a day or day.month, a dash, and a clock can state the date.
      const ambiguous =
        !opener &&
        ((weekday &&
          !lastWeekday &&
          dash &&
          (openingDayMonth ||
            (!/[.:]/u.test(opening) && /[.:]/u.test(closing)))) ||
          (!zone &&
            !clocks.includes(":") &&
            (openingDayMonth || possibleDayMonth.test(closing))));
      // An overnight range or a span without `de` can still identify its closing clock.
      const hasClosingClock =
        !ambiguous &&
        Boolean(openingTime && closingTime) &&
        openingTime < "24:00" &&
        closingTime <= "24:00";
      return [
        {
          start: index,
          end: index + line.length,
          quoteStart,
          quoteEnd,
          closingStart: quoteEnd - closing.length,
          weekday,
          lastWeekday,
          openingTime,
          ambiguous,
          hasClosingClock,
          canCiteOpening:
            hasClosingClock &&
            (!lastWeekday || Boolean(opener)) &&
            openingTime < closingTime,
        },
      ];
    }
  );
}

function outsideScheduleText(source: string, lines = scheduleLines(source)) {
  // Keep offsets so a cropped caption quote still cannot claim the schedule's date.
  let masked = "";
  let cursor = 0;
  for (const { start, end, ambiguous } of lines) {
    if (ambiguous) continue;
    masked += source.slice(cursor, start) + " ".repeat(end - start);
    cursor = end;
  }
  return masked + source.slice(cursor);
}

function citesOutsideSchedule(
  excerpt: string,
  source: string,
  lines: ReturnType<typeof scheduleLines>
) {
  if (!outsideScheduleText(excerpt).trim()) return false;
  const otherText = outsideScheduleText(source, lines);
  for (
    let start = source.indexOf(excerpt);
    start >= 0;
    start = source.indexOf(excerpt, start + 1)
  ) {
    if (otherText.slice(start, start + excerpt.length).trim()) return true;
  }
  return false;
}

function citesScheduleStart(
  excerpt: string,
  source: string,
  lines: ReturnType<typeof scheduleLines>,
  date: string,
  time: string
) {
  const day = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return lines.some(
    ({
      weekday,
      lastWeekday,
      openingTime,
      quoteStart,
      quoteEnd,
      canCiteOpening,
    }) => {
      if (!canCiteOpening || openingTime !== time) return false;
      if (weekday) {
        const first = RANGE_WEEKDAYS.indexOf(normalizeEvidenceText(weekday));
        const last = lastWeekday
          ? RANGE_WEEKDAYS.indexOf(normalizeEvidenceText(lastWeekday))
          : first;
        if (!(first <= day && day <= last)) return false;
      }
      const start = source.lastIndexOf(excerpt, quoteStart);
      return start >= 0 && start + excerpt.length >= quoteEnd;
    }
  );
}

export const SAME_CLOCK_REASON =
  "Equal doors and start times need two separate clocks in the doors excerpt";

export function citesIntakeClock(
  excerpt: string,
  time: string,
  caption: string | undefined,
  wholeLines: boolean,
  count = 1
): boolean {
  if (caption === undefined)
    return citesClock(excerpt, time, undefined, count, "flyer");
  if (wholeLines)
    return citesClock(
      captionLines(excerpt).join("\n"),
      time,
      captionLines(caption).join("\n"),
      count,
      "caption"
    );
  return citesClock(excerpt, time, caption, count, "caption");
}

export const SAME_CLOCK_RETAINED_REASON =
  "Equal retained doors and start times need two separate clocks in one excerpt";

export function separatelyCitedDoors(
  evidence: Candidate["evidence"],
  time: string,
  observations: readonly Observation[],
  doorsRetained = false
): boolean {
  return evidence.some((item) => {
    if (
      !item.fields.includes("doors_time") &&
      !(doorsRetained && item.fields.includes("time"))
    )
      return false;
    if (isOfficialPage(item))
      return citesClock(
        normalizeEvidenceText(item.excerpt),
        time,
        undefined,
        2
      );
    if (item.media_id)
      return citesIntakeClock(item.excerpt, time, undefined, false, 2);
    const post = observations.find((post) => post.id === item.observation_id);
    return (
      post &&
      citesIntakeClock(
        item.excerpt,
        time,
        post.caption,
        requiresWholeCaptionExcerpt(item.fields),
        2
      )
    );
  });
}

export function validateEvidence(
  candidate: Candidate,
  observations: Observation[],
  media: Media[],
  now: Date,
  venueName = candidate.venue_name,
  keptFacts: ReadonlySet<string> = new Set()
): string[] {
  const reasons = [...candidate.issues];
  try {
    const start = candidateStart(candidate);
    if (
      candidate.intent === "create" &&
      baDate(start) < baDate(now.toISOString())
    )
      reasons.push("Event date is in the past");
    if (new Date(start).getTime() > now.getTime() + 370 * 86400000)
      reasons.push("Event is outside the supported discovery horizon");
  } catch {
    reasons.push("Invalid calendar date");
  }
  const doorTime = candidate.doors_time;
  const afterMidnightCutoff = "06:00";
  if (candidate.doors_date && !doorTime)
    reasons.push("A separate doors date needs a door time");
  if (doorTime && doorTime < afterMidnightCutoff && !candidate.doors_date)
    reasons.push("State doors_date for an after-midnight door time");
  let acceptsPrintedMidnight = false;
  try {
    const doors = candidateDoors(candidate);
    if (doors) {
      const dateDistance =
        Date.parse(`${baDate(doors)}T00:00Z`) -
        Date.parse(`${candidate.date}T00:00Z`);
      acceptsPrintedMidnight =
        doorTime === "00:00" &&
        (dateDistance === 86_400_000 ||
          (candidate.doors_date === candidate.date &&
            candidate.time !== null &&
            candidate.time >= doorTime &&
            candidate.time < afterMidnightCutoff));
      if (Math.abs(dateDistance) > 86_400_000)
        reasons.push("Door time must be on the event date or an adjacent day");
      if (candidate.time && doors > candidateStart(candidate))
        reasons.push("Doors cannot follow the known start time");
    }
  } catch {
    reasons.push("Invalid doors date");
  }
  if (
    doorTime &&
    doorTime === candidate.time &&
    !separatelyCitedDoors(candidate.evidence, doorTime, observations)
  )
    reasons.push(SAME_CLOCK_REASON);
  if (!candidate.venue_id)
    reasons.push("Venue must be resolved before publishing");
  if (
    candidate.price_kind === "fixed" &&
    (!candidate.price_ars || candidate.price_ars < 0)
  )
    reasons.push("Fixed price must be positive");
  if (candidate.price_kind !== "fixed" && candidate.price_ars !== null)
    reasons.push("Only a fixed price may set price_ars");
  if (candidate.price_advance && candidate.price_kind !== "fixed")
    reasons.push("Only a fixed price may be an advance price");
  if (candidate.price_kind === "conditional" && !candidate.price_note)
    reasons.push("Conditional admission needs its conditions");
  if (
    candidate.ticket_url &&
    (!validPublicUrl(candidate.ticket_url) ||
      /(^|\.)instagram\.com$/i.test(new URL(candidate.ticket_url).hostname))
  )
    reasons.push("Ticket link must be a supported external HTTPS destination");
  const supported = new Set<string>();
  if (candidate.evidence.every(isOfficialPage))
    reasons.push("At least one Instagram post must support the candidate");
  for (const evidence of candidate.evidence) {
    // Verified by fetching the page (official-page.ts), not here.
    if (isOfficialPage(evidence)) {
      for (const field of evidence.fields) supported.add(field);
      continue;
    }
    const post = observations.find(
      (item) => item.id === evidence.observation_id
    );
    if (!post) {
      reasons.push("Evidence observation is missing");
      continue;
    }
    if (
      post.media_urls &&
      media.filter((item) => item.observation_id === post.id).length !==
        post.media_urls.length
    )
      reasons.push(
        "Some source images have not been retained; resolve incomplete evidence"
      );
    const wholeLines = requiresWholeCaptionExcerpt(evidence.fields);
    if (evidence.media_id) {
      if (
        !media.some(
          (item) =>
            item.id === evidence.media_id && item.observation_id === post.id
        )
      )
        reasons.push("Flyer evidence is not attached to this observation");
    } else if (wholeLines) {
      if (!isWholeCaptionExcerpt(post.caption, evidence.excerpt))
        reasons.push(
          "Credit and sale-opening caption evidence must quote complete lines"
        );
    } else if (!post.caption.includes(evidence.excerpt))
      reasons.push("Caption evidence must be an exact excerpt");
    const caption = evidence.media_id ? undefined : post.caption;
    const scheduleExcerpt = wholeLines
      ? captionLines(evidence.excerpt).join("\n")
      : evidence.excerpt;
    const scheduleSource =
      caption === undefined
        ? scheduleExcerpt
        : wholeLines
          ? captionLines(caption).join("\n")
          : caption;
    const schedules = scheduleLines(scheduleSource);
    if (
      candidate.time &&
      !keptFacts.has("time") &&
      evidence.fields.includes("time")
    ) {
      if (
        !citesScheduleStart(
          scheduleExcerpt,
          scheduleSource,
          schedules,
          candidate.date,
          candidate.time
        ) &&
        !citesClock(
          caption === undefined ? evidence.excerpt : scheduleExcerpt,
          candidate.time,
          caption === undefined ? evidence.excerpt : scheduleSource,
          1,
          caption === undefined ? "flyer" : "caption",
          // Keep ordinary clock evidence except for closing clocks of recognized schedules.
          (text) =>
            (text === scheduleSource ? schedules : scheduleLines(text))
              .filter((line) => line.hasClosingClock)
              .map(({ closingStart, quoteEnd }) => ({
                start: closingStart,
                end: quoteEnd,
              }))
        )
      )
        reasons.push("Start time must appear in the cited excerpt");
    }
    if (
      doorTime &&
      evidence.fields.includes("doors_time") &&
      !citesIntakeClock(evidence.excerpt, doorTime, caption, wholeLines) &&
      !(
        acceptsPrintedMidnight &&
        caption !== undefined &&
        citesIntakeClock(evidence.excerpt, "24:00", caption, wholeLines)
      )
    ) {
      reasons.push("Door time must appear in the cited excerpt");
    }
    for (const field of evidence.fields)
      if (
        field !== "date" ||
        citesOutsideSchedule(scheduleExcerpt, scheduleSource, schedules)
      )
        supported.add(field);
  }
  const postEvidence = candidate.evidence.filter(
    (item) => "observation_id" in item
  );
  for (const field of suppliedDetailFacts(candidate)) {
    if (field === "doors_time") {
      if (!supported.has(field))
        reasons.push("Missing evidence for doors_time");
    } else if (
      !postEvidence.some((item) => item.fields.some((value) => value === field))
    )
      reasons.push(`Missing Instagram evidence for ${field}`);
  }
  for (const [field, credits] of [
    ["organizer", candidate.organizer ? [candidate.organizer] : []],
    ["performers", candidate.performers ?? []],
  ] as const) {
    for (const credit of credits) {
      if (isExcludedCreditName(credit.name, venueName)) {
        reasons.push(
          `A ticket seller or the venue itself cannot be credited as ${field}: ${credit.name}`
        );
        continue;
      }
      const support = postEvidence.filter(
        (item) =>
          item.fields.includes(field) &&
          citesCreditName(item.excerpt, credit.name)
      );
      if (!support.length)
        reasons.push(
          `Instagram evidence must quote the name for ${field}: ${credit.name}`
        );
      if (
        credit.url &&
        (!validPublicUrl(credit.url) ||
          !support.some((item) => item.excerpt.includes(credit.url!)))
      ) {
        reasons.push(
          `Instagram evidence must explicitly give the HTTPS URL for ${credit.name}`
        );
      }
    }
  }
  if (candidate.offers_valid_from) {
    const sales = new Date(candidate.offers_valid_from);
    if (
      !Number.isFinite(sales.getTime()) ||
      sales.toISOString() !== candidate.offers_valid_from ||
      sales.getUTCSeconds() !== 0 ||
      sales.getUTCMilliseconds() !== 0
    ) {
      reasons.push("Invalid ticket-sale opening timestamp");
    } else if (
      !postEvidence.some(
        (item) =>
          item.fields.includes("offers_valid_from") &&
          citesDateAndClock(
            item.excerpt,
            baDate(sales.toISOString()),
            baTime(sales.toISOString())
          )
      )
    ) {
      reasons.push(
        "Ticket-sale opening needs the stated calendar date and time"
      );
    }
  }
  const required = [
    "name",
    "date",
    "venue",
    ...(candidate.time ? ["time"] : []),
    ...(candidate.status !== "scheduled" ? ["status"] : []),
    ...(candidate.price_kind !== "unknown" ? ["price"] : []),
    ...(candidate.ticket_url ? ["ticket"] : []),
    ...(candidate.description_es || candidate.description_en
      ? ["description"]
      : []),
  ];
  for (const field of required)
    if (!keptFacts.has(field) && !supported.has(field))
      reasons.push(`Missing evidence for ${field}`);
  if (
    candidate.artwork_media_id &&
    !media.some(
      (item) =>
        item.id === candidate.artwork_media_id &&
        observations.some((post) => post.id === item.observation_id)
    )
  )
    reasons.push("Artwork must come from the retained evidence");
  if (candidate.intent === "create" && candidate.status !== "scheduled")
    reasons.push("A cancellation or postponement needs an existing event");
  if (candidate.intent !== "create" && !candidate.target_event_id)
    reasons.push("An update or link needs an existing event identity");
  if (
    candidate.distinct_occurrence &&
    (!candidate.time || candidate.notes.trim().length < 20)
  )
    reasons.push(
      "A separate showtime needs an explicit time and source-backed explanation"
    );
  return [...new Set(reasons)];
}

/** A fuzzy match is a reason to investigate, never permission to merge. */
export function decideMatch(
  candidate: Candidate,
  catalog: CatalogMatch[],
  linkedIds: string[],
  reasons: string[]
): MatchDecision {
  if (reasons.length) return { action: "held", target: null, reasons };
  const identityIds = [
    ...new Set([
      ...linkedIds,
      ...(candidate.target_event_id ? [candidate.target_event_id] : []),
    ]),
  ];
  if (identityIds.length > 1)
    return {
      action: "held",
      target: null,
      reasons: [
        `Evidence points to multiple catalog events: ${identityIds.join(", ")} (already linked: ${linkedIds.join(", ") || "none"}; target_event_id: ${candidate.target_event_id ?? "none"})`,
      ],
    };
  if (identityIds.length) {
    const target = catalog.find((event) => event.id === identityIds[0]);
    if (!target)
      return {
        action: "held",
        target: null,
        reasons: ["Referenced event no longer exists"],
      };
    return {
      action: candidate.intent === "link" ? "link" : "update",
      target,
      reasons: [],
    };
  }
  const ticket = canonicalTicket(candidate.ticket_url);
  const title = normalizeTitle(candidate.name);
  const sameTime = (event: CatalogMatch) =>
    candidate.time !== null &&
    !event.time_tba &&
    new Date(event.starts_at).getTime() ===
      new Date(candidateStart(candidate)).getTime();
  const exact = catalog.filter(
    (event) =>
      baDate(event.starts_at) === candidate.date &&
      ((ticket &&
        (canonicalTicket(event.ticket_url) === ticket ||
          canonicalTicket(event.link) === ticket) &&
        (candidate.time === null || sameTime(event))) ||
        (event.venue_id === candidate.venue_id &&
          normalizeTitle(event.name) === title &&
          sameTime(event)))
  );
  if (exact.length === 1)
    return { action: "link", target: exact[0], reasons: [] };
  if (exact.length > 1)
    return {
      action: "held",
      target: null,
      reasons: ["Multiple exact catalog matches"],
    };
  const words = meaningfulTitleWords(title);
  const possible = catalog.some((event) => {
    if (
      event.venue_id !== candidate.venue_id ||
      baDate(event.starts_at) !== candidate.date ||
      (candidate.distinct_occurrence &&
        candidate.time &&
        !event.time_tba &&
        !sameTime(event))
    )
      return false;
    const otherTitle = normalizeTitle(event.name);
    if (otherTitle === title) return true;
    const shared = words.intersection(meaningfulTitleWords(otherTitle)).size;
    return words.size === 1
      ? shared === 1
      : shared >= 2 && shared >= words.size / 2;
  });
  return possible
    ? {
        action: "held",
        target: null,
        reasons: ["Possible catalog duplicate; select a verified target"],
      }
    : { action: "create", target: null, reasons: [] };
}
