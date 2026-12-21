import { EVENT_KIND_LABELS, type EventKind } from "#shared/lib/event-kind.ts";

import type { PreviewGate } from "./copy.ts";
import { addDays, baInstant, baLocal, displayTitle, hhmm } from "./format.ts";
import type { FormatKey } from "./formats.ts";
import type { CatalogCounts, PostEvent } from "./select.ts";

export type ThreadsFormat = Exclude<FormatKey, "reel">;
export const isThreadsFormat = (format: FormatKey): format is ThreadsFormat =>
  format !== "reel";

export function threadsWindow(format: ThreadsFormat, from: string) {
  switch (format) {
    case "hoy":
      return {
        publishAt: baInstant(from, 11, 30),
        cutoff: baInstant(from, 17),
      };
    case "finde":
      return {
        publishAt: baInstant(addDays(from, -1), 12),
        cutoff: baInstant(from, 12),
      };
    case "gratis":
      return {
        publishAt: baInstant(from, 12),
        cutoff: baInstant(addDays(from, 1), 12),
      };
  }
}

const HOY_VARIANTS = [
  {
    intro: "¿Sin plan para hoy en Buenos Aires?",
    question: "¿Por qué barrio salís hoy? Comentá y te pasamos más planes.",
  },
  {
    intro: "Si hoy salís por Buenos Aires, mirá estas fechas independientes:",
    question: "¿A cuál te sumarías esta noche?",
  },
  {
    intro: "Planes independientes para esta noche en CABA:",
    question: "¿Qué otro plan recomiendan hoy?",
  },
] as const;

const MAX_PICKS: Record<ThreadsFormat, number> = {
  hoy: 2,
  finde: 3,
  gratis: 3,
};

const MIN_PICKS: Record<ThreadsFormat, number> = {
  hoy: 2,
  finde: 3,
  gratis: 3,
};

