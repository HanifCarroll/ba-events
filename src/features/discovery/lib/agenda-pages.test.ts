import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import { homeWindow } from "#features/events/lib/home-feed.ts";
import type { AgendaListing } from "#shared/lib/db/event-reads-d1.server.ts";
import { eventFacetsSchema } from "#shared/lib/search-facets.ts";

import {
  agendaCopyValues,
  agendaPages,
  lastmod,
  selectAgendaPage,
} from "./agenda-pages.ts";
import { fillCopy } from "./copy.ts";
import { discoveryAlternate } from "./discovery-links.ts";

function listing(
  id: string,
  starts_at: string,
  extras: Partial<AgendaListing> = {}
): AgendaListing {
  return {
    id,
    name: id,
    starts_at,
    ends_at: null,
    is_all_day: false,
    time_tba: false,
    image_url: "https://example.test/image.png",
    image_width: null,
    image_height: null,
    venue_id: null,
    venue_name: null,
    venue_neighborhood: null,
    price: 1000,
    is_free: false,
    payWhatYouCan: false,
    location_tba: false,
    location_hidden: false,
    music: false,
    sourceUrl: null,
    details: {
      source: "luma",
      updated_at: starts_at,
      description_es: null,
      ticket_url: null,
    },
    ...extras,
  };
}

const friday = listing("friday", "2026-11-27T03:00:00.000Z", {
  ends_at: "2026-11-27T10:00:00.000Z",
});
const thursday = listing("thursday", "2026-11-27T02:30:00.000Z", {
  ends_at: "2026-11-27T03:00:00.000Z",
});
const sunday = listing("sunday", "2026-11-30T02:59:59.999Z", { price: 0 });
const monday = listing("monday", "2026-11-30T03:00:00.000Z", {
  is_free: true,
  payWhatYouCan: true,
});
const nextWeek = listing("next-week", "2026-12-04T03:00:00.000Z");
const events = [thursday, friday, sunday, monday, nextWeek];

function fixture(value: string) {
  const date = new Date(value);
  return { window: homeWindow(date), asOf: +date, events };
}

function select(path: string, date = "2026-11-27T03:00:00.000Z") {
  return selectAgendaPage(fixture(date), agendaPages[path]);
}

const ids = (rows: AgendaListing[]) => rows.map((row) => row.id);

