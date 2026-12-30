import { formatInTimeZone } from "date-fns-tz";
import { enUS, es } from "date-fns/locale";

import {
  groupOccurrences,
  homeDay,
  occurrenceEnd,
  selectHomeEvents,
  type HomeAgenda,
  type HomeAgendaCardEvent,
  type HomeAgendaEvent,
} from "#features/events/lib/home-feed.ts";
import { RELATED_EVENT_LIMIT } from "#shared/contracts/agenda.ts";
import type { DiscoveryVenue } from "#shared/contracts/venue.ts";
import {
  barrioPaths,
  barriosBySlug,
  ENGLISH_BARRIO_SLUGS,
  englishBarrioPaths,
  placeSlug,
  type EnglishBarrioSlug,
} from "#shared/domain/links.ts";
import {
  formatDisplayVenueName,
  getDistinctVenueAddress,
} from "#shared/domain/location-presentation.ts";
import { isPublicLocation } from "#shared/domain/public-location.ts";
import { BA_TIMEZONE } from "#shared/lib/constants.ts";
import type { AgendaListing } from "#shared/lib/db/event-reads-d1.server.ts";
import {
  EVENT_KINDS,
  isEventKind,
  type EventKind,
} from "#shared/lib/event-kind.ts";
import { NEIGHBORHOODS, type Neighborhood } from "#shared/lib/types.ts";
import { normalizeText } from "#shared/lib/utils/normalize-text.ts";

import { ranked, type DiscoverySnapshot } from "./agenda-pages.ts";

export const englishBarrioSlugs = ENGLISH_BARRIO_SLUGS;
export {
  barrioPaths,
  barriosBySlug,
  englishBarrioPaths,
  placeSlug,
  type DiscoveryVenue,
  type EnglishBarrioSlug,
};

/** Collisions are resolved against the venue catalog, not the currently eligible page set. */
export function venuesBySlug(
  venues: DiscoveryVenue[]
): Map<string, DiscoveryVenue> {
  const slugs = new Map<string, DiscoveryVenue>();
  const ordered = [...venues].sort(
    (a, b) =>
      a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id, "en")
  );
  for (const venue of ordered) {
    const base = placeSlug(venue.name) || "lugar";
    // Real IDs are UUIDs. The fallback also keeps imported non-UUID IDs reversible and path-safe.
    const suffix =
      /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/.test(venue.id)
        ? venue.id
        : "id-" +
          Array.from(new TextEncoder().encode(venue.id), (b) =>
            b.toString(16).padStart(2, "0")
          ).join("");
    slugs.set(slugs.has(base) ? `${base}--${suffix}` : base, venue);
  }
  return slugs;
}

/** Resolve one venue's canonical `/lugares/<slug>` key against colliding catalog rows. */
export function resolveVenueSlug(
  targetId: string,
  targetName: string,
  candidates: ReadonlyArray<Pick<DiscoveryVenue, "id" | "name" | "created_at">>
): string {
  const entries = venuesBySlug(
    candidates.map((v) => ({
      ...v,
      address: null,
      neighborhood: null,
      website: null,
      instagram_handle: null,
    }))
  );
  for (const [slug, venue] of entries) {
    if (venue.id === targetId) return slug;
  }
  return placeSlug(targetName) || "lugar";
}

type ListedLocation = Pick<
  HomeAgendaEvent,
  "location_hidden" | "location_tba" | "venue_neighborhood"
>;

const publicLocation = (event: ListedLocation) => isPublicLocation(event);

export function currentPlaceEvents(snapshot: DiscoverySnapshot) {
  return snapshot.events.filter(
    (event) => publicLocation(event) && occurrenceEnd(event) > snapshot.asOf
  );
}

export function eventsForBarrioIndex(snapshot: DiscoverySnapshot) {
  return currentPlaceEvents(snapshot).filter(
    (event) =>
      event.venue_neighborhood && barrioPaths.has(event.venue_neighborhood)
  );
}

export function eventsByVenue(events: AgendaListing[]) {
  const byVenue = new Map<string, AgendaListing[]>();
  for (const event of events) {
    if (!event.venue_id) continue;
    const list = byVenue.get(event.venue_id);
    if (list) list.push(event);
    else byVenue.set(event.venue_id, [event]);
  }
  return byVenue;
}