const days = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const plain = (text: string) =>
  text
    .replace(/\p{RGI_Emoji}/gv, "")
    .replace(/#(?=[\p{L}\p{N}_])/gu, "")
    .replace(/(?<![\p{L}\p{M}\p{N}_])@+(?=[\p{L}\p{N}_])/gu, "")
    .replace(/\s+/g, " ")
    .trim();
const venueKey = (name: string) =>
  name
    .normalize("NFD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

function withoutVenue(title: string, venue: string) {
  const key = venueKey(venue);
  for (const dash of title.matchAll(/\s+[-–]\s+/gu)) {
    const afterDash = dash.index + dash[0].length;
    if (key && venueKey(title.slice(afterDash)) === key)
      return displayTitle(title.slice(0, dash.index));
  }
  return title;
}

function framing(format: ThreadsFormat, events: PostEvent[]) {
  if (format === "hoy") {
    const day = Number(events[0]?.date.slice(-2) ?? "0") || 0;
    return HOY_VARIANTS[day % HOY_VARIANTS.length]!;
  }
  if (format === "finde") {
    return {
      intro: "Planes independientes para este finde en Buenos Aires:",
      question: "¿A cuál vas? Comentá tu barrio si buscás algo más cerca.",
    };
  }
  return {
    intro:
      "Para salir sin gastar esta semana en Buenos Aires (entrada gratis):",
    question: "¿Conocés otro plan gratis esta semana? Sumalo abajo.",
  };
}

function eventLine(format: ThreadsFormat, event: PostEvent, shorten: boolean) {
  const local = baLocal(event.startsAt);
  const time = `${format === "hoy" ? "" : `${days[local.weekday]} `}${hhmm(local)}`;
  const kind = event.kind ? ` · ${EVENT_KIND_LABELS[event.kind].es}` : "";
  const venue = plain(displayTitle(event.venue, false));
  const title = withoutVenue(plain(event.title), venue);
  const chars = Array.from(title);
  const label =
    shorten && chars.length > 40
      ? `${chars.slice(0, 39).join("").trimEnd()}…`
      : title;
  const price = format !== "gratis" && event.price ? `, ${event.price}` : "";
  return `• ${time}${kind} · ${label} — ${venue} (${plain(event.barrio)}${price})`;
}

/**
 * Conversational root post without an external link (the link goes in the self-reply).
 * Returns null if the minimum can't fit in 500 Unicode code points without cutting venue/barrio names.
 */
/** Keep the lead pick first (Slide 1 highlight) and fill distinct days up to MAX_PICKS. */
export function threadsPicks(
  format: ThreadsFormat,
  events: PostEvent[]
): PostEvent[] {
  const limit = MAX_PICKS[format];
  const picks: PostEvent[] = [];
  const seenDays = new Set<string>();
  for (const event of events) {
    if (picks.length >= limit) break;
    if (format !== "hoy" && seenDays.has(event.date)) continue;
    picks.push(event);
    seenDays.add(event.date);
  }
  for (const event of events) {
    if (picks.length >= limit) break;
    if (!picks.includes(event)) picks.push(event);
  }
  return picks;
}

export function threadsText(
  format: ThreadsFormat,
  events: PostEvent[]
): string | null {
  const min = MIN_PICKS[format];
  if (events.length < min) return null;
  const { intro, question } = framing(format, events);
  const picks = threadsPicks(format, events);
  const build = (shorten: boolean) =>
    `${intro}\n\n${picks.map((event) => eventLine(format, event, shorten)).join("\n")}\n\n${question}`;
  const fits = (text: string) => Array.from(text).length <= 500;
  if (fits(build(false))) return build(false);
  if (fits(build(true))) return build(true);
  return null;
}

const LINK_REPLY: Record<ThreadsFormat, (extra: number) => string> = {
  hoy: (extra) =>
    extra >= 2
      ? `Hay ${extra} planes más para hoy en Buenos Aires: baeventos.com/agenda/hoy`
      : "Toda la agenda de hoy en Buenos Aires: baeventos.com/agenda/hoy",
  finde: (extra) =>
    extra >= 3
      ? `Hay ${extra} planes más para este finde en Buenos Aires: baeventos.com/agenda/fin-de-semana`
      : "Toda la agenda del finde en Buenos Aires: baeventos.com/agenda/fin-de-semana",
  gratis: (extra) =>
    extra >= 3
      ? `Hay ${extra} planes gratis más esta semana: baeventos.com/agenda/gratis`
      : "Lista completa de planes gratis de esta semana: baeventos.com/agenda/gratis",
};

/** Self-reply posted right under the root thread so links don't throttle root distribution. */
export function threadsLinkReply(
  format: ThreadsFormat,
  shown: number,
  catalog?: number | CatalogCounts
): string {
  const extra =
    catalog === undefined
      ? 0
      : typeof catalog === "number"
        ? Math.max(0, catalog - shown)
        : catalog.extra;
  return LINK_REPLY[format](extra);
}

const KIND_TOPIC_TAGS: Partial<Record<EventKind, string>> = {
  music: "Música en Vivo",
  theater: "Teatro Independiente",
  film: "Cine Independiente",
  exhibition: "Arte Buenos Aires",
  fair: "Ferias Buenos Aires",
  literature: "Literatura",
  dance: "Danza",
  festival: "Cultura Buenos Aires",
};

/** Rotate Threads topic tags using the lead event's kind instead of repeating "Buenos Aires" every day. */
export function threadsTopicTag(
  format: ThreadsFormat,
  events: PostEvent[]
): string {
  const leadKind = events[0]?.kind;
  if (leadKind && KIND_TOPIC_TAGS[leadKind]) return KIND_TOPIC_TAGS[leadKind]!;
  return format === "gratis" ? "Cultura Buenos Aires" : "Buenos Aires";
}

export interface ThreadsPreview {
  text: string;
  gate: PreviewGate;
  publishAt: Date;
  cutoff: Date;
}

export function threadsPreview(text: string) {
  const escaped = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  // The file share gets one initial_comment. Don't use a block quote there: Slack can show
  // that quote as a separate block alongside the unquoted comment. Keep one plain copy.
  const body = /[*_~`]/u.test(escaped)
    ? `\`\`\`\n${escaped.replace(/`(?=``)/g, "`\u200b")}\n\`\`\``
    : escaped;
  return `*Threads post*\n${body}`;
}

export const threadsPreviousRevision =
  "The earlier version already went out on Threads.";

export const threadsReplies = {
  published: (permalink: string) => `Threads: publicado ${permalink}`,
  cutoff: (by: Date) =>
    `Threads: omitido, no se publicó antes de las ${hhmm(baLocal(by))}.`,
  rejected: "Threads: omitido, reaccionaste ❌.",
  held: (title: string) =>
    `Threads: retenido, ${title} cambió (se canceló, ya pasó o salió de la agenda).`,
  failed: (reason: string) => `Threads: falló (${reason}). Hermes lo revisa.`,
};
