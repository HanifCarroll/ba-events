import { expect, it } from "vitest";

import { homeWindow } from "#features/events/lib/home-feed.ts";
import type { AgendaListing } from "#shared/lib/db/event-reads-d1.server.ts";
import { NEIGHBORHOODS } from "#shared/lib/types.ts";

import { agendaEvent } from "../../../../tests/support/home-agenda.ts";
import {
  BARRIO_MAP_LABELS,
  BARRIO_MAP_PATHS,
  BARRIO_MAP_VIEWBOX,
} from "./barrio-map-paths.ts";
import {
  ADJACENT_BARRIOS,
  barriosBySlug,
  buildBarrioIndexEntries,
  buildVenueIndexEntries,
  currentPlaceEvents,
  englishBarrioSlugs,
  eventsForBarrioIndex,
  partitionVenueSections,
  placeSlug,
  rankBarrios,
  selectBarrio,
  selectFeaturedBarrios,
  selectNearbyBarrioEvents,
  selectRelatedEventCards,
  venuesBySlug,
  type DiscoveryVenue,
} from "./place-pages.ts";

const venue = (
  id: string,
  name: string,
  created_at: string
): DiscoveryVenue => ({
  id,
  name,
  created_at,
  address: null,
  neighborhood: "Villa Crespo",
  website: null,
  instagram_handle: null,
});

it("generates stable readable barrio slugs, including accents", () => {
  expect(placeSlug("  VILLA CRESPO  ")).toBe("villa-crespo");
  expect(barriosBySlug.get("villa-ortuzar")).toBe("Villa Ortúzar");
  expect(barriosBySlug.size).toBe(48);
});

it("assigns the oldest same-name venue the plain slug and gives later records an immutable suffix", () => {
  const a = venue(
    "11111111-1111-4111-8111-111111111111",
    "La Tangente",
    "2025-01-01"
  );
  const b = venue(
    "22222222-2222-4222-8222-222222222222",
    "La Tángente!",
    "2026-01-01"
  );
  const c = venue(
    "33333333-3333-4333-8333-333333333333",
    "La Tangente",
    "2026-07-01"
  );
  for (const rows of [
    [a, b],
    [b, a],
    [c, b, a],
  ]) {
    const slugs = venuesBySlug(rows);
    expect(slugs.get("la-tangente")).toBe(a);
    expect(slugs.get("la-tangente--22222222-2222-4222-8222-222222222222")).toBe(
      b
    );
  }
});

const now = new Date("2026-11-27T15:00:00.000Z");
const snapshot = (events: AgendaListing[]) => ({
  asOf: +now,
  window: homeWindow(now),
  events,
});
const event = (
  id: string,
  starts_at: string,
  details: Partial<AgendaListing> = {}
): AgendaListing => ({
  ...agendaEvent(id, starts_at, {
    venue_neighborhood: "Almagro",
    venue_id: `venue-${id}`,
  }),
  details: {
    source: "luma",
    updated_at: starts_at,
    ticket_url: null,
    description_es: null,
  },
  ...details,
});

it("selects a barrio by confirmed venue neighborhood and uses local midnight for today and the seven-day window", () => {
  const rows = [
    event("last-today", "2026-11-28T02:59:59.999Z"),
    event("first-tomorrow", "2026-11-28T03:00:00.000Z"),
    event("last-this-week", "2026-12-04T02:59:59.999Z"),
    event("first-next-week", "2026-12-04T03:00:00.000Z"),
    event("hidden", "2026-11-27T20:00:00.000Z", { location_hidden: true }),
    event("location-tba", "2026-11-27T20:00:00.000Z", { location_tba: true }),
    event("other-barrio", "2026-11-27T20:00:00.000Z", {
      venue_neighborhood: "Palermo",
    }),
    event("unknown-barrio", "2026-11-27T20:00:00.000Z", {
      venue_neighborhood: null,
    }),
    event("ended", "2026-11-27T13:00:00.000Z", {
      ends_at: "2026-11-27T14:00:00.000Z",
    }),
  ];
  const { today, current, next } = selectBarrio(snapshot(rows), "Almagro");
  expect(today.map((event) => event.id)).toEqual(["last-today"]);
  expect(current.map((event) => event.id)).toEqual([
    "last-today",
    "first-tomorrow",
    "last-this-week",
  ]);
  expect(next?.id).toBe("first-next-week");
});

