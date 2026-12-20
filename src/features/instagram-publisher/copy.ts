/** Every word the posts and the Slack messages use, built from copy.md (committed next to this file). */
import { EVENT_KIND_LABELS } from "#shared/lib/event-kind.ts";

import {
  MONTHS_EN,
  WEEKDAYS_EN,
  baLocal,
  dateRange,
  englishDates,
  hhmm,
  longDate,
  weekdayDay,
} from "./format.ts";
import { FORMATS, type FormatKey, type RunWindow } from "./formats.ts";
import type { CatalogCounts, PostEvent } from "./select.ts";
import {
  threadsPreview,
  threadsPreviousRevision,
  type ThreadsPreview,
} from "./threads-copy.ts";

/** The carousels' closing slide. The body names what the post is saved for. */
function resolveCatalogCounts(
  shown: number,
  catalog?: number | CatalogCounts
): CatalogCounts {
  if (catalog === undefined) {
    return { total: shown, extra: 0, allShownVisible: true };
  }
  if (typeof catalog === "number") {
    return {
      total: catalog,
      extra: Math.max(0, catalog - shown),
      allShownVisible: true,
    };
  }
  return catalog;
}

export const CLOSING = {
  headline: "¿A cuál vas?",
  body: {
    finde:
      "Comentá tu barrio y te pasamos más planes, o guardá este post para el finde.",
    gratis:
      "Comentá tu barrio y te pasamos más planes gratis, o guardá este post.",
  },
  lead: "Filtrá por barrio, día o precio, gratis y sin registrarte:",
  button: {
    finde: "baeventos.com/agenda/fin-de-semana",
    gratis: "baeventos.com/agenda/gratis",
  },
  footer: "Link en la bio",
} as const;

export function closingLead(
  format: "finde" | "gratis",
  shown: number,
  catalog?: number | CatalogCounts
): string {
  const { extra } = resolveCatalogCounts(shown, catalog);
  if (extra >= 3) {
    return format === "gratis"
      ? `Hay ${extra} planes más gratis esta semana. Filtrá por barrio o precio:`
      : `Hay ${extra} planes más para este finde. Filtrá por barrio o precio:`;
  }
  return CLOSING.lead;
}

export const REEL_CLOSING = {
  headline: "Encontrá más planes",
  button: "baeventos.com/agenda/fin-de-semana",
  footer: "Comentá tu barrio · Link en la bio",
} as const;

export function reelClosingHeadline(
  shown: number,
  catalog?: number | CatalogCounts
): string {
  const { extra } = resolveCatalogCounts(shown, catalog);
  return extra >= 3 ? `${extra} planes más este finde` : REEL_CLOSING.headline;
}

export const HOY_CLOSING = {
  headline: "Más planes para hoy",
  body: "Respondé con tu barrio y te pasamos más planes, o entrá gratis y sin registrarte.",
  footer: "baeventos.com/agenda/hoy",
} as const;

export function hoyClosingHeadline(
  shown: number,
  catalog?: number | CatalogCounts
): string {
  const { extra } = resolveCatalogCounts(shown, catalog);
  return extra >= 2 ? `Hay ${extra} planes más para hoy` : HOY_CLOSING.headline;
}

/** The site's address, on the right of a Hoy event frame's footer. */
export const SITE = "baeventos.com";

/** A cover's words. Gratis has two headline lines, the first set much larger. The Reel's cover has no footer. */
export interface Cover {
  kicker: string;
  headline: [string, string] | [string];
  footer: string | null;
}

export function cover(
  format: FormatKey,
  window: RunWindow,
  count: number
): Cover {
  const range = dateRange(window.from, window.to);
  switch (format) {
    case "hoy":
      return {
        kicker: `Hoy · ${longDate(window.from)}`,
        headline: [`${count} planes para esta noche`],
        footer: SITE,
      };
    case "finde":
      return {
        kicker: range,
        headline: [`${count} planes independientes para este finde`],
        footer: "Deslizá →",
      };
    case "gratis":
      return {
        kicker: range,
        headline: ["Gratis", `${count} planes esta semana`],
        footer: "Deslizá →",
      };
    case "reel":
      return {
        kicker: range,
        headline: [`${count} planes para este finde en CABA`],
        footer: null,
      };
  }
}

export const cardDay = (format: FormatKey, date: string) =>
  format === "hoy" ? "Hoy" : weekdayDay(date);

const kindLabel = (event: Pick<PostEvent, "kind">) =>
  event.kind ? EVENT_KIND_LABELS[event.kind].es : null;

/** The card kicker: "Hoy · 21:00 · Teatro" in a story, "Viernes 20 · 21:00 · Teatro" in a carousel or the Reel (omits kind when unset). CSS sets it in caps. */
export const cardKicker = (format: FormatKey, event: PostEvent) => {
  const kind = kindLabel(event);
  return `${cardDay(format, event.date)} · ${event.time}${kind ? ` · ${kind}` : ""}`;
};