describe("public date agendas", () => {
  it("switches Hoy at Buenos Aires midnight and excludes an event exactly at its end", () => {
    expect(
      ids(select("/agenda/hoy", "2026-11-27T02:59:59.999Z").current)
    ).toEqual(["thursday"]);
    expect(ids(select("/agenda/hoy").current)).toEqual(["friday"]);
  });

  it("includes Friday through Sunday, then starts the coming weekend on Monday in Buenos Aires", () => {
    expect(ids(select("/agenda/fin-de-semana").current)).toEqual([
      "friday",
      "sunday",
    ]);
    expect(
      ids(select("/agenda/fin-de-semana", "2026-11-29T03:00:00.000Z").current)
    ).toEqual(["sunday"]);
    expect(
      ids(select("/agenda/fin-de-semana", "2026-11-30T03:00:00.000Z").current)
    ).toEqual(["next-week"]);
  });

  it("stops this week at local midnight on day seven", () => {
    const selection = select("/agenda/esta-semana");
    expect(ids(selection.current)).toEqual(["friday", "sunday", "monday"]);
    expect(selection.next?.id).toBe("next-week");
    expect(lastmod(selection.current)).toBe(monday.details.updated_at);
  });

  it("counts zero-price events as free unless they are pay-what-you-can", () => {
    expect(ids(select("/agenda/gratis").current)).toEqual(["sunday"]);
  });

  it("selects the same event IDs in the English and Spanish agendas", () => {
    expect(ids(select("/en/things-to-do-today").current)).toEqual(
      ids(select("/agenda/hoy").current)
    );
    expect(ids(select("/en/free-events-this-week").current)).toEqual(
      ids(select("/agenda/gratis").current)
    );
    expect(ids(select("/en/things-to-do-this-weekend").current)).toEqual(
      ids(select("/agenda/fin-de-semana").current)
    );
    expect(ids(select("/en/this-week").current)).toEqual(
      ids(select("/agenda/esta-semana").current)
    );
  });

  it("pairs Spanish and English discovery alternates symmetrically", () => {
    for (const [esPath, enPath] of [
      ["/agenda/hoy", "/en/things-to-do-today"],
      ["/agenda/fin-de-semana", "/en/things-to-do-this-weekend"],
      ["/agenda/esta-semana", "/en/this-week"],
      ["/agenda/gratis", "/en/free-events-this-week"],
      ["/agenda/barrios", "/en/neighborhoods"],
      ["/agenda/barrio/palermo", "/en/palermo"],
      ["/agenda/barrio/recoleta", "/en/recoleta"],
      ["/agenda/barrio/san-telmo", "/en/san-telmo"],
      ["/agenda/barrio/villa-crespo", "/en/villa-crespo"],
      ["/agenda/barrio/la-boca", "/en/la-boca"],
      ["/agenda/barrio/puerto-madero", "/en/puerto-madero"],
      ["/lugares", "/en/venues"],
      ["/agenda/musica-en-vivo", "/en/live-music"],
      ["/agenda/jazz", "/en/jazz"],
      ["/agenda/ferias", "/en/markets"],
      ["/agenda/teatro", "/en/theater"],
      ["/agenda/muestras", "/en/art-exhibitions"],
      ["/que-es-ba-eventos", "/en/about"],
    ] as const) {
      expect(discoveryAlternate(esPath)).toEqual({
        href: enPath,
        label: "In English",
        language: "en",
      });
      expect(discoveryAlternate(enPath)).toEqual({
        href: esPath,
        label: "En castellano",
        language: "es",
      });
    }
  });

  it("fills real counts and skips unavailable optional sentences without losing surrounding copy", () => {
    const snapshot = fixture("2026-11-27T03:00:00.000Z");
    const definition = agendaPages["/agenda/hoy"];
    const values = agendaCopyValues(
      snapshot,
      selectAgendaPage(snapshot, definition)
    );
    const intro = fillCopy(definition.copy.intro, values);
    expect(intro).toContain(
      "Hoy, viernes 27 de noviembre, BA Eventos tiene 1 evento"
    );
    expect(intro).toContain("enlace directo a cada sala");
    expect(intro).not.toContain("0 eventos gratis");
    expect(intro).not.toContain("{{");
  });

  it("drops every free-count sentence on every agenda page when nothing is free", () => {
    const snapshot = {
      ...fixture("2026-11-27T03:00:00.000Z"),
      events: events.filter((event) => event.id !== "sunday"),
    };
    expect(select("/agenda/gratis").current.length).toBeGreaterThan(0);
    expect(
      selectAgendaPage(snapshot, agendaPages["/agenda/gratis"]).current
    ).toEqual([]);
    for (const [path, definition] of Object.entries(agendaPages)) {
      const values = agendaCopyValues(
        snapshot,
        selectAgendaPage(snapshot, definition),
        3,
        definition.topic
      );
      expect(
        [
          values.n_gratis,
          values.n_gratis_hoy,
          values.n_free,
          values.n_free_today,
        ],
        path
      ).toEqual([undefined, undefined, undefined, undefined]);
      for (const template of [
        definition.copy.intro,
        definition.copy.emptyLater ?? "",
        definition.copy.empty ?? "",
      ]) {
        const text = fillCopy(template, values);
        expect(text, path).not.toMatch(
          /\b(0|undefined) (eventos? gratis|fechas? gratis|free events?)\b/
        );
        expect(text, path).not.toMatch(/ {2}/);
        if (template) expect(text, path).toContain("BA Eventos");
        // The first sentence of an empty text names BA Eventos itself, so a dropped date sentence fails here.
        if (template && template !== definition.copy.intro)
          expect(text.split(/(?<=[.!?]) /u)[0], path).toContain("BA Eventos");
      }
    }
  });
});

