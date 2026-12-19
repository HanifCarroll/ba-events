import {
  agendaDisplayDay,
  selectHomeEvents,
} from "#features/events/lib/home-feed.ts";
import { readLatestCompletedVenueProfile } from "#shared/lib/background/store.server.ts";
import { getDiscoveryVenues } from "#shared/lib/db/client.server.ts";
import { currentRequestD1 } from "#shared/lib/db/request-bindings.server.ts";
import { error } from "#shared/lib/http/request-event.ts";
import {
  normalizeInstagramHandle,
  venueInstagramUrl,
} from "#shared/lib/utils/instagram.ts";
import { getSiteUrl } from "#shared/lib/utils/url.ts";

import { count, listDate, readDate, venueCount } from "../lib/agenda-pages.ts";
import copy from "../lib/place-copy.json";
import {
  barriosBySlug,
  barrioPaths,
  buildBarrioIndexEntries,
  buildVenueIndexEntries,
  currentPlaceEvents,
  englishBarrioPaths,
  eventsByVenue,
  rankBarrios,
  selectBarrio,
  selectFeaturedBarrios,
  selectNearbyBarrioEvents,
  venuesBySlug,
  type EnglishBarrioSlug,
} from "../lib/place-pages.ts";
import { toPublicVenueProfile } from "../lib/venue-profile-card.ts";
import {
  buildAgendaPage,
  cardsFor,
  setDiscoveryHeaders,
  type DiscoveryInfo,
} from "./agenda-page.server.ts";
import { readDiscoveryAgenda } from "./read-agenda.server.ts";

export async function loadBarrioPage(
  slug: string,
  setHeaders: (headers: Record<string, string>) => void,
  signedIn: boolean,
  lang: "es" | "en" = "es"
) {
  const barrio = barriosBySlug.get(slug);
  if (!barrio) error(404, "Barrio not found");
  const snapshot = await readDiscoveryAgenda();
  const { today, current, next } = selectBarrio(snapshot, barrio);
  const cards = cardsFor(current, snapshot.asOf);
  const todayCards = cardsFor(today, snapshot.asOf);
  const todayIds = new Set(today.map((event) => event.id));
  const weekCards = cardsFor(
    current.filter((event) => !todayIds.has(event.id)),
    snapshot.asOf
  );
  const other = rankBarrios(
    cardsFor(selectHomeEvents(snapshot, null), snapshot.asOf),
    barrio
  ).slice(0, 3);
  const links = new Intl.ListFormat(lang).format(
    other.map(
      (name) =>
        `[${name}](${(lang === "en" ? englishBarrioPaths.get(name) : undefined) ?? barrioPaths.get(name)})`
    )
  );
  const page =
    lang === "en" ? copy["/en/{barrio}"] : copy["/agenda/barrio/{slug}"];
  const emptyDescription =
    lang === "en"
      ? "Live music, independent theater, fairs, and free cultural events in {{barrio}}, Buenos Aires today and this week on BA Eventos."
      : "Agenda cultural en {{barrio}}, Buenos Aires: teatro, música en vivo, ferias y actividades gratis hoy y esta semana en BA Eventos.";
  const adjustedBase = !links
    ? {
        ...page,
        empty:
          lang === "en"
            ? page.empty.replace(
                "check what's on in {{other_barrios}}, or see",
                "see"
              )
            : page.empty.replace(
                "lo que hay en {{barrios_vecinos}}, o la",
                "la"
              ),
      }
    : page;
  const adjusted =
    cards.length === 0
      ? { ...adjustedBase, description: emptyDescription }
      : adjustedBase;
  const nearby =
    cards.length < 3
      ? selectNearbyBarrioEvents(
          snapshot,
          barrio,
          new Set(current.map((event) => event.id)),
          6
        )
      : { cards: [], details: [], allAdjacent: false };
  const nearbyCards = nearby.cards;
  const nearbyHeading = nearby.allAdjacent
    ? page.nearbyHeading.replace("{{barrio}}", barrio)
    : page.cityFallbackHeading;
  setDiscoveryHeaders(setHeaders, signedIn);
  const values =
    lang === "en"
      ? {
          barrio,
          today: listDate(snapshot.window.start, "en"),
          n_events: count(cards.length, "event"),
          n_venues: count(venueCount(cards), "venue"),
          last_day: listDate(Date.parse(snapshot.window.end) - 1, "en"),
          frase_hoy: todayCards.length
            ? `Today, ${listDate(snapshot.window.start, "en")}, BA Eventos lists ${count(todayCards.length, "event")} in ${barrio}.`
            : `Today, ${listDate(snapshot.window.start, "en")}, BA Eventos has no events listed in ${barrio}.`,
          other_barrios: links || undefined,
          next_date: next ? listDate(next.starts_at, "en") : undefined,
          updated_at: readDate(snapshot.asOf, "en"),
        }
      : {
          barrio,
          hoy: listDate(snapshot.window.start),
          n_eventos: count(cards.length, "evento"),
          n_lugares: count(venueCount(cards), "lugar", "lugares"),
          ultimo_dia: listDate(Date.parse(snapshot.window.end) - 1),
          frase_hoy: todayCards.length
            ? `Hoy, ${listDate(snapshot.window.start)}, BA Eventos tiene ${count(todayCards.length, "evento")} en ${barrio}.`
            : `Hoy, ${listDate(snapshot.window.start)}, BA Eventos no tiene eventos en ${barrio}.`,
          barrios_vecinos: links || undefined,
          proxima_fecha: next ? listDate(next.starts_at) : undefined,
          fecha_actualizacion: readDate(snapshot.asOf),
        };
  return buildAgendaPage({
    path: lang === "en" ? `/en/${slug}` : `/agenda/barrio/${slug}`,
    lang,
    snapshot,
    copy: adjusted,
    current,
    later: [],
    extraDetails: nearby.details,
    values,
    sections: [
      {
        heading: page.todayHeading.replace("{{barrio}}", barrio),
        cards: todayCards,
      },
      {
        heading: page.weekHeading.replace("{{barrio}}", barrio),
        cards: weekCards,
      },
      ...(nearbyCards.length
        ? [{ heading: nearbyHeading, cards: nearbyCards }]
        : []),
    ].filter((section) => section.cards.length),
  });
}