export function selectBarrio(
  snapshot: DiscoverySnapshot,
  barrio: Neighborhood
) {
  const filter = (event: AgendaListing) =>
    publicLocation(event) && event.venue_neighborhood === barrio;
  return {
    today: selectHomeEvents(snapshot, "hoy").filter(filter),
    current: selectHomeEvents(snapshot, null).filter(filter),
    next: currentPlaceEvents(snapshot).find(
      (event) => event.starts_at >= snapshot.window.end && filter(event)
    ),
  };
}

/** Official CABA bordering neighborhoods from GCBA barrios polygons (data.buenosaires.gob.ar/dataset/barrios). */
export const ADJACENT_BARRIOS: Readonly<
  Record<Neighborhood, readonly Neighborhood[]>
> = {
  Agronomía: [
    "La Paternal",
    "Parque Chas",
    "Villa del Parque",
    "Villa Devoto",
    "Villa Pueyrredón",
  ],
  Almagro: [
    "Balvanera",
    "Boedo",
    "Caballito",
    "Palermo",
    "Recoleta",
    "Villa Crespo",
  ],
  Balvanera: [
    "Almagro",
    "Monserrat",
    "Recoleta",
    "San Cristóbal",
    "San Nicolás",
  ],
  Barracas: [
    "Constitución",
    "La Boca",
    "Nueva Pompeya",
    "Parque Patricios",
    "San Telmo",
  ],
  Belgrano: [
    "Coghlan",
    "Colegiales",
    "Núñez",
    "Palermo",
    "Villa Ortúzar",
    "Villa Urquiza",
  ],
  Boedo: [
    "Almagro",
    "Caballito",
    "Nueva Pompeya",
    "Parque Chacabuco",
    "Parque Patricios",
    "San Cristóbal",
  ],
  Caballito: [
    "Almagro",
    "Boedo",
    "Flores",
    "Parque Chacabuco",
    "Villa Crespo",
    "Villa General Mitre",
  ],
  Chacarita: [
    "Colegiales",
    "La Paternal",
    "Palermo",
    "Villa Crespo",
    "Villa Ortúzar",
  ],
  Coghlan: ["Belgrano", "Núñez", "Saavedra", "Villa Urquiza"],
  Colegiales: ["Belgrano", "Chacarita", "Palermo", "Villa Ortúzar"],
  Constitución: [
    "Barracas",
    "Monserrat",
    "Parque Patricios",
    "San Cristóbal",
    "San Telmo",
  ],
  Flores: [
    "Caballito",
    "Floresta",
    "Nueva Pompeya",
    "Parque Avellaneda",
    "Parque Chacabuco",
    "Villa General Mitre",
    "Villa Santa Rita",
    "Villa Soldati",
  ],
  Floresta: [
    "Flores",
    "Monte Castro",
    "Parque Avellaneda",
    "Vélez Sársfield",
    "Villa Santa Rita",
  ],
  "La Boca": ["Barracas", "Puerto Madero", "San Telmo"],
  "La Paternal": [
    "Agronomía",
    "Chacarita",
    "Parque Chas",
    "Villa Crespo",
    "Villa del Parque",
    "Villa General Mitre",
    "Villa Ortúzar",
  ],
  Liniers: ["Mataderos", "Versalles", "Villa Luro"],
  Mataderos: ["Liniers", "Parque Avellaneda", "Villa Lugano", "Villa Luro"],
  Monserrat: [
    "Balvanera",
    "Constitución",
    "Puerto Madero",
    "San Nicolás",
    "San Telmo",
  ],
  "Monte Castro": [
    "Floresta",
    "Vélez Sársfield",
    "Versalles",
    "Villa del Parque",
    "Villa Devoto",
    "Villa Luro",
    "Villa Real",
    "Villa Santa Rita",
  ],
  "Nueva Pompeya": [
    "Barracas",
    "Boedo",
    "Flores",
    "Parque Chacabuco",
    "Parque Patricios",
    "Villa Soldati",
  ],
  Núñez: ["Belgrano", "Coghlan", "Saavedra"],
  Palermo: [
    "Almagro",
    "Belgrano",
    "Chacarita",
    "Colegiales",
    "Recoleta",
    "Villa Crespo",
  ],
  "Parque Avellaneda": [
    "Flores",
    "Floresta",
    "Mataderos",
    "Vélez Sársfield",
    "Villa Lugano",
    "Villa Luro",
    "Villa Soldati",
  ],
  "Parque Chacabuco": ["Boedo", "Caballito", "Flores", "Nueva Pompeya"],
  "Parque Chas": ["Agronomía", "La Paternal", "Villa Ortúzar", "Villa Urquiza"],
  "Parque Patricios": [
    "Barracas",
    "Boedo",
    "Constitución",
    "Nueva Pompeya",
    "San Cristóbal",
  ],
  "Puerto Madero": [
    "La Boca",
    "Monserrat",
    "Retiro",
    "San Nicolás",
    "San Telmo",
  ],
  Recoleta: ["Almagro", "Balvanera", "Palermo", "Retiro", "San Nicolás"],
  Retiro: ["Puerto Madero", "Recoleta", "San Nicolás"],
  Saavedra: ["Coghlan", "Núñez", "Villa Pueyrredón", "Villa Urquiza"],
  "San Cristóbal": ["Balvanera", "Boedo", "Constitución", "Parque Patricios"],
  "San Nicolás": [
    "Balvanera",
    "Monserrat",
    "Puerto Madero",
    "Recoleta",
    "Retiro",
  ],
  "San Telmo": [
    "Barracas",
    "Constitución",
    "La Boca",
    "Monserrat",
    "Puerto Madero",
  ],
  "Vélez Sársfield": [
    "Floresta",
    "Monte Castro",
    "Parque Avellaneda",
    "Villa Luro",
  ],
  Versalles: ["Liniers", "Monte Castro", "Villa Luro", "Villa Real"],
  "Villa Crespo": [
    "Almagro",
    "Caballito",
    "Chacarita",
    "La Paternal",
    "Palermo",
  ],
  "Villa del Parque": [
    "Agronomía",
    "La Paternal",
    "Monte Castro",
    "Villa Devoto",
    "Villa General Mitre",
    "Villa Santa Rita",
  ],
  "Villa Devoto": [
    "Agronomía",
    "Monte Castro",
    "Villa del Parque",
    "Villa Pueyrredón",
    "Villa Real",
  ],
  "Villa General Mitre": [
    "Caballito",
    "Flores",
    "La Paternal",
    "Villa del Parque",
    "Villa Santa Rita",
  ],
  "Villa Lugano": [
    "Mataderos",
    "Parque Avellaneda",
    "Villa Riachuelo",
    "Villa Soldati",
  ],
  "Villa Luro": [
    "Liniers",
    "Mataderos",
    "Monte Castro",
    "Parque Avellaneda",
    "Vélez Sársfield",
    "Versalles",
  ],
  "Villa Ortúzar": [
    "Belgrano",
    "Chacarita",
    "Colegiales",
    "La Paternal",
    "Parque Chas",
    "Villa Urquiza",
  ],
  "Villa Pueyrredón": [
    "Agronomía",
    "Saavedra",
    "Villa Devoto",
    "Villa Urquiza",
  ],
  "Villa Real": ["Monte Castro", "Versalles", "Villa Devoto"],
  "Villa Riachuelo": ["Villa Lugano", "Villa Soldati"],
  "Villa Santa Rita": [
    "Flores",
    "Floresta",
    "Monte Castro",
    "Villa del Parque",
    "Villa General Mitre",
  ],
  "Villa Soldati": [
    "Flores",
    "Nueva Pompeya",
    "Parque Avellaneda",
    "Villa Lugano",
    "Villa Riachuelo",
  ],
  "Villa Urquiza": [
    "Belgrano",
    "Coghlan",
    "Parque Chas",
    "Saavedra",
    "Villa Ortúzar",
    "Villa Pueyrredón",
  ],
};