/** The card footer's tag text: "@handle", or "Vía @handle" when the handle isn't the venue's own account. */
export const footerHandle = (event: Pick<PostEvent, "handle" | "via">) =>
  event.handle ? `${event.via ? "Vía " : ""}@${event.handle}` : "";

export function eventLine(format: FormatKey, event: PostEvent): string {
  const kind = kindLabel(event);
  const where = `${event.handle && !event.via ? `@${event.handle}` : event.venue}, ${event.barrio}.`;
  const price = format !== "gratis" && event.price ? ` ${event.price}.` : "";
  const via = event.handle && event.via ? ` Vía @${event.handle}.` : "";
  return `${weekdayDay(event.date)}, ${event.time}${kind ? ` · ${kind}` : ""}. ${event.title} en ${where}${price}${via}`;
}

/** The post caption, or null for a story (stories have no caption). A Reel's is Este finde's, plus its track's credit line. */
export function caption(
  format: FormatKey,
  window: RunWindow,
  events: PostEvent[],
  credit: string | null = null,
  catalog?: number | CatalogCounts
): string | null {
  if (format === "hoy") return null;
  const free = format === "gratis";
  const range = dateRange(window.from, window.to);
  const { total, extra, allShownVisible } = resolveCatalogCounts(
    events.length,
    catalog
  );
  const agendaLink =
    extra >= 3
      ? allShownVisible
        ? free
          ? `Elegimos ${events.length} de los ${total} planes gratis de esta semana. Mirá los otros ${extra} en baeventos.com/agenda/gratis (link en la bio).`
          : `Elegimos ${events.length} de los ${total} planes de este finde. Mirá los otros ${extra} en baeventos.com/agenda/fin-de-semana (link en la bio).`
        : free
          ? `Hay ${extra} planes gratis más esta semana en baeventos.com/agenda/gratis (link en la bio).`
          : `Hay ${extra} planes más para este finde en baeventos.com/agenda/fin-de-semana (link en la bio).`
      : free
        ? "Mirá la agenda gratis completa en baeventos.com/agenda/gratis (link en la bio)."
        : "Mirá la agenda completa en baeventos.com/agenda/fin-de-semana (link en la bio).";
  return [
    `Qué hacer ${free ? "gratis en Buenos Aires esta semana" : "este finde en Buenos Aires"}: ${events.length} planes de cultura independiente, ${range}.`,
    ...events.map((event) => eventLine(format, event)),
    free
      ? "Guardá este post para la semana, mandáselo a quien te acompañe o comentá tu barrio para más planes gratis."
      : "Guardá este post para el finde, mandáselo a quien te acompañe o comentá tu barrio para más planes.",
    agendaLink,
    ...(format === "reel" && credit ? [credit] : []),
    `#BuenosAires #CulturaIndependiente ${free ? "#EntradaGratis" : "#AgendaCultural"}`,
  ].join("\n\n");
}

export type PreviewGate = "auto" | "approval" | "review-hold";
export const previewGate = (auto: boolean, reviewed: boolean): PreviewGate =>
  !auto ? "approval" : reviewed ? "auto" : "review-hold";

type InstagramPreview =
  | PreviewGate
  | "closed"
  | "already-previewed"
  | "threads-only";
interface PreviewOptions {
  instagram: InstagramPreview;
  threads?: ThreadsPreview | undefined;
  previousThreads?: boolean | undefined;
  track?: { title: string; artist: string } | undefined;
  reviewWait?: string | undefined;
}

function previewDates(format: FormatKey, window: RunWindow) {
  if (format === "hoy") return "today";
  const date = (day: string) => baLocal(`${day}T12:00:00Z`);
  const from = date(window.from),
    to = date(window.to);
  const month = (n: number) => MONTHS_EN[n]!.slice(0, 3);
  const end = (at: typeof to) =>
    `${WEEKDAYS_EN[at.weekday]!.slice(0, 3)} ${at.day}`;
  const first = `${end(from)}${from.month !== to.month ? ` ${month(from.month)}` : ""}`;
  return `${first} to ${end(to)} ${month(to.month)}`;
}

function previewClock(at: Date, today?: string) {
  const local = baLocal(at);
  return `${local.date === today ? "" : `${WEEKDAYS_EN[local.weekday]!.slice(0, 3)} `}${hhmm(local)}`;
}

function previewInstruction(
  gate: PreviewGate,
  window: { publishAt: Date; cutoff: Date },
  today?: string
) {
  return gate === "auto"
    ? `it goes out at ${previewClock(window.publishAt, today)} unless you react ❌.`
    : `react ✅ by ${previewClock(window.cutoff, today)} to publish it, or ❌ to skip it.`;
}