describe("topic agendas", () => {
  const base = fixture("2026-11-27T03:00:00.000Z");
  const topicListing = (name: string, extra?: Partial<AgendaListing>) =>
    listing(name, "2026-11-27T20:00:00.000Z", extra);
  const withFacet = (name: string, facets: unknown) =>
    topicListing(name, {
      details: {
        ...friday.details,
        facets: Schema.decodeUnknownSync(eventFacetsSchema)(facets),
      },
    });
  const examples = [
    [
      "teatro",
      topicListing("Cuarteto", { venue_name: "Teatro Sintético" }),
      topicListing("Cine en un centro cultural"),
    ],
    [
      "musica-en-vivo",
      topicListing("Dúo", { music: true }),
      topicListing("Fiesta con DJ"),
    ],
    [
      "ferias",
      topicListing("Féria de libros"),
      topicListing("Concierto de feriado"),
    ],
    [
      "muestras",
      withFacet("Instalación", { eventType: ["exhibition"] }),
      withFacet("Festival", { eventType: ["festival"] }),
    ],
    [
      "poesia",
      topicListing("Lectura literaria"),
      topicListing("Lectura de tarot"),
    ],
    [
      "tango",
      withFacet("Trío Sintético", { genres: ["tango"] }),
      withFacet("Jazz del Sur", { genres: ["jazz"] }),
    ],
    [
      "jazz",
      withFacet("Cuarteto Sintético", { genres: ["jazz"] }),
      withFacet("Orquesta de Tango", { genres: ["tango"] }),
    ],
    [
      "cine",
      topicListing("Pedacitos Cineclub"),
      topicListing("Obra de teatro"),
    ],
  ] as const;

  it.each(examples)(
    "includes the supported %s matches and excludes a nearby nonmatch",
    (slug, yes, no) => {
      expect(
        ids(
          selectAgendaPage(
            { ...base, events: [yes, no] },
            agendaPages[`/agenda/${slug}`]
          ).current
        )
      ).toEqual([yes.id]);
    }
  );

  it.each([
    ["teatro", topicListing("Unipersonal de ejemplo")],
    [
      "teatro",
      topicListing("Ruth", {
        venue_name: "Dumont 4040",
        event_kind: "theater",
      }),
    ],
    ["musica-en-vivo", topicListing("Trío nocturno", { event_kind: "music" })],
    [
      "ferias",
      topicListing("Encuentro de editoriales", { event_kind: "fair" }),
    ],
    ["muestras", topicListing("Obra abierta", { event_kind: "exhibition" })],
    [
      "poesia",
      topicListing("Lanzamiento de libro", { event_kind: "literature" }),
    ],
    [
      "poesia",
      topicListing("Encuentro de ejemplo", {
        details: {
          ...friday.details,
          description_es: "Una noche de poesía en la sala.",
        },
      }),
    ],
    ["tango", topicListing("Milonga de ejemplo")],
    ["jazz", topicListing("Noche de jazz en Palermo")],
    [
      "jazz",
      topicListing("Jam session", {
        music: true,
        details: {
          ...friday.details,
          description_es: "Trío de jazz moderno en vivo.",
        },
      }),
    ],
    ["cine", topicListing("Función especial", { event_kind: "film" })],
    ["cine", topicListing("Pedacitos Cineclub")],
    ["cine", topicListing("Proyección de cortometrajes")],
  ] as const)(
    "includes an independent %s match without relying on its other match path",
    (topic, match) => {
      const selection = selectAgendaPage(
        { ...base, events: [match] },
        agendaPages[`/agenda/${topic}`]
      );
      expect(ids(selection.current)).toEqual([match.id]);
    }
  );

  it.each([
    ["jazz", topicListing("Clase de danza jazz", { event_kind: "dance" })],
    ["jazz", topicListing("Clase de danza jazz")],
    [
      "jazz",
      topicListing("Charla cultural", {
        details: {
          ...friday.details,
          description_es: "Hablamos de historia del jazz.",
        },
      }),
    ],
    ["cine", topicListing("Taller de cine", { event_kind: "workshop" })],
    ["cine", topicListing("Taller de cine")],
    [
      "cine",
      topicListing("Apostando al Amor", {
        event_kind: "theater",
        details: {
          ...friday.details,
          description_es: "Inspirada en películas clásicas.",
        },
      }),
    ],
    [
      "cine",
      topicListing("La Oso", {
        event_kind: "theater",
        details: {
          ...friday.details,
          description_es: "Teatro documental en vivo.",
        },
      }),
    ],
    [
      "cine",
      withFacet("Van Gogh Inmersivo en el Colón", {
        eventType: ["exhibition"],
        activities: ["screening"],
      }),
    ],
    [
      "cine",
      topicListing("Piazzolla Atmósferas", {
        details: {
          ...friday.details,
          description_es: "Experiencia inmersiva con proyecciones.",
        },
      }),
    ],
    [
      "cine",
      topicListing("Música de películas interpretada en vivo, sin proyección", {
        event_kind: "music",
        music: true,
      }),
    ],
    [
      "cine",
      topicListing("Música de películas interpretada en vivo, sin proyección", {
        music: true,
      }),
    ],
  ] as const)("excludes false positive from %s: %s", (topic, nonMatch) => {
    const selection = selectAgendaPage(
      { ...base, events: [nonMatch] },
      agendaPages[`/agenda/${topic}`]
    );
    expect(ids(selection.current)).toEqual([]);
  });

  it("excludes fairs at the local 60-day cutoff but includes one millisecond before", () => {
    const before = listing(
      "Feria editorial anterior",
      "2027-01-26T02:59:59.999Z"
    );
    const at = listing(
      "Feria editorial en el límite",
      "2027-01-26T03:00:00.000Z"
    );
    const selection = selectAgendaPage(
      { ...base, events: [before, at] },
      agendaPages["/agenda/ferias"]
    );
    expect(ids(selection.later)).toEqual([before.id]);
  });

  it("counts only future matching fairs within sixty Buenos Aires days as later dates", () => {
    const later = listing("Feria cultural", "2026-12-04T03:00:00.000Z");
    const distant = listing(
      "Feria cultural distante",
      "2027-02-27T20:00:00.000Z"
    );
    const selection = selectAgendaPage(
      { ...base, events: [nextWeek, later, distant] },
      agendaPages["/agenda/ferias"]
    );
    expect(selection.current).toEqual([]);
    expect(ids(selection.later)).toEqual([later.id]);
    expect(selection.next).toBe(later);
  });
});
