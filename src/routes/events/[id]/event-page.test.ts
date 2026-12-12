import { load } from "cheerio";
import { Effect } from "effect";
import { render } from "svelte/server";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { barrioPaths } from "#features/discovery/lib/place-pages.ts";
import { getStandaloneEventDetailDataEffect } from "#features/events/api/detail.server.ts";
import { paraglideMiddleware } from "#paraglide/server.js";
import { ENRICHMENT_VERSION } from "#shared/lib/background/store.server.ts";
import { useCloudflareBindings } from "#shared/lib/db/search-bindings.server.ts";

import { freshD1 } from "../../../../tests/support/d1.ts";
import EventPage from "./+page.svelte";

vi.mock("$app/state", () => ({
  page: { state: {}, url: new URL("https://baeventos.com/events/fixture") },
}));
vi.mock("$app/navigation", () => ({ goto: vi.fn() }));
vi.mock("#features/auth/hooks/auth-context.svelte.ts", () => ({
  useAuthContext: () => ({ loading: false, user: null }),
}));

const asOf = "2026-11-27T22:00:00.000Z";
const soon = "2026-11-27T23:00:00.000Z";
const started = "2026-11-27T21:00:00.000Z";
const localMidnight = "2026-11-27T03:00:00.000Z";
const timing = [
  { id: "upcoming", start: soon, ended: false },
  {
    id: "ongoing",
    start: started,
    end: "2026-11-28T06:00:00.000Z",
    ended: false,
  },
  { id: "no-end-yet", start: started, ended: false },
  { id: "explicit-end", start: started, end: asOf, ended: true },
  { id: "inferred-end", start: "2026-11-27T19:00:00.000Z", ended: true },
  { id: "all-day", start: localMidnight, allDay: true, ended: false },
  { id: "time-tba", start: localMidnight, tba: true, ended: false },
  {
    id: "doors-only",
    start: "2026-11-26T03:00:00.000Z",
    tba: true,
    doors: "2026-11-27T02:00:00.000Z",
    ended: false,
    now: "2026-11-27T06:59:00.000Z",
  },
  {
    id: "date-ended",
    start: "2026-11-26T03:00:00.000Z",
    tba: true,
    ended: true,
  },
  { id: "past", start: started, status: "past", ended: true },
  {
    id: "canceled",
    start: started,
    end: asOf,
    status: "canceled",
    ended: false,
  },
  {
    id: "postponed",
    start: started,
    end: asOf,
    status: "postponed",
    ended: false,
  },
] satisfies readonly {
  id: string;
  start: string;
  end?: string;
  doors?: string;
  allDay?: boolean;
  tba?: boolean;
  status?: string;
  ended: boolean;
  now?: string;
}[];

let fixture: Awaited<ReturnType<typeof freshD1>>;
beforeAll(async () => {
  fixture = await freshD1();
  useCloudflareBindings({ DB: fixture.db });
  const { db } = fixture;
  await db.batch([
    db.prepare(
      "INSERT INTO venues (id, name, neighborhood, address) VALUES ('public', 'Sala de Ejemplo', 'Almagro', 'Calle Ejemplo 10')"
    ),
    db.prepare(
      "INSERT INTO venues (id, name, neighborhood, address, instagram_handle) VALUES ('private', 'Sala privada', 'Villa Crespo', 'Calle Privada 99', 'salaprivada')"
    ),
    ...timing.map((row) =>
      db
        .prepare(`INSERT INTO events (id, name, source, venue_id, starts_at, ends_at, doors_at, is_all_day, time_tba, status, ticket_url)
      VALUES (?, 'Evento de ejemplo', 'passline', 'public', ?, ?, ?, ?, ?, ?, 'https://tickets.example.test/archive')`)
        .bind(
          row.id,
          row.start,
          row.end ?? null,
          row.doors ?? null,
          Number(row.allDay ?? false),
          Number(row.tba ?? false),
          row.status ?? "scheduled"
        )
    ),
    ...[
      ["hidden", "private", 1, 0],
      ["unconfirmed", "private", 0, 1],
      ["unknown", null, 0, 0],
    ].map(([id, venue, hidden, tba]) =>
      db
        .prepare(`INSERT INTO events (id, name, source, venue_id, starts_at, location_hidden, location_tba)
      VALUES (?, 'Evento de ejemplo', 'passline', ?, ?, ?, ?)`)
        .bind(id, venue, soon, hidden, tba)
    ),
  ]);
}, 60_000);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
afterAll(async () => {
  useCloudflareBindings({});
  await fixture?.dispose();
});

