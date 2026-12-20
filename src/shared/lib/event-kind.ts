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

/** Canonical display labels for non-Svelte surfaces (e.g. social publisher, scripts). */
export const EVENT_KIND_LABELS: Record<EventKind, { es: string; en: string }> =
  {
    music: { es: "Música", en: "Music" },
    theater: { es: "Teatro", en: "Theater" },
    exhibition: { es: "Muestra", en: "Exhibition" },
    fair: { es: "Feria", en: "Fair" },
    workshop: { es: "Taller", en: "Workshop" },
    literature: { es: "Literatura", en: "Literature" },
    film: { es: "Cine", en: "Film" },
    dance: { es: "Danza", en: "Dance" },
    talk: { es: "Charla", en: "Talk" },
    guided_visit: { es: "Visita guiada", en: "Guided visit" },
    festival: { es: "Festival", en: "Festival" },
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