export function loadEnglishBarrioPage(
  slug: EnglishBarrioSlug,
  setHeaders: (headers: Record<string, string>) => void,
  signedIn: boolean
) {
  return loadBarrioPage(slug, setHeaders, signedIn, "en");
}

function publicWeb(value: string | null): URL | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username &&
      !url.password
      ? url
      : null;
  } catch {
    return null;
  }
}

async function loadPublicVenueProfile(venueId: string) {
  try {
    const db = currentRequestD1();
    if (!db) return null;
    return toPublicVenueProfile(
      await readLatestCompletedVenueProfile(db, venueId)
    );
  } catch {
    return null;
  }
}

export async function loadVenuePage(
  slug: string,
  setHeaders: (headers: Record<string, string>) => void,
  signedIn: boolean
) {
  const [snapshot, venues] = await Promise.all([
    readDiscoveryAgenda(),
    getDiscoveryVenues(),
  ]);
  const venue = venuesBySlug(venues).get(slug);
  if (!venue) error(404, "No encontramos ese lugar.");
  const current =
    eventsByVenue(currentPlaceEvents(snapshot)).get(venue.id) ?? [];
  const venueProfile = await loadPublicVenueProfile(venue.id);
  const page = copy["/lugares/{slug}"];
  const cards = cardsFor(current, snapshot.asOf);
  const first = cards[0];
  const firstDay = first
    ? agendaDisplayDay(first, snapshot.window.day) === snapshot.window.day
      ? snapshot.window.start
      : first.starts_at
    : undefined;
  const address = venue.address?.trim();
  const barrio = venue.neighborhood ?? undefined;
  const site = publicWeb(venue.website);
  const handle = normalizeInstagramHandle(venue.instagram_handle);
  const instagramHref = venueInstagramUrl(handle);
  const info: DiscoveryInfo[] = [
    ...(address ? [{ label: "Dirección", value: address }] : []),
    ...(barrio
      ? [{ label: "Barrio", value: barrio, href: barrioPaths.get(barrio) }]
      : []),
    ...(handle && instagramHref
      ? [
          {
            label: "Instagram",
            value: `@${handle}`,
            href: instagramHref,
          },
        ]
      : []),
    ...(site
      ? [{ label: "Sitio web", value: site.hostname, href: site.href }]
      : []),
  ];

  const isPaused = cards.length === 0;
  const fallback = isPaused
    ? barrio && barrioPaths.has(barrio)
      ? selectNearbyBarrioEvents(snapshot, barrio, new Set(), 6)
      : {
          cards: cardsFor(
            selectHomeEvents(snapshot, null),
            snapshot.asOf
          ).slice(0, 6),
          details: selectHomeEvents(snapshot, null).slice(0, 6),
          allAdjacent: false,
        }
    : null;
  const fallbackHeading =
    fallback && fallback.allAdjacent && barrio
      ? page.nearbyHeading.replace("{{barrio}}", barrio)
      : page.cityFallbackHeading;

  const baseCopy = barrio
    ? page
    : {
        ...page,
        description: page.description.replace(", {{barrio}}", ""),
        intro: page.intro.replace(", en {{barrio}}", ""),
        empty: page.empty.replace(", en {{barrio}}", ""),
      };
  const resolvedCopy = isPaused
    ? {
        ...baseCopy,
        faq: baseCopy.faq.map((item, idx) =>
          idx === 0
            ? {
                ...item,
                answer:
                  "Hoy, {{hoy}}, BA Eventos no tiene eventos próximos cargados para {{venue}}. Cuando la sala publique nuevas fechas, aparecerán en BA Eventos.",
              }
            : item
        ),
      }
    : baseCopy;

  setDiscoveryHeaders(setHeaders, signedIn);
  return buildAgendaPage({
    path: `/lugares/${slug}`,
    lang: "es",
    snapshot,
    current,
    later: [],
    extraDetails: fallback?.details ?? [],
    copy: resolvedCopy,
    values: {
      venue: venue.name,
      direccion: address || undefined,
      barrio,
      hoy: listDate(snapshot.window.start),
      n_proximos: cards.length ? count(cards.length, "evento") : undefined,
      proxima_fecha: firstDay ? listDate(firstDay) : undefined,
      fecha_actualizacion: readDate(snapshot.asOf),
    },
    sections: isPaused
      ? fallback?.cards.length
        ? [{ heading: fallbackHeading, cards: fallback.cards }]
        : []
      : [{ cards: cards.slice(0, 30) }],
    info,
    venueProfile,
    venueSchema: {
      name: venue.name,
      path: `/lugares/${slug}`,
      address: address || undefined,
      neighborhood: barrio,
      instagramHandle: handle || undefined,
      website: site?.href,
    },
  });
}

