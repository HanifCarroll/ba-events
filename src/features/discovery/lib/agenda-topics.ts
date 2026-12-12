import type { AgendaListing } from "#shared/lib/db/event-reads-d1.server.ts";
import type { EventFacetGenre } from "#shared/lib/search-facets.ts";
import { normalizeText } from "#shared/lib/utils/normalize-text.ts";

export const topicRules = {
  teatro: (event: AgendaListing) =>
    event.event_kind === "theater" ||
    /\b(?:teatro|teatral(?:es)?|unipersonal(?:es)?)\b/.test(
      normalizeText(event.name)
    ) ||
    /\bteatro\b/.test(normalizeText(event.venue_name ?? "")),
  "musica-en-vivo": (event: AgendaListing) =>
    event.music || event.event_kind === "music",
  ferias: (event: AgendaListing) =>
    event.event_kind === "fair" ||
    /(?:^ferias?\b|\bferias? (?:de|del|artesanal|editorial|cultural|gastronomica)\b)/.test(
      normalizeText(event.name)
    ),
  muestras: (event: AgendaListing) =>
    event.event_kind === "exhibition" ||
    Boolean(event.details.facets?.eventType.includes("exhibition")),
  poesia: (event: AgendaListing) =>
    event.event_kind === "literature" ||
    /\b(?:poesia|poemas?|lecturas? (?:literarias?|de poesia|de poemas?))\b/.test(
      normalizeText(event.name)
    ) ||
    /\b(?:ciclo|noche|lecturas?|recital|encuentro) de (?:poesia|poemas?)\b/.test(
      normalizeText(event.details.description_es ?? "")
    ),
  tango: (event: AgendaListing) =>
    Boolean(event.details.facets?.genres.includes("tango")) ||
    /\b(?:tango|milongas?)\b/.test(normalizeText(event.name)),
  jazz: (event: AgendaListing) => {
    if (
      event.event_kind != null &&
      event.event_kind !== "music" &&
      event.event_kind !== "festival"
    )
      return false;
    const title = normalizeText(event.name);
    if (/\b(?:danza|baile|clase|taller)\b/.test(title)) return false;
    if (event.details.facets?.genres.includes("jazz")) return true;
    if (/\bjazz\b/.test(title)) return true;
    return Boolean(
      (event.music ||
        event.event_kind === "music" ||
        event.event_kind === "festival") &&
      /\bjazz\b/.test(normalizeText(event.details.description_es ?? ""))
    );
  },
  cine: (event: AgendaListing) => {
    if (event.event_kind === "film") return true;
    if (
      event.event_kind != null ||
      event.music ||
      event.details.facets?.eventType.includes("exhibition")
    )
      return false;
    const title = normalizeText(event.name);
    if (/\b(?:taller|clase|seminario|curso)\b/.test(title)) return false;
    return /\b(?:cineclub|cine|ciclo de cine|proyeccion(?:es)?|cortometraje(?:s)?|pelicula(?:s)?)\b/.test(
      title
    );
  },
};

export type AgendaTopic = keyof typeof topicRules;

export const genreLabels: Record<EventFacetGenre, string> = {
  techno: "techno",
  house: "house",
  jazz: "jazz",
  tango: "tango",
  rock: "rock",
  folk: "folk",
  classical: "música clásica",
  reggaeton: "reguetón",
  "hip-hop": "hip hop",
  indie: "indie",
  electronic: "electrónica",
};