export function slackPreview(
  format: FormatKey,
  window: RunWindow,
  captionText: string | null,
  {
    instagram,
    threads,
    previousThreads,
    track,
    reviewWait = "The review is waiting for a fact check.",
  }: PreviewOptions
): string {
  const today = format === "hoy" ? window.from : undefined;
  const dates = previewDates(format, window);
  const hasInstagram =
    instagram === "auto" ||
    instagram === "approval" ||
    instagram === "review-hold";
  const threadsLead =
    !hasInstagram ||
    (instagram === "auto" && threads && threads.gate !== "auto");
  const formatName = FORMATS[format].slackName;
  let name = threadsLead ? "Threads post" : formatName;
  let lead =
    threadsLead && threads
      ? previewInstruction(threads.gate, threads, today)
      : hasInstagram
        ? previewInstruction(instagram, window, today)
        : "";
  let split = "";
  if (hasInstagram && threads) {
    if (instagram === "auto" && threads.gate === "auto") {
      name = `${formatName} and Threads post`;
      const at = previewClock(window.publishAt, today);
      lead =
        +threads.publishAt === +window.publishAt
          ? `both go out at ${at} unless you react ❌.`
          : `Instagram goes out at ${at} and Threads at ${previewClock(threads.publishAt, today)} unless you react ❌.`;
    } else if (instagram !== "auto" && threads.gate !== "auto") {
      name = `${formatName} and Threads post`;
      const earlier =
        threads.cutoff < window.cutoff ? threads.cutoff : window.cutoff;
      const later =
        threads.cutoff < window.cutoff ? window.cutoff : threads.cutoff;
      const laterName =
        threads.cutoff < window.cutoff ? "Instagram" : "Threads";
      const deadline = previewClock(earlier, today);
      lead =
        +earlier === +later
          ? `react ✅ by ${deadline} to publish both, or ❌ to skip both.`
          : `react ✅ by ${deadline} for both or by ${previewClock(later, today)} for ${laterName} only; ❌ skips either post that hasn’t gone out.`;
    } else {
      const other = threadsLead ? "Instagram" : "Threads";
      const schedule = threadsLead ? window : threads;
      const cutoff = previewClock(
        threadsLead ? threads.cutoff : window.cutoff,
        today
      );
      lead = `react ✅ by ${cutoff} to publish it; ❌ skips either post that hasn’t gone out.`;
      split = `${other} goes out at ${previewClock(schedule.publishAt, today)} without a ✅.`;
    }
  }
  const title = `📸 *${name} for ${dates}*: ${lead}`;
  const review =
    instagram === "review-hold" || threads?.gate === "review-hold"
      ? reviewWait
      : "";
  const note =
    instagram === "already-previewed"
      ? "Use the earlier preview to approve Instagram."
      : instagram === "threads-only"
        ? "Instagram is waiting for a correction."
        : previousThreads
          ? threadsPreviousRevision
          : "";
  const prose = [title, review, [split, note].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join("\n");
  const caption =
    captionText && threadsLead
      ? `*Instagram caption*\n${captionText}`
      : captionText;
  return [
    prose,
    caption,
    threads && threadsPreview(threads.text),
    track && `Music: "${track.title}" by ${track.artist}.`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export const delegatedReply = {
  approve: "Aprobado por Hermes a pedido de Hanif.",
  skip: "Descartado por Hermes a pedido de Hanif.",
} as const;

export type SkipReason =
  | { kind: "rejected" }
  | { kind: "delegated-skip" }
  | { kind: "no-approval"; by: Date }
  | { kind: "late"; by: Date }
  | { kind: "too-few"; count: number };

export function skipText(reason: SkipReason): string {
  switch (reason.kind) {
    case "rejected":
      return "Skipped: you reacted ❌";
    case "delegated-skip":
      return delegatedReply.skip;
    case "no-approval":
      return `Skipped: no ✅ by ${hhmm(baLocal(reason.by))}`;
    case "late":
      return `Skipped: not published by ${hhmm(baLocal(reason.by))}`;
    case "too-few":
      return `Skipped: only ${reason.count} events qualified`;
  }
}

export const heldEventReason = {
  cancelled: "was cancelled",
  over: "has already happened",
  scope: "is no longer marked in scope",
} as const;
export const heldText = (
  title: string,
  why: keyof typeof heldEventReason = "cancelled"
) => `Held: ${title} ${heldEventReason[why]}. Ask Hermes to regenerate it.`;

/** Human-readable summary for the CLI dry run, not a Slack notification. */
export function tooFewText(
  format: FormatKey,
  window: RunWindow,
  count: number
): string {
  return `Instagram draft: ${FORMATS[format].slackName} for ${englishDates(window.from, window.to)}. ${skipText({ kind: "too-few", count })}`;
}

export const postedText = (permalink: string) => `Posted: ${permalink}`;
export const skippedMentionsText = (handles: string[]) =>
  `Skipped Instagram mentions (no exact username match): ${Array.from(new Set(handles), (handle) => `@${handle}`).join(", ")}.`;