async function detail(
  id: string,
  locale: "es" | "en",
  { overlay = false, now = asOf } = {}
) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(now));
  const request = new Request(`https://baeventos.com/events/${id}`, {
    headers: { cookie: `PARAGLIDE_LOCALE=${locale}` },
  });
  const response = await paraglideMiddleware(request, async () => {
    const data = await Effect.runPromise(
      getStandaloneEventDetailDataEffect(id)
    );
    const { head, body } = await render(EventPage, {
      props: { data, params: { id }, form: null, isChatOverlay: overlay },
    });
    return new Response(
      `<html><head>${head}</head><body>${body}</body></html>`
    );
  });
  return load(await response.text());
}

const barrioPath = "/agenda/barrio/almagro";
const weekPath = "/agenda/esta-semana";

async function withRelatedUpcoming(
  run: () => Promise<void>,
  name = "Concierto en Almagro"
) {
  await fixture.db
    .prepare(
      "INSERT INTO events (id, name, source, venue_id, starts_at, status, scope, event_kind, image_url) VALUES ('related-upcoming', ?, 'passline', 'public', ?, 'scheduled', 'in', 'music', 'https://example.test/flyer.jpg')"
    )
    .bind(name, soon)
    .run();
  try {
    await run();
  } finally {
    await fixture.db
      .prepare("DELETE FROM events WHERE id = 'related-upcoming'")
      .run();
  }
}