it("ranks other barrios by weekly card count, breaking ties alphabetically and omitting the current barrio", () => {
  const starts = "2026-11-27T20:00:00.000Z";
  const rows = [
    event("palermo", starts, { venue_neighborhood: "Palermo" }),
    event("local", starts),
    event("villa-1", starts, { venue_neighborhood: "Villa Crespo" }),
    event("boedo", starts, { venue_neighborhood: "Boedo" }),
    event("villa-2", starts, { venue_neighborhood: "Villa Crespo" }),
    event("private", starts, {
      venue_neighborhood: "Palermo",
      location_hidden: true,
    }),
  ];
  expect(rankBarrios(rows, "Almagro")).toEqual([
    "Villa Crespo",
    "Boedo",
    "Palermo",
  ]);
});

it("shows date-only and running events in places but excludes ended or unconfirmed events and venues without a barrio from the index", () => {
  const rows = [
    event("tba-with-doors", "2026-11-27T03:00:00.000Z", {
      time_tba: true,
      doors_at: "2026-11-28T00:00:00.000Z",
    }),
    event("running", "2026-11-27T13:00:00.000Z", {
      ends_at: "2026-11-27T21:00:00.000Z",
      venue_neighborhood: "Palermo",
    }),
    event("ended", "2026-11-27T13:00:00.000Z", {
      ends_at: "2026-11-27T14:00:00.000Z",
      venue_neighborhood: "Recoleta",
    }),
    event("venue-outside-index", "2026-11-27T21:00:00.000Z", {
      venue_neighborhood: null,
    }),
    event("venue-hidden", "2026-11-27T21:00:00.000Z", {
      venue_neighborhood: "Boedo",
      location_hidden: true,
    }),
    event("venue-tba", "2026-11-27T21:00:00.000Z", {
      venue_neighborhood: "Caballito",
      location_tba: true,
    }),
  ];
  expect(currentPlaceEvents(snapshot(rows)).map((event) => event.id)).toEqual([
    "tba-with-doors",
    "running",
    "venue-outside-index",
  ]);
  expect(rankBarrios(eventsForBarrioIndex(snapshot(rows)))).toEqual([
    "Almagro",
    "Palermo",
  ]);
});

it("defines valid symmetric adjacent barrios for all 48 CABA neighborhoods", () => {
  expect(Object.keys(ADJACENT_BARRIOS)).toHaveLength(48);
  const valid = new Set(NEIGHBORHOODS);
  for (const barrio of NEIGHBORHOODS) {
    const neighbors = ADJACENT_BARRIOS[barrio];
    expect(neighbors.length).toBeGreaterThan(0);
    expect(new Set(neighbors).size).toBe(neighbors.length);
    for (const neighbor of neighbors) {
      expect(valid.has(neighbor)).toBe(true);
      expect(neighbor).not.toBe(barrio);
      expect(ADJACENT_BARRIOS[neighbor]).toContain(barrio);
    }
  }
  // Known official GCBA polygon borders and non-borders.
  expect(ADJACENT_BARRIOS["Agronomía"]).toContain("Villa Devoto");
  expect(ADJACENT_BARRIOS["Parque Avellaneda"]).toContain("Villa Soldati");
  expect(ADJACENT_BARRIOS["Agronomía"]).not.toContain("Villa Ortúzar");
  expect(ADJACENT_BARRIOS["Caballito"]).not.toContain("La Paternal");
  // Point-touch corners and sub-50m borders stay excluded.
  expect(ADJACENT_BARRIOS["Agronomía"]).not.toContain("Villa Urquiza");
  expect(ADJACENT_BARRIOS["Balvanera"]).not.toContain("Boedo");
  expect(ADJACENT_BARRIOS["Villa Crespo"]).not.toContain("Villa General Mitre");
});

