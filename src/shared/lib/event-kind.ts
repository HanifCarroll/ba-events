import { UI_MESSAGES_EN, UI_MESSAGES_ES } from "#shared/copy/index.ts";

export const EVENT_KINDS = [
  "music",
  "theater",
  "exhibition",
  "fair",
  "workshop",
  "literature",
  "film",
  "dance",
  "talk",
  "guided_visit",
  "festival",
] as const;

export type EventKind = (typeof EVENT_KINDS)[number];

const EVENT_KIND_SET = new Set<string>(EVENT_KINDS);

export function isEventKind(value: unknown): value is EventKind {
  return typeof value === "string" && EVENT_KIND_SET.has(value);
}

/** Canonical display labels derived from the typed copy catalog for non-UI surfaces (e.g. social publisher, scripts). */
export const EVENT_KIND_LABELS: Record<EventKind, { es: string; en: string }> =
  {
    music: {
      es: UI_MESSAGES_ES.event_kind_music,
      en: UI_MESSAGES_EN.event_kind_music,
    },
    theater: {
      es: UI_MESSAGES_ES.event_kind_theater,
      en: UI_MESSAGES_EN.event_kind_theater,
    },
    exhibition: {
      es: UI_MESSAGES_ES.event_kind_exhibition,
      en: UI_MESSAGES_EN.event_kind_exhibition,
    },
    fair: {
      es: UI_MESSAGES_ES.event_kind_fair,
      en: UI_MESSAGES_EN.event_kind_fair,
    },
    workshop: {
      es: UI_MESSAGES_ES.event_kind_workshop,
      en: UI_MESSAGES_EN.event_kind_workshop,
    },
    literature: {
      es: UI_MESSAGES_ES.event_kind_literature,
      en: UI_MESSAGES_EN.event_kind_literature,
    },
    film: {
      es: UI_MESSAGES_ES.event_kind_film,
      en: UI_MESSAGES_EN.event_kind_film,
    },
    dance: {
      es: UI_MESSAGES_ES.event_kind_dance,
      en: UI_MESSAGES_EN.event_kind_dance,
    },
    talk: {
      es: UI_MESSAGES_ES.event_kind_talk,
      en: UI_MESSAGES_EN.event_kind_talk,
    },
    guided_visit: {
      es: UI_MESSAGES_ES.event_kind_guided_visit,
      en: UI_MESSAGES_EN.event_kind_guided_visit,
    },
    festival: {
      es: UI_MESSAGES_ES.event_kind_festival,
      en: UI_MESSAGES_EN.event_kind_festival,
    },
  };

/** Public topic agenda route for an event kind, when one exists. */
export const EVENT_KIND_TOPIC_HREF: Partial<Record<EventKind, string>> = {
  music: "/agenda/musica-en-vivo",
  theater: "/agenda/teatro",
  exhibition: "/agenda/muestras",
  fair: "/agenda/ferias",
  literature: "/agenda/poesia",
  film: "/agenda/cine",
};