export function rankBarrios(events: ListedLocation[], omit?: Neighborhood) {
  return ranked(
    events.flatMap((event) =>
      publicLocation(event) &&
      event.venue_neighborhood &&
      event.venue_neighborhood !== omit &&
      barrioPaths.has(event.venue_neighborhood)
        ? [event.venue_neighborhood]
        : []
    )
  );
}

export type BarrioIndexEntry = {
  name: Neighborhood;
  slug: string;
  href: string;
  englishPage: boolean;
  weeklyCount: number;
  todayCount: number;
  laterCount: number;
  totalCount: number;
  venueCount: number;
  topKinds: EventKind[];
  nextDateLabel: string | null;
};

const sortedNeighborhoods: readonly Neighborhood[] = [...NEIGHBORHOODS].sort(
  (a, b) => a.localeCompare(b, "es")
);
const kindOrder = new Map<EventKind, number>(
  EVENT_KINDS.map((kind, index) => [kind, index])
);

function topEventKinds(cards: readonly HomeAgendaCardEvent[]): EventKind[] {
  const counts = new Map<EventKind, number>();
  for (const card of cards) {
    if (isEventKind(card.event_kind))
      counts.set(card.event_kind, (counts.get(card.event_kind) ?? 0) + 1);
  }
  return [...counts]
    .sort(
      ([a, n], [b, m]) =>
        m - n || (kindOrder.get(a) ?? 99) - (kindOrder.get(b) ?? 99)
    )
    .slice(0, 2)
    .map(([kind]) => kind);
}