it("keeps adjacent barrio cards ahead of earlier citywide events when filling up to limit", () => {
  const early = "2026-11-27T20:00:00.000Z";
  const later = "2026-12-01T20:00:00.000Z";
  const rows = [
    event("nunez-1", early, { venue_neighborhood: "Núñez" }),
    event("belgrano-late", later, { venue_neighborhood: "Belgrano" }),
    ...Array.from({ length: 7 }, (_, i) =>
      event(`santelmo-${i}`, early, {
        name: `Show ${i}`,
        venue_neighborhood: "San Telmo",
      })
    ),
    event("hidden-belgrano", early, {
      venue_neighborhood: "Belgrano",
      location_hidden: true,
    }),
  ];
  const nearby = selectNearbyBarrioEvents(
    snapshot(rows),
    "Núñez",
    new Set(["nunez-1"]),
    6
  );
  expect(nearby.allAdjacent).toBe(false);
  expect(nearby.cards).toHaveLength(6);
  expect(nearby.cards[0].id).toBe("belgrano-late");
  expect(nearby.details).toHaveLength(6);

  const onlyAdj = selectNearbyBarrioEvents(
    snapshot([rows[0], rows[1]]),
    "Núñez",
    new Set(["nunez-1"]),
    6
  );
  expect(onlyAdj.allAdjacent).toBe(true);
  expect(onlyAdj.cards.map((c) => c.id)).toEqual(["belgrano-late"]);
});

it("deduplicates multi-slot shows, labels mixed strips truthfully, and never leaks hidden venue barrios", () => {
  const starts = "2026-11-27T20:00:00.000Z";
  const laterSlot = "2026-11-27T22:00:00.000Z";
  const rows = [
    event("current", starts, {
      name: "Obra Actual",
      venue_id: "v1",
      venue_neighborhood: "Núñez",
    }),
    event("current-slot-2", laterSlot, {
      name: "Obra Actual",
      venue_id: "v1",
      venue_neighborhood: "Núñez",
    }),
    event("show-a-1", starts, {
      name: "Show Repetido",
      venue_id: "v2",
      venue_neighborhood: "Núñez",
    }),
    event("show-a-2", laterSlot, {
      name: "Show Repetido",
      venue_id: "v2",
      venue_neighborhood: "Núñez",
    }),
    event("neighbor-barrio", starts, {
      name: "Vecino",
      venue_id: "v3",
      venue_neighborhood: "Belgrano",
    }),
    event("far-barrio", starts, {
      name: "Lejano",
      venue_id: "v4",
      venue_neighborhood: "San Telmo",
    }),
  ];
  const rel = selectRelatedEventCards(
    snapshot(rows),
    {
      id: "current",
      name: "Obra Actual",
      venue_id: "v1",
      starts_at: starts,
      location_hidden: false,
      location_tba: false,
      venue_neighborhood: "Núñez",
    },
    4
  );
  // Mixed with a San Telmo card -> truthful citywide heading, not "Próximos eventos en Núñez".
  expect(rel?.scope).toBe("city");
  expect(rel?.cards.map((c) => c.id)).toEqual([
    "show-a-1",
    "neighbor-barrio",
    "far-barrio",
  ]);

  const nearbyOnly = selectRelatedEventCards(
    snapshot(rows.slice(0, 5)),
    {
      id: "current",
      name: "Obra Actual",
      venue_id: "v1",
      starts_at: starts,
      location_hidden: false,
      location_tba: false,
      venue_neighborhood: "Núñez",
    },
    4
  );
  expect(nearbyOnly?.scope).toBe("nearby");

  const sameOnly = selectRelatedEventCards(
    snapshot(rows.slice(0, 4)),
    {
      id: "current",
      name: "Obra Actual",
      venue_id: "v1",
      starts_at: starts,
      location_hidden: false,
      location_tba: false,
      venue_neighborhood: "Núñez",
    },
    4
  );
  expect(sameOnly?.scope).toBe("barrio");

  const hiddenRel = selectRelatedEventCards(
    snapshot(rows),
    {
      id: "current",
      name: "Obra Actual",
      venue_id: "v1",
      starts_at: starts,
      location_hidden: true,
      location_tba: false,
      venue_neighborhood: "Núñez",
    },
    4
  );
  expect(hiddenRel?.scope).toBe("city");
  expect(hiddenRel?.barrio).toBeNull();
  expect(hiddenRel?.href).toBe("/agenda/esta-semana");
});