export async function loadBarrioIndex(
  setHeaders: (headers: Record<string, string>) => void,
  signedIn: boolean,
  lang: "es" | "en" = "es"
) {
  const snapshot = await readDiscoveryAgenda();
  const path = lang === "en" ? "/en/neighborhoods" : "/agenda/barrios";
  const barrios = buildBarrioIndexEntries(snapshot, lang);
  const featured = selectFeaturedBarrios(barrios, 6);
  const activeWeeklyCount = barrios.filter(
    (entry) => entry.weeklyCount > 0
  ).length;
  const laterOnlyCount = barrios.filter(
    (entry) => entry.weeklyCount === 0 && entry.laterCount > 0
  ).length;
  const activeUpcomingCount = activeWeeklyCount + laterOnlyCount;
  const weeklyEventTotal = barrios.reduce(
    (total, entry) => total + entry.weeklyCount,
    0
  );

  const intro =
    lang === "en"
      ? activeWeeklyCount > 0
        ? `${count(weeklyEventTotal, "event")} across ${count(activeWeeklyCount, "neighborhood")} this week${laterOnlyCount > 0 ? `, plus ${count(laterOnlyCount, "more neighborhood")} with upcoming dates` : ""}.`
        : activeUpcomingCount > 0
          ? `${count(activeUpcomingCount, "neighborhood")} with upcoming cultural events in Buenos Aires.`
          : "Browse all 48 Buenos Aires neighborhoods or check this week’s citywide listings."
      : activeWeeklyCount > 0
        ? `${count(weeklyEventTotal, "evento")} en ${count(activeWeeklyCount, "barrio")} esta semana${laterOnlyCount > 0 ? `, y ${count(laterOnlyCount, "barrio más", "barrios más")} con próximas fechas` : ""}.`
        : activeUpcomingCount > 0
          ? `${count(activeUpcomingCount, "barrio")} con próximos eventos culturales en Buenos Aires.`
          : "Explorá los 48 barrios de Buenos Aires o mirá la agenda de esta semana.";

  setDiscoveryHeaders(setHeaders, signedIn);
  return {
    lang,
    path,
    canonical: getSiteUrl() + path,
    title:
      lang === "en"
        ? "Buenos Aires events by neighborhood | BA Eventos"
        : "Agenda por barrio en Buenos Aires | BA Eventos",
    heading:
      lang === "en"
        ? "Cultural events by neighborhood in Buenos Aires"
        : "Agenda por barrio en Buenos Aires",
    description:
      lang === "en"
        ? "Browse upcoming independent theater, live music, fairs, and exhibitions across all 48 Buenos Aires neighborhoods."
        : "Encontrá próximos eventos culturales en los 48 barrios de Buenos Aires, ordenados alfabéticamente y con mapa interactivo.",
    updated:
      lang === "en"
        ? `Updated ${readDate(snapshot.asOf, "en")}`
        : `Actualizado el ${readDate(snapshot.asOf)}`,
    intro,
    barrios,
    featured,
    activeWeeklyCount,
    activeUpcomingCount,
    weeklyEventTotal,
  };
}