export function buildBarrioIndexEntries(
  snapshot: DiscoverySnapshot,
  lang: "es" | "en" = "es"
): BarrioIndexEntry[] {
  const weeklyByBarrio = new Map<Neighborhood, AgendaListing[]>();
  const todayByBarrio = new Map<Neighborhood, AgendaListing[]>();
  const laterByBarrio = new Map<Neighborhood, AgendaListing[]>();

  const pushTo = (
    map: Map<Neighborhood, AgendaListing[]>,
    barrio: Neighborhood,
    event: AgendaListing
  ) => {
    const list = map.get(barrio);
    if (list) list.push(event);
    else map.set(barrio, [event]);
  };

  for (const event of selectHomeEvents(snapshot, null)) {
    if (
      publicLocation(event) &&
      event.venue_neighborhood &&
      barrioPaths.has(event.venue_neighborhood)
    ) {
      pushTo(weeklyByBarrio, event.venue_neighborhood, event);
    }
  }
  for (const event of selectHomeEvents(snapshot, "hoy")) {
    if (
      publicLocation(event) &&
      event.venue_neighborhood &&
      barrioPaths.has(event.venue_neighborhood)
    ) {
      pushTo(todayByBarrio, event.venue_neighborhood, event);
    }
  }
  for (const event of eventsForBarrioIndex(snapshot)) {
    if (event.starts_at >= snapshot.window.end && event.venue_neighborhood) {
      pushTo(laterByBarrio, event.venue_neighborhood, event);
    }
  }

  const groupCards = (rows: AgendaListing[] | undefined) =>
    rows?.length
      ? groupOccurrences(
          rows.map(({ details: _, ...event }) => event),
          snapshot.asOf
        )
      : [];

  return sortedNeighborhoods.map((name) => {
    const weeklyCards = groupCards(weeklyByBarrio.get(name));
    const todayCards = groupCards(todayByBarrio.get(name));
    const laterCards = groupCards(laterByBarrio.get(name));
    const primaryCards = weeklyCards.length ? weeklyCards : laterCards;
    const venueIds = new Set(
      primaryCards.flatMap((card) => (card.venue_id ? [card.venue_id] : []))
    );
    const nextLater =
      weeklyCards.length === 0 && laterCards.length > 0
        ? laterCards[0]
        : undefined;
    return {
      name,
      slug: placeSlug(name),
      href:
        (lang === "en" ? englishBarrioPaths.get(name) : undefined) ??
        barrioPaths.get(name)!,
      englishPage: lang === "en" && englishBarrioPaths.has(name),
      weeklyCount: weeklyCards.length,
      todayCount: todayCards.length,
      laterCount: laterCards.length,
      totalCount: weeklyCards.length + laterCards.length,
      venueCount: venueIds.size,
      topKinds: topEventKinds(primaryCards),
      nextDateLabel: nextLater
        ? formatInTimeZone(
            nextLater.starts_at,
            BA_TIMEZONE,
            lang === "es" ? "d 'de' MMM" : "MMM d",
            {
              locale: lang === "es" ? es : enUS,
            }
          )
        : null,
    };
  });
}