it("uses Buenos Aires day when excluding same-evening slots and keeping next-day performances", () => {
  // 20:00 BA (23:00Z) and 22:00 BA (01:00Z next UTC day) are the same BA evening (2026-11-27);
  // 20:00 BA the following day (2026-11-28T23:00Z) is a different BA day and must stay eligible.
  const ba20 = "2026-11-27T23:00:00.000Z";
  const ba22 = "2026-11-28T01:00:00.000Z";
  const nextDayBa20 = "2026-11-28T23:00:00.000Z";
  const rows = [
    event("slot-20", ba20, {
      name: "Obra Nocturna",
      venue_id: "v1",
      venue_neighborhood: "Palermo",
    }),
    event("slot-22", ba22, {
      name: "Obra Nocturna",
      venue_id: "v1",
      venue_neighborhood: "Palermo",
    }),
    event("next-day", nextDayBa20, {
      name: "Obra Nocturna",
      venue_id: "v1",
      venue_neighborhood: "Palermo",
    }),
  ];

  const from20 = selectRelatedEventCards(
    snapshot(rows),
    {
      id: "slot-20",
      name: "Obra Nocturna",
      venue_id: "v1",
      starts_at: ba20,
      location_hidden: false,
      location_tba: false,
      venue_neighborhood: "Palermo",
    },
    4
  );
  expect(from20?.cards.map((c) => c.id)).toEqual(["next-day"]);

  const from22 = selectRelatedEventCards(
    snapshot(rows),
    {
      id: "slot-22",
      name: "Obra Nocturna",
      venue_id: "v1",
      starts_at: ba22,
      location_hidden: false,
      location_tba: false,
      venue_neighborhood: "Palermo",
    },
    4
  );
  expect(from22?.cards.map((c) => c.id)).toEqual(["next-day"]);
});

it("provides closed SVG paths and interior points for all 48 CABA neighborhoods", () => {
  expect(BARRIO_MAP_VIEWBOX).toMatch(/^0 0 \d+(\.\d+)? \d+(\.\d+)?$/);
  expect(Object.keys(BARRIO_MAP_PATHS)).toHaveLength(48);
  const valid = new Set(NEIGHBORHOODS);
  for (const label of BARRIO_MAP_LABELS) {
    expect(valid.has(label)).toBe(true);
  }
  for (const barrio of NEIGHBORHOODS) {
    const shape = BARRIO_MAP_PATHS[barrio];
    expect(shape).toBeDefined();
    expect(shape.d).toMatch(/^(?:M[\d.,L-]+Z)+$/);
    expect(shape.x).toBeGreaterThan(0);
    expect(shape.y).toBeGreaterThan(0);
  }
});

it("builds alphabetical barrio directory entries with weekly, today, later, and English link metadata", () => {
  const today = "2026-11-27T20:00:00.000Z";
  const thisWeek = "2026-11-30T22:00:00.000Z";
  const nextMonth = "2026-12-10T22:00:00.000Z";
  const rows = [
    event("p1", today, {
      venue_id: "v-p1",
      venue_neighborhood: "Palermo",
      event_kind: "music",
    }),
    event("p2", thisWeek, {
      venue_id: "v-p2",
      venue_neighborhood: "Palermo",
      event_kind: "theater",
    }),
    event("p3", thisWeek, {
      venue_id: "v-p1",
      venue_neighborhood: "Palermo",
      event_kind: "music",
    }),
    event("a1", today, {
      venue_id: "v-a1",
      venue_neighborhood: "Almagro",
      event_kind: "jazz" as never,
    }),
    event("f1", nextMonth, {
      venue_id: "v-f1",
      venue_neighborhood: "Flores",
      event_kind: "fair",
    }),
    event("hidden-boedo", today, {
      venue_id: "v-b1",
      venue_neighborhood: "Boedo",
      location_hidden: true,
    }),
  ];

  const esEntries = buildBarrioIndexEntries(snapshot(rows), "es");
  expect(esEntries).toHaveLength(48);
  expect(esEntries.map((e) => e.name)).toEqual(
    [...NEIGHBORHOODS].sort((a, b) => a.localeCompare(b, "es"))
  );

  const palermoEs = esEntries.find((e) => e.name === "Palermo")!;
  expect(palermoEs).toMatchObject({
    slug: "palermo",
    href: "/agenda/barrio/palermo",
    englishPage: false,
    weeklyCount: 3,
    todayCount: 1,
    laterCount: 0,
    totalCount: 3,
    venueCount: 2,
    topKinds: ["music", "theater"],
    nextDateLabel: null,
  });

  const floresEs = esEntries.find((e) => e.name === "Flores")!;
  expect(floresEs).toMatchObject({
    weeklyCount: 0,
    todayCount: 0,
    laterCount: 1,
    totalCount: 1,
    venueCount: 1,
    topKinds: ["fair"],
    nextDateLabel: "10 de dic",
  });

  const boedoEs = esEntries.find((e) => e.name === "Boedo")!;
  expect(boedoEs).toMatchObject({
    weeklyCount: 0,
    todayCount: 0,
    laterCount: 0,
    totalCount: 0,
    venueCount: 0,
  });

  const enEntries = buildBarrioIndexEntries(snapshot(rows), "en");
  expect(enEntries.find((e) => e.name === "Palermo")).toMatchObject({
    href: "/en/palermo",
    englishPage: true,
  });
  expect(enEntries.find((e) => e.name === "Almagro")).toMatchObject({
    href: "/agenda/barrio/almagro",
    englishPage: false,
  });
  expect(enEntries.find((e) => e.name === "Flores")?.nextDateLabel).toBe(
    "Dec 10"
  );

  const featured = selectFeaturedBarrios(esEntries, 6);
  expect(featured.map((e) => e.name)).toEqual(["Palermo", "Almagro"]);
});