describe("standalone event detail", () => {
  it.each(timing)(
    "uses the Agenda cutoff and catalog status for $id",
    async ({ id, ended, now }) => {
      const $ = await detail(id, "es", { now });
      const detailsSection = $('section[aria-labelledby="event-title"]');
      const endedBannerLink = detailsSection.find(`a[href="${barrioPath}"]`);
      const external = $("button").filter((_, button) =>
        $(button).text().includes("Passline")
      );
      expect(external.prop("disabled")).toBe(false);
      if (ended) {
        expect(endedBannerLink.toArray()).toHaveLength(1);
        expect(endedBannerLink.text()).toBe("Ver qué hay en Almagro");
        expect(endedBannerLink.parent().text()).toContain(
          "Este evento ya terminó."
        );
        const content = detailsSection.text();
        expect(
          content.indexOf(endedBannerLink.text()) <
            content.indexOf(external.text())
        ).toBe(true);
      } else {
        expect(detailsSection.find('a[href^="/agenda/"]')).toHaveLength(0);
      }
      expect($('link[rel="canonical"]').attr("href")).toBe(
        `https://baeventos.com/events/${id}`
      );
    }
  );

  it.each(["hidden", "unconfirmed", "unknown"])(
    "uses the city agenda without disclosing a barrio for %s",
    async (id) => {
      await withRelatedUpcoming(async () => {
        const $ = await detail(id, "es");
        const related = $('[data-section="related-events"]');
        expect(related.find(`a[href="${weekPath}"]`).text().trim()).toBe(
          "Ver más eventos"
        );
        expect($('a[href^="/agenda/barrio/"]')).toHaveLength(0);
        const data = await Effect.runPromise(
          getStandaloneEventDetailDataEffect(id)
        );
        for (const location of [
          "Villa Crespo",
          "Sala privada",
          "Calle Privada 99",
          "salaprivada",
        ]) {
          expect($.html()).not.toContain(location);
          expect(JSON.stringify(data)).not.toContain(location);
        }
      });
    }
  );

  it("uses the city agenda if a public venue has no matching barrio path", async () => {
    await withRelatedUpcoming(async () => {
      // D1 accepts only official barrios; simulate a missing discovery mapping instead.
      vi.spyOn(barrioPaths, "get").mockReturnValue(undefined);
      const $ = await detail("upcoming", "es");
      expect(
        $(`[data-section="related-events"] a[href="${weekPath}"]`).text().trim()
      ).toBe("Ver más eventos");
      expect($('a[href^="/agenda/barrio/"]')).toHaveLength(0);
      expect($.html()).not.toContain("Almagro");
      expect($.html()).toContain("Sala de Ejemplo");
    }, "Concierto nocturno");
  });

  it("localizes the barrio, city, and finished copy in English", async () => {
    await withRelatedUpcoming(async () => {
      const $active = await detail("upcoming", "en");
      const activeRelated = $active('[data-section="related-events"]');
      expect(activeRelated.find(`a[href="${barrioPath}"]`).text().trim()).toBe(
        "View all in Almagro"
      );
      expect(
        $active('section[aria-labelledby="event-title"] a[href^="/agenda/"]')
      ).toHaveLength(0);

      const $past = await detail("past", "en");
      expect($past(`a[href="${barrioPath}"]`).parent().text()).toContain(
        "This event has ended."
      );
      expect($past(`a[href="${barrioPath}"]`).text()).toBe(
        "See what’s on in Almagro"
      );

      const $city = await detail("hidden", "en");
      expect(
        $city(`[data-section="related-events"] a[href="${weekPath}"]`)
          .text()
          .trim()
      ).toBe("View more events");
    });
  });

  it("does not show either new element in a chat overlay", async () => {
    const $ = await detail("past", "es", { overlay: true });
    expect($('a[href^="/agenda/"]')).toHaveLength(0);
    expect($('[data-section="related-events"]')).toHaveLength(0);
    expect($("body").text()).not.toContain("Este evento ya terminó.");
    expect($("body").text()).toContain("Volver al chat");
  });

  it("renders related upcoming event cards and places the barrio CTA in related-events without duplicating it for ended events", async () => {
    await withRelatedUpcoming(async () => {
      const $active = await detail("upcoming", "es");
      expect(
        $active('section[aria-labelledby="event-title"] a[href^="/agenda/"]')
      ).toHaveLength(0);
      expect(
        $active(`[data-section="related-events"] a[href="${barrioPath}"]`)
          .text()
          .trim()
      ).toBe("Ver todo en Almagro");

      const $past = await detail("past", "es");
      expect($past('[data-section="related-events"] article')).toHaveLength(1);
      expect($past('[data-section="related-events"] h2').text()).toContain(
        "Almagro"
      );
      expect(
        $past(
          '[data-section="related-events"] a[href="/events/related-upcoming"]'
        ).text()
      ).toContain("Concierto en Almagro");
      expect(
        $past(
          '[data-section="related-events"] [data-event-kind="music"]'
        ).text()
      ).toBe("Música");
      expect($past(`a[href="${barrioPath}"]`)).toHaveLength(1);
      expect(
        $past(`[data-section="related-events"] a[href="${barrioPath}"]`)
      ).toHaveLength(0);
    });
  });

  it("renders a localized event_kind badge linked to its topic agenda on standalone pages, and unlinked in chat overlays", async () => {
    await fixture.db
      .prepare("UPDATE events SET event_kind = 'theater' WHERE id = 'upcoming'")
      .run();
    try {
      const $es = await detail("upcoming", "es");
      const badgeEs = $es('a[data-event-kind="theater"]');
      expect(badgeEs.text().trim()).toBe("Teatro");
      expect(badgeEs.attr("href")).toBe("/agenda/teatro");

      const $en = await detail("upcoming", "en");
      const badgeEn = $en('a[data-event-kind="theater"]');
      expect(badgeEn.text().trim()).toBe("Theater");
      expect(badgeEn.attr("href")).toBe("/agenda/teatro");

      const $overlay = await detail("upcoming", "es", { overlay: true });
      expect($overlay('a[data-event-kind="theater"]')).toHaveLength(0);
      expect($overlay('[data-event-kind="theater"]').text().trim()).toBe(
        "Teatro"
      );
    } finally {
      await fixture.db
        .prepare("UPDATE events SET event_kind = NULL WHERE id = 'upcoming'")
        .run();
    }
  });

  it("renders an editorial serif title and an Ask action on standalone pages, omitting Ask in chat overlays", async () => {
    const $es = await detail("upcoming", "es");
    expect($es("h1#event-title").hasClass("font-display")).toBe(true);
    expect(
      $es('button[aria-label="Preguntar sobre Evento de ejemplo"]')
        .text()
        .trim()
    ).toBe("Preguntar");

    const $en = await detail("upcoming", "en");
    expect(
      $en('button[aria-label="Ask about Evento de ejemplo"]').text().trim()
    ).toBe("Ask");

    const $overlay = await detail("upcoming", "es", { overlay: true });
    expect($overlay("h1#event-title").hasClass("font-display")).toBe(true);
    expect(
      $overlay('button[aria-label="Preguntar sobre Evento de ejemplo"]')
    ).toHaveLength(0);
  });

  it("displays normalized venue Instagram links on public events and hides them when location is hidden or TBA", async () => {
    await fixture.db
      .prepare(
        "UPDATE venues SET instagram_handle = '@SalaDeEjemplo' WHERE id = 'public'"
      )
      .run();
    try {
      const $es = await detail("upcoming", "es");
      const igLink = $es('a[href="https://www.instagram.com/saladeejemplo/"]');
      expect(igLink).toHaveLength(1);
      expect(igLink.text()).toContain("@saladeejemplo");

      const $hidden = await detail("hidden", "es");
      expect($hidden('a[href*="instagram.com/salaprivada"]')).toHaveLength(0);
      expect($hidden.html()).not.toContain("salaprivada");
    } finally {
      await fixture.db
        .prepare(
          "UPDATE venues SET instagram_handle = NULL WHERE id = 'public'"
        )
        .run();
    }
  });

  it("renders confirmed event_background on the event page and hides unverified_title rows", async () => {
    await fixture.db
      .prepare("UPDATE events SET event_kind = 'film' WHERE id = 'upcoming'")
      .run();
    await fixture.db
      .prepare(
        `INSERT INTO event_background (
           event_id, status, match_confidence, match_signals, entity_keys,
           context_es, context_en, structured_facts, sources,
           source_fingerprint, enrichment_version, enriched_at, updated_at
         ) VALUES (
           'upcoming', 'completed', 'confirmed', '["multi_provider_film_agreement"]', '["work:film:ej"]',
           'Drama porteño filmado en Almagro.', 'Buenos Aires drama shot in Almagro.',
           '{"creator":"Sofía Pérez","year":2026,"durationMinutes":92,"originalLanguage":"es","genres":["drama"],"vibeTags":["íntimo"],"previewLinks":{"youtubeTrailerUrl":"https://www.youtube.com/watch?v=demo"}}',
           '[{"title":"Cinenacional","domain":"cinenacional.com","url":"https://cinenacional.com/pelicula/ej"}]',
           'fp-ej', '${ENRICHMENT_VERSION}', '2026-12-09T00:00:00.000Z', '2026-12-09T00:00:00.000Z'
         )`
      )
      .run();
    await fixture.db
      .prepare(
        `INSERT INTO event_background (
           event_id, status, match_confidence, match_signals, entity_keys,
           context_es, context_en, structured_facts, sources,
           source_fingerprint, enrichment_version, enriched_at, updated_at
         ) VALUES (
           'past', 'completed', 'unverified_title', '[]', '[]',
           'Contexto no verificado que nunca debe mostrarse.', 'Unverified context.',
           '{"genres":[],"vibeTags":[]}', '[]',
           'fp-unv', '${ENRICHMENT_VERSION}', '2026-12-09T00:00:00.000Z', '2026-12-09T00:00:00.000Z'
         )`
      )
      .run();

    try {
      const $confirmed = await detail("upcoming", "es");
      const card = $confirmed('[data-section="event-background"]');
      expect(card).toHaveLength(1);
      expect(card.hasClass("border")).toBe(false);
      expect(card.hasClass("bg-[#19191d]")).toBe(false);
      expect(card.text()).toContain("Sobre la película");
      expect(card.text()).toContain("Drama porteño filmado en Almagro.");
      expect(card.text()).toContain("92 min");
      expect(card.text()).toContain("Dir. Sofía Pérez");
      expect(
        card.find('a[href="https://www.youtube.com/watch?v=demo"]').text()
      ).toContain("YouTube");
      expect(
        card.find('a[href="https://cinenacional.com/pelicula/ej"]').text()
      ).toContain("cinenacional.com");

      const $unverified = await detail("past", "es");
      expect($unverified('[data-section="event-background"]')).toHaveLength(0);
      expect($unverified("body").text()).not.toContain(
        "Contexto no verificado"
      );
    } finally {
      await fixture.db
        .prepare(
          "DELETE FROM event_background WHERE event_id IN ('upcoming', 'past')"
        )
        .run();
      await fixture.db
        .prepare("UPDATE events SET event_kind = NULL WHERE id = 'upcoming'")
        .run();
    }
  });

  it("hides redundant event_background on /events/[id] when it merely restates the listing description", async () => {
    await fixture.db
      .prepare(
        `UPDATE events SET event_kind = 'exhibition',
           description_es = ?, description_display_es = ?
         WHERE id = 'upcoming'`
      )
      .bind(
        "Inauguración de una exposición fotográfica en blanco y negro sobre el agua, desde sus formas en la naturaleza hasta su presencia en la arquitectura. Curaduría: Dolores Claver.",
        "Inauguración de una exposición fotográfica en blanco y negro sobre el agua, desde sus formas en la naturaleza hasta su presencia en la arquitectura.\n\nCuraduría: Dolores Claver."
      )
      .run();
    await fixture.db
      .prepare(
        `INSERT INTO event_background (
           event_id, status, match_confidence, match_signals, entity_keys,
           context_es, context_en, structured_facts, sources,
           source_fingerprint, enrichment_version, enriched_at, updated_at
         ) VALUES (
           'upcoming', 'completed', 'confirmed', '["official_page"]', '["work:exhibition:agua"]',
           'Muestra colectiva de fotografía en blanco y negro sobre el agua, desde sus formas en la naturaleza hasta su presencia en la arquitectura, con curaduría de Dolores Claver.',
           'Black-and-white photography exhibition about water, from its forms in nature to its presence in architecture, curated by Dolores Claver.',
           '{"genres":["fotografía"],"vibeTags":["colectiva"]}',
           '[{"title":"Indice Cultural","domain":"indicecultural.com.ar","url":"https://indicecultural.com.ar/agua"}]',
           'fp-agua', '${ENRICHMENT_VERSION}', '2026-12-09T00:00:00.000Z', '2026-12-09T00:00:00.000Z'
         )`
      )
      .run();

    try {
      const $es = await detail("upcoming", "es");
      expect($es('[data-section="event-background"]')).toHaveLength(0);

      const $en = await detail("upcoming", "en");
      expect($en('[data-section="event-background"]')).toHaveLength(0);
    } finally {
      await fixture.db
        .prepare("DELETE FROM event_background WHERE event_id = 'upcoming'")
        .run();
      await fixture.db
        .prepare(
          "UPDATE events SET event_kind = NULL, description_es = NULL, description_display_es = NULL WHERE id = 'upcoming'"
        )
        .run();
    }
  });
  it('renders localized event descriptions in SSR HTML inside [data-section="event-description"]', async () => {
    await fixture.db
      .prepare(
        `UPDATE events SET description_es = ?, description_display_es = ? WHERE id = 'upcoming'`
      )
      .bind(
        "Apertura del taller de Montaje.",
        "Apertura del taller de **Montaje**.\n\nDirección: Toto Castiñeiras."
      )
      .run();

    try {
      const $ = await detail("upcoming", "es");
      const section = $('[data-section="event-description"]');
      expect(section).toHaveLength(1);
      expect(section.find("strong").text()).toBe("Montaje");
      expect(section.text()).toContain("Apertura del taller de Montaje.");
      expect(section.text()).toContain("Dirección: Toto Castiñeiras.");
    } finally {
      await fixture.db
        .prepare(
          "UPDATE events SET description_es = NULL, description_display_es = NULL WHERE id = 'upcoming'"
        )
        .run();
    }
  });
});