export type VenueIndexEntry = {
  id: string;
  slug: string;
  name: string;
  href: string;
  neighborhood: string | null;
  address: string | null;
  upcomingCount: number;
  todayCount: number;
  topKinds: EventKind[];
};

export function buildVenueIndexEntries(
  snapshot: DiscoverySnapshot,
  venues: DiscoveryVenue[]
): VenueIndexEntry[] {
  const byVenue = eventsByVenue(currentPlaceEvents(snapshot));
  const todayIds = new Set(
    selectHomeEvents(snapshot, "hoy").map((event) => event.id)
  );
  const entries: VenueIndexEntry[] = [];

  for (const [slug, venue] of venuesBySlug(venues)) {
    const rows = byVenue.get(venue.id);
    if (!rows?.length) continue;
    const cards = groupOccurrences(
      rows.map(({ details: _, ...event }) => event),
      snapshot.asOf
    );
    if (!cards.length) continue;
    const todayRows = rows.filter((row) => todayIds.has(row.id));
    const todayCards = todayRows.length
      ? groupOccurrences(
          todayRows.map(({ details: _, ...event }) => event),
          snapshot.asOf
        )
      : [];
    entries.push({
      id: venue.id,
      slug,
      name: formatDisplayVenueName(venue.name, venue.address) ?? venue.name,
      href: `/lugares/${slug}`,
      neighborhood: venue.neighborhood ?? null,
      address: getDistinctVenueAddress(venue.name, venue.address),
      upcomingCount: cards.length,
      todayCount: todayCards.length,
      topKinds: topEventKinds(cards),
    });
  }

  return entries.sort((a, b) => a.name.localeCompare(b.name, "es"));
}

export function selectFeaturedBarrios(
  entries: readonly BarrioIndexEntry[],
  limit = 6
): BarrioIndexEntry[] {
  return entries
    .filter((entry) => entry.weeklyCount > 0)
    .toSorted(
      (a, b) =>
        b.weeklyCount - a.weeklyCount ||
        b.todayCount - a.todayCount ||
        a.name.localeCompare(b.name, "es")
    )
    .slice(0, limit);
}

export function selectNearbyBarrioEvents(
  snapshot: DiscoverySnapshot,
  barrio: Neighborhood,
  excludeIds: ReadonlySet<string>,
  limit = 6
): {
  cards: HomeAgendaCardEvent[];
  details: AgendaListing[];
  allAdjacent: boolean;
} {
  const candidates = selectHomeEvents(snapshot, null).filter(
    (event) =>
      publicLocation(event) &&
      !excludeIds.has(event.id) &&
      event.venue_neighborhood !== barrio
  );
  const neighborSet = new Set<string>(ADJACENT_BARRIOS[barrio]);
  const adjacentRows = candidates.filter(
    (event) =>
      event.venue_neighborhood && neighborSet.has(event.venue_neighborhood)
  );
  const cityRows = candidates.filter(
    (event) =>
      !event.venue_neighborhood || !neighborSet.has(event.venue_neighborhood)
  );
  const adjacentCards = groupOccurrences(
    adjacentRows.map(({ details: _, ...row }) => row),
    snapshot.asOf
  );
  const cityCards = groupOccurrences(
    cityRows.map(({ details: _, ...row }) => row),
    snapshot.asOf
  );
  const shownAdjacent = adjacentCards.slice(0, limit);
  const shownCity =
    shownAdjacent.length < limit
      ? cityCards.slice(0, limit - shownAdjacent.length)
      : [];
  const cards = [...shownAdjacent, ...shownCity];
  const shownIds = new Set(cards.map((card) => card.id));
  const details = candidates.filter((event) => shownIds.has(event.id));
  return {
    cards,
    details,
    allAdjacent: shownAdjacent.length > 0 && shownCity.length === 0,
  };
}

export type RelatedEventAgenda = {
  scope: "barrio" | "nearby" | "city";
  barrio: Neighborhood | null;
  href: string;
  day: string;
  cards: HomeAgendaCardEvent[];
};