it("builds alphabetical active venue index entries and supports all 6 English barrios", () => {
  expect(englishBarrioSlugs).toEqual([
    "palermo",
    "recoleta",
    "san-telmo",
    "villa-crespo",
    "la-boca",
    "puerto-madero",
  ]);
  const today = "2026-11-27T20:00:00.000Z";
  const rows = [
    event("e1", today, {
      venue_id: "v-1",
      venue_neighborhood: "Villa Crespo",
      event_kind: "music",
    }),
  ];
  const entries = buildVenueIndexEntries(snapshot(rows), [
    venue("v-1", "La Tangente", "2025-01-01"),
    venue("v-2", "Sala Pausa", "2025-02-01"),
  ]);
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({
    slug: "la-tangente",
    name: "La Tangente",
    href: "/lugares/la-tangente",
    upcomingCount: 1,
    todayCount: 1,
    topKinds: ["music"],
  });
});

it("partitions venue sections before applying the 30-card cap and preserves week boundaries", () => {
  const weekEndIso = "2026-12-04T03:00:00.000Z";
  const headings = { week: "Esta semana", later: "Próximas semanas" };
  const makeCard = (id: string, starts_at: string) =>
    agendaEvent(id, starts_at, { ends_at: null, venue_name: "Sala Demo" });

  // 30 current-week cards + 1 later card must keep both sections visible within the 30-card cap.
  const busyWeek = Array.from({ length: 30 }, (_, index) =>
    makeCard(`w-${index}`, "2026-11-28T23:00:00.000Z")
  );
  const boundaryLater = makeCard("later-boundary", weekEndIso);
  const busySections = partitionVenueSections(
    [...busyWeek, boundaryLater],
    weekEndIso,
    headings
  );
  expect(busySections).toHaveLength(2);
  expect(busySections[0]?.heading).toBe("Esta semana");
  expect(busySections[0]?.cards).toHaveLength(29);
  expect(busySections[1]?.heading).toBe("Próximas semanas");
  expect(busySections[1]?.cards.map((card) => card.id)).toEqual([
    "later-boundary",
  ]);

  // Single-window cases keep one unheaded section.
  const onlyWeek = partitionVenueSections(
    busyWeek.slice(0, 3),
    weekEndIso,
    headings
  );
  expect(onlyWeek).toHaveLength(1);
  expect(onlyWeek[0]?.heading).toBeUndefined();
  expect(onlyWeek[0]?.cards).toHaveLength(3);

  const onlyLater = partitionVenueSections(
    [boundaryLater],
    weekEndIso,
    headings
  );
  expect(onlyLater).toHaveLength(1);
  expect(onlyLater[0]?.heading).toBeUndefined();
  expect(onlyLater[0]?.cards).toHaveLength(1);

  const empty = partitionVenueSections([], weekEndIso, headings);
  expect(empty).toEqual([{ cards: [] }]);
});