export type BarrioIndexData = Awaited<ReturnType<typeof loadBarrioIndex>>;

export async function loadVenueIndex(
  setHeaders: (headers: Record<string, string>) => void,
  signedIn: boolean,
  lang: "es" | "en" = "es"
) {
  const [snapshot, allVenues] = await Promise.all([
    readDiscoveryAgenda(),
    getDiscoveryVenues(),
  ]);
  const path = lang === "en" ? "/en/venues" : "/lugares";
  const venues = buildVenueIndexEntries(snapshot, allVenues);
  const totalEvents = venues.reduce(
    (sum, entry) => sum + entry.upcomingCount,
    0
  );
  const barrioCount = new Set(
    venues.flatMap((entry) => (entry.neighborhood ? [entry.neighborhood] : []))
  ).size;

  const intro =
    lang === "en"
      ? venues.length > 0
        ? `Today, ${listDate(snapshot.window.start, "en")}, BA Eventos tracks ${count(venues.length, "active venue")} with ${count(totalEvents, "upcoming event")} across ${count(barrioCount, "Buenos Aires neighborhood")}. Each venue page shows schedules, address, and direct links in Spanish.`
        : "Browse independent theaters, jazz clubs, cultural centers, and live music rooms across Buenos Aires on BA Eventos."
      : venues.length > 0
        ? `Hoy, ${listDate(snapshot.window.start)}, BA Eventos reúne ${count(venues.length, "sala y espacio activo", "salas y espacios activos")} con ${count(totalEvents, "evento próximo", "eventos próximos")} en ${count(barrioCount, "barrio")} de Buenos Aires.`
        : "Explorá salas de teatro independiente, clubes de música, galerías y centros culturales de Buenos Aires en BA Eventos.";

  setDiscoveryHeaders(setHeaders, signedIn);
  return {
    lang,
    path,
    canonical: getSiteUrl() + path,
    title:
      lang === "en"
        ? "Buenos Aires cultural venues & clubs | BA Eventos"
        : "Salas y centros culturales de Buenos Aires | BA Eventos",
    heading:
      lang === "en"
        ? "Cultural venues and clubs in Buenos Aires"
        : "Salas y centros culturales de Buenos Aires",
    description:
      lang === "en"
        ? "Browse independent theaters, jazz clubs, cultural centers, and live music venues across Buenos Aires with live schedules."
        : "Explorá salas de teatro independiente, clubes de música, galerías y centros culturales de Buenos Aires con agenda actualizada.",
    updated:
      lang === "en"
        ? `Updated ${readDate(snapshot.asOf, "en")}`
        : `Actualizado el ${readDate(snapshot.asOf)}`,
    intro,
    venues,
    totalEvents,
    barrioCount,
  };
}

export type VenueIndexData = Awaited<ReturnType<typeof loadVenueIndex>>;