export function selectRelatedEventCards(
  snapshot: HomeAgenda,
  event: Pick<
    HomeAgendaEvent,
    | "id"
    | "name"
    | "venue_id"
    | "starts_at"
    | "location_hidden"
    | "location_tba"
    | "venue_neighborhood"
  >,
  limit = RELATED_EVENT_LIMIT
): RelatedEventAgenda | null {
  const currentTitle = normalizeText(event.name);
  const currentDay = homeDay(event.starts_at);
  const isSameShow = (item: HomeAgendaEvent) =>
    item.id === event.id ||
    (Boolean(event.venue_id) &&
      item.venue_id === event.venue_id &&
      normalizeText(item.name) === currentTitle &&
      homeDay(item.starts_at) === currentDay);

  const candidates = selectHomeEvents<
    HomeAgendaEvent & { details?: AgendaListing["details"] }
  >(snapshot, null)
    .filter((item) => publicLocation(item) && !isSameShow(item))
    .map(({ details: _, ...row }) => row);
  if (!candidates.length) return null;

  const publicBarrio =
    isPublicLocation(event) &&
    event.venue_neighborhood &&
    barrioPaths.has(event.venue_neighborhood)
      ? event.venue_neighborhood
      : null;

  if (!publicBarrio) {
    const cards = groupOccurrences(candidates, snapshot.asOf).slice(0, limit);
    if (!cards.length) return null;
    return {
      scope: "city",
      barrio: null,
      href: "/agenda/esta-semana",
      day: snapshot.window.day,
      cards,
    };
  }

  const sameBarrio = candidates.filter(
    (item) => item.venue_neighborhood === publicBarrio
  );
  const sameCards = groupOccurrences(sameBarrio, snapshot.asOf);
  const seenRowIds = new Set(sameBarrio.map((item) => item.id));

  const neighborSet = new Set<string>(ADJACENT_BARRIOS[publicBarrio]);
  const adjacentRows = candidates.filter(
    (item) =>
      item.venue_neighborhood &&
      neighborSet.has(item.venue_neighborhood) &&
      !seenRowIds.has(item.id)
  );
  const adjacentCards = groupOccurrences(adjacentRows, snapshot.asOf);
  for (const item of adjacentRows) seenRowIds.add(item.id);

  const cityRows = candidates.filter((item) => !seenRowIds.has(item.id));
  const cityCards = groupOccurrences(cityRows, snapshot.asOf);

  const combined = [...sameCards, ...adjacentCards, ...cityCards].slice(
    0,
    limit
  );
  if (!combined.length) return null;
  const allSameBarrio = combined.every(
    (card) => card.venue_neighborhood === publicBarrio
  );
  const allNearby = combined.every(
    (card) =>
      card.venue_neighborhood === publicBarrio ||
      (card.venue_neighborhood != null &&
        neighborSet.has(card.venue_neighborhood))
  );
  const scope = allSameBarrio ? "barrio" : allNearby ? "nearby" : "city";
  return {
    scope,
    barrio: publicBarrio,
    href: barrioPaths.get(publicBarrio) ?? "/agenda/esta-semana",
    day: snapshot.window.day,
    cards: combined,
  };
}

/**
 * Split a venue's upcoming schedule into "Esta semana" and "Próximas semanas"
 * before applying the display cap so a busy week never hides later occurrences.
 */
export function partitionVenueSections(
  cards: ReadonlyArray<HomeAgendaCardEvent>,
  weekEndIso: string,
  headings: { readonly week: string; readonly later: string },
  limit = 30
): Array<{
  heading?: string;
  cards: HomeAgendaCardEvent[];
}> {
  if (cards.length === 0) return [{ cards: [] }];
  const weekEndMs = Date.parse(weekEndIso);
  const thisWeek = cards.filter(
    (card) => Date.parse(card.starts_at) < weekEndMs
  );
  const later = cards.filter((card) => Date.parse(card.starts_at) >= weekEndMs);
  if (thisWeek.length > 0 && later.length > 0) {
    const laterSlots = Math.min(
      later.length,
      Math.max(Math.min(6, limit - 1), limit - thisWeek.length)
    );
    const weekSlots = Math.max(0, limit - laterSlots);
    return [
      { heading: headings.week, cards: thisWeek.slice(0, weekSlots) },
      { heading: headings.later, cards: later.slice(0, laterSlots) },
    ];
  }
  return [{ cards: cards.slice(0, limit) }];
}
