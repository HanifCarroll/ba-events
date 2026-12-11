import { readFileSync } from "node:fs";

import { trace } from "@opentelemetry/api";
import type { RequestEvent } from "@sveltejs/kit";
import { load } from "cheerio";
import { render } from "svelte/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { useCloudflareBindings } from "#shared/lib/db/search-bindings.server.ts";

import { freshD1 } from "../../../tests/support/d1.ts";
import { handleLocaleSync, handleParaglide } from "../../hooks.server.ts";
import { loadAboutPage } from "./api/about-page.server.ts";
import { loadAgendaPage } from "./api/agenda-page.server.ts";
import {
  loadBarrioIndex,
  loadBarrioPage,
  loadEnglishBarrioPage,
  loadVenuePage,
} from "./api/place-page.server.ts";
import AboutPage from "./components/AboutPage.svelte";
import AgendaPage from "./components/AgendaPage.svelte";
import BarrioIndexPage from "./components/BarrioIndexPage.svelte";

vi.mock("$app/state", () => ({
  page: { url: new URL("https://baeventos.com/agenda/gratis") },
}));

const appHtml = readFileSync(
  new URL("../../app.html", import.meta.url),
  "utf8"
);
const asOf = new Date("2026-11-27T15:00:00.000Z");
let fixture: Awaited<ReturnType<typeof freshD1>>;

beforeAll(async () => {
  fixture = await freshD1();
  useCloudflareBindings({ DB: fixture.db });
  await fixture.db.batch([
    fixture.db.prepare(
      `INSERT INTO venues (id, name, neighborhood) VALUES ('fixture-sala', 'Sala de Ejemplo', 'Almagro')`
    ),
    fixture.db.prepare(`INSERT INTO events
      (id, name, source, starts_at, ends_at, status, scope, image_url, venue_id, is_free, facets)
      VALUES ('ongoing-exhibition', 'Muestra de ejemplo', 'luma', '2026-11-26T18:00:00.000Z', '2026-11-28T22:00:00.000Z',
        'scheduled', 'in', 'https://example.test/exhibition.png', 'fixture-sala', 1, '{"eventType":["exhibition"]}')`),
  ]);
}, 60_000);

afterAll(async () => {
  useCloudflareBindings({});
  await fixture?.dispose();
});

type Locale = "es" | "en";
type PreferenceSource = "cookie" | "accept-language";
type RenderPage = () => Promise<{ head: string; body: string }>;

async function requestPage(
  path: string,
  source: PreferenceSource,
  preference: Locale,
  renderPage: RenderPage
) {
  const url = new URL(path, "https://baeventos.com");
  const headers = new Headers({ accept: "text/html" });
  if (source === "cookie")
    headers.set("cookie", `PARAGLIDE_LOCALE=${preference}`);
  else headers.set("accept-language", preference);
  const set = vi.fn();
  const span = trace.getTracer("discovery-test").startSpan("ssr");
  const event: RequestEvent = {
    url,
    request: new Request(url, { headers }),
    route: { id: null },
    cookies: {
      get: (name) =>
        name === "PARAGLIDE_LOCALE" && source === "cookie"
          ? preference
          : undefined,
      getAll: () => [],
      set,
      delete: vi.fn(),
      parse: vi.fn(),
      serialize: vi.fn(),
    },
    locals: { user: null, isAdmin: false, profile: null },
    fetch,
    getClientAddress: () => "127.0.0.1",
    params: {},
    platform: undefined,
    setHeaders: vi.fn(),
    isDataRequest: false,
    isSubRequest: false,
    isRemoteRequest: false,
    tracing: { enabled: false, root: span, current: span },
  };
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(asOf);
  try {
    const response = await handleLocaleSync({
      event,
      resolve: async (synced) =>
        handleParaglide({
          event: synced,
          resolve: async (_event, options) => {
            const { head, body } = await renderPage();
            const html = appHtml
              .replace("%sveltekit.head%", () => head)
              .replace("%sveltekit.body%", () => body);
            return new Response(
              (await options?.transformPageChunk?.({ html, done: true })) ??
                html
            );
          },
        }),
    });
    expect(response.status).toBe(200);
    expect(set).not.toHaveBeenCalled();
    expect(response.headers.get("set-cookie")).toBeNull();
    return (await response.text()).replace(/<!--.*?-->/gs, "");
  } finally {
    vi.useRealTimers();
    span.end();
  }
}

function requestAgenda(
  path: string,
  source: PreferenceSource,
  preference: Locale = "en"
) {
  return requestPage(path, source, preference, async () => {
    const data = await loadAgendaPage(path, () => {}, false);
    return render(AgendaPage, { props: { data } });
  });
}

const preferenceSources = ["cookie", "accept-language"] as const;

describe("initial discovery HTML", () => {
  it.each(preferenceSources)(
    "renders a Spanish agenda and Spanish card labels even with English %s",
    async (source) => {
      const html = await requestAgenda("/agenda/gratis", source);
      expect(html).toContain('<html lang="es"');
      expect(html).toMatch(/<article\b[^>]*>.*?>Gratis<.*?<\/article>/s);
    }
  );

  it.each(preferenceSources)(
    "renders a Spanish topic agenda and card with English %s",
    async (source) => {
      const html = await requestAgenda("/agenda/muestras", source);
      expect(html).toContain('<html lang="es"');
      expect(html).toMatch(/<article\b[^>]*>.*?>Gratis<.*?<\/article>/s);
    }
  );

  it.each(preferenceSources)(
    "renders barrio and venue cards in Spanish with English %s",
    async (source) => {
      for (const [path, load] of [
        [
          "/agenda/barrio/almagro",
          () => loadBarrioPage("almagro", () => {}, false),
        ],
        [
          "/lugares/sala-de-ejemplo",
          () => loadVenuePage("sala-de-ejemplo", () => {}, false),
        ],
      ] as const) {
        const html = await requestPage(path, source, "en", async () =>
          render(AgendaPage, { props: { data: await load() } })
        );
        expect(html).toContain('<html lang="es"');
        expect(html).toMatch(/<article\b[^>]*>.*?>Gratis<.*?<\/article>/s);
      }
    }
  );

  it("dates the barrio count and names the venue in its listing answer", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(asOf);
    try {
      const barrio = await loadBarrioPage("almagro", () => {}, false);
      expect(barrio.intro).toMatch(
        /^Hasta el \p{L}+ \d{1,2} de \p{L}+, BA Eventos tiene \d+ eventos? en \d+ lugar(es)? de Almagro\./u
      );
      expect(barrio.intro).toMatch(
        /\. Hoy, \p{L}+ \d{1,2} de \p{L}+, BA Eventos (tiene \d+ eventos?|no tiene eventos) en Almagro\.$/u
      );
      const venue = await loadVenuePage("sala-de-ejemplo", () => {}, false);
      expect(venue.faq[0].answer).toMatch(
        /^Hoy, \p{L}+ \d{1,2} de \p{L}+, BA Eventos tiene \d+ eventos? por venir en Sala de Ejemplo; el próximo es el \p{L}+ \d{1,2} de \p{L}+\./u
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(preferenceSources)(
    "renders English agendas, cards, and nav with Spanish %s",
    async (source) => {
      for (const [path, label, alternate, alternateLabel] of [
        [
          "/en/things-to-do-today",
          "Today",
          "/en/things-to-do-this-weekend",
          "This weekend",
        ],
        [
          "/en/things-to-do-this-weekend",
          "This weekend",
          "/en/this-week",
          "This week",
        ],
        ["/en/this-week", "This week", "/en/free-events-this-week", "Free"],
        [
          "/en/free-events-this-week",
          "Free",
          "/en/things-to-do-today",
          "Today",
        ],
      ] as const) {
        const html = await requestAgenda(path, source, "es");
        expect(html).toContain('<html lang="en"');
        expect(html).toMatch(/<article\b[^>]*>.*?>Free<.*?<\/article>/s);
        const $ = load(html);
        const nav = $('nav[aria-label="Agenda dates"]');
        expect(nav.find('[aria-current="page"]').text()).toBe(label);
        expect(nav.find('a[aria-current], a[href="' + path + '"]').length).toBe(
          0
        );
        expect(nav.find('a[href="' + alternate + '"]').text()).toBe(
          alternateLabel
        );
        expect(nav.find('a[href^="/agenda/"]').length).toBe(0);
        const cta = $('[data-section="discovery-cta"]');
        expect(cta.find('a[href="/chat"]').text()).toContain("Ask the chat");
        expect(
          cta.find('a[href="https://www.instagram.com/baeventos.app/"]').length
        ).toBe(1);
        expect(
          cta.find('a[href="https://t.me/BAEventosBot?start=website"]').length
        ).toBe(1);
      }
    }
  );

  it.each(preferenceSources)(
    "keeps the about routes in their own document language with the opposite %s",
    async (source) => {
      for (const [path, preference, expected] of [
        ["/en/about", "es", "en"],
        ["/que-es-ba-eventos", "en", "es"],
      ] as const) {
        const html = await requestPage(path, source, preference, async () => {
          const data = await loadAboutPage(path, () => {}, false);
          return render(AboutPage, { props: { data } });
        });
        expect(html).toContain(`<html lang="${expected}"`);
      }
    }
  );

  it("groups the same ongoing free card and count under Today in English", async () => {
    const $ = load(
      await requestAgenda("/en/free-events-this-week", "cookie", "es")
    );
    expect($('[data-section="discovery-page"] > p').text()).toMatch(
      /Today, \w+, \w+ \d{1,2}, BA Eventos lists 1 free event in Buenos Aires\./
    );
    const cards = $('[data-section="event-card"]');
    expect(cards.length).toBe(1);
    expect(cards.first().prev('[data-section="day"]').text()).toBe("Today");
  });

  it("puts a single ongoing free event under Today and counts it once", async () => {
    const html = await requestAgenda("/agenda/gratis", "cookie");
    expect(html).toMatch(
      /Hoy, \p{L}+ \d{1,2} de \p{L}+, BA Eventos tiene 1 evento gratis en Buenos Aires\./u
    );
    expect(
      html.match(/<article\b[^>]*data-section="event-card"/g)
    ).toHaveLength(1);
    expect(html).toMatch(
      /<h2 data-section="day"[^>]*>Hoy<\/h2>\s*<article.*?href="\/events\/ongoing-exhibition"/s
    );
    expect(html).not.toMatch(/<h2 data-section="day"[^>]*>jueves/i);
    expect(html).toContain(">Hoy gratis</h2>");
  });

  it("groups today free events ahead of later-week free events on Spanish and English free pages", async () => {
    await fixture.db
      .prepare(`INSERT INTO events
      (id, name, source, starts_at, status, scope, image_url, venue_id, is_free)
      VALUES ('later-free', 'Concierto gratis', 'luma', '2026-11-30T22:00:00.000Z',
        'scheduled', 'in', 'https://example.test/free.png', 'fixture-sala', 1)`)
      .run();
    try {
      const esHtml = await requestAgenda("/agenda/gratis", "cookie");
      const $es = load(esHtml);
      const esHeadings = $es('[data-section="discovery-page"] > h2')
        .toArray()
        .map((el) => $es(el).text());
      expect(esHeadings).toEqual(["Hoy gratis", "Gratis esta semana"]);

      const enHtml = await requestAgenda(
        "/en/free-events-this-week",
        "cookie",
        "es"
      );
      const $en = load(enHtml);
      expect($en("title").text()).toBe(
        "Free things to do in Buenos Aires today and this week | BA Eventos"
      );
      expect($en("h1").text()).toBe(
        "Free things to do in Buenos Aires today and this week"
      );
      const enHeadings = $en('[data-section="discovery-page"] > h2')
        .toArray()
        .map((el) => $en(el).text());
      expect(enHeadings).toEqual(["Free today", "Free this week"]);
    } finally {
      await fixture.db
        .prepare("DELETE FROM events WHERE id = 'later-free'")
        .run();
    }
  });

  it("matches barrio H1 with hoy y esta semana even when the barrio has no events today", async () => {
    const html = await requestPage(
      "/agenda/barrio/palermo",
      "cookie",
      "es",
      async () => {
        const data = await loadBarrioPage("palermo", () => {}, false);
        return render(AgendaPage, { props: { data } });
      }
    );
    const $ = load(html);
    expect($("h1").text()).toBe("Qué hacer en Palermo hoy y esta semana");
    expect($('link[rel="alternate"][hreflang="en"]').attr("href")).toBe(
      "https://baeventos.com/en/palermo"
    );
  });

  it("renders English neighborhood pages with nearby fallback, localized headings, and Spanish hreflang alternates", async () => {
    for (const [slug, name] of [
      ["palermo", "Palermo"],
      ["recoleta", "Recoleta"],
      ["san-telmo", "San Telmo"],
    ] as const) {
      const html = await requestPage(
        `/en/${slug}`,
        "cookie",
        "es",
        async () => {
          const data = await loadEnglishBarrioPage(slug, () => {}, false);
          return render(AgendaPage, { props: { data } });
        }
      );
      const $ = load(html);
      expect(html).toContain('<html lang="en"');
      expect($("h1").text()).toBe(
        `Things to do in ${name} today and this week`
      );
      expect($('link[rel="canonical"]').attr("href")).toBe(
        `https://baeventos.com/en/${slug}`
      );
      expect($('link[rel="alternate"][hreflang="en"]').attr("href")).toBe(
        `https://baeventos.com/en/${slug}`
      );
      expect($('link[rel="alternate"][hreflang="es"]').attr("href")).toBe(
        `https://baeventos.com/agenda/barrio/${slug}`
      );
      // Almagro is adjacent to Palermo and Recoleta, city fallback for San Telmo.
      expect($('[data-section="event-card"]').length).toBe(1);
      const sectionHeading = $('[data-section="discovery-page"] > h2')
        .first()
        .text();
      expect(sectionHeading).toBe(
        slug === "san-telmo"
          ? "More events this week in Buenos Aires"
          : `Near ${name} this week`
      );
    }
  });

  it("renders jazz and cine topic agendas", async () => {
    await fixture.db.batch([
      fixture.db.prepare(`INSERT INTO events
        (id, name, source, starts_at, status, scope, image_url, venue_id, facets)
        VALUES ('jazz-night', 'Cuarteto en vivo', 'luma', '2026-11-27T23:00:00.000Z',
          'scheduled', 'in', 'https://example.test/jazz.png', 'fixture-sala', '{"genres":["jazz"]}')`),
      fixture.db.prepare(`INSERT INTO events
        (id, name, source, starts_at, status, scope, image_url, venue_id, event_kind)
        VALUES ('film-night', 'Ciclo de cineclub', 'luma', '2026-11-27T23:30:00.000Z',
          'scheduled', 'in', 'https://example.test/film.png', 'fixture-sala', 'film')`),
    ]);
    try {
      const jazz = load(await requestAgenda("/agenda/jazz", "cookie"));
      expect(jazz("h1").text()).toBe("Jazz en vivo en Buenos Aires");
      expect(jazz('a[href="/events/jazz-night"]').length).toBeGreaterThan(0);

      const cine = load(await requestAgenda("/agenda/cine", "cookie"));
      expect(cine("h1").text()).toBe("Cine y proyecciones en Buenos Aires");
      expect(cine('a[href="/events/film-night"]').length).toBeGreaterThan(0);
    } finally {
      await fixture.db
        .prepare("DELETE FROM events WHERE id IN ('jazz-night', 'film-night')")
        .run();
    }
  });

  it("renders Spanish discovery chat and retention CTA strip on Spanish agenda pages", async () => {
    const $ = load(await requestAgenda("/agenda/hoy", "cookie"));
    const cta = $('[data-section="discovery-cta"]');
    expect(cta.find('a[href="/chat"]').text()).toContain(
      "Preguntar en el chat"
    );
    expect(
      cta.find('a[href="https://www.instagram.com/baeventos.app/"]').length
    ).toBe(1);
    expect(
      cta.find('a[href="https://t.me/BAEventosBot?start=website"]').length
    ).toBe(1);
  });

  it("permanently redirects /en/today to /en/things-to-do-today preserving query string", async () => {
    const { load: loadEnToday } =
      await import("../../routes/en/today/+page.server.ts");
    await expect(
      loadEnToday({
        url: new URL("https://baeventos.com/en/today?utm_source=test"),
      } as Parameters<typeof loadEnToday>[0])
    ).rejects.toMatchObject({
      status: 301,
      location: "/en/things-to-do-today?utm_source=test",
    });
  });

  it("renders polished /en/about and /que-es-ba-eventos copy and links new English pages", async () => {
    const enAbout = await loadAboutPage("/en/about", () => {}, false);
    expect(enAbout.description).not.toContain("How it works and who runs it.");
    expect(enAbout.blocks.join(" ")).toContain("can get details wrong");
    expect(enAbout.blocks.join(" ")).toContain(
      "[Hanif Carroll](https://www.hanifcarroll.com/)"
    );
    for (const href of [
      "/en/things-to-do-today",
      "/en/this-week",
      "/en/neighborhoods",
      "/en/palermo",
      "/en/recoleta",
      "/en/san-telmo",
    ]) {
      expect(enAbout.blocks.join(" ")).toContain(href);
    }
    const esAbout = await loadAboutPage("/que-es-ba-eventos", () => {}, false);
    expect(esAbout.blocks.join(" ")).toContain(
      "puede equivocarse con algún dato"
    );
    expect(esAbout.blocks.join(" ")).toContain(
      "[Hanif Carroll](https://www.hanifcarroll.com/es/)"
    );
  });

  it("renders Spanish and English neighborhood directories with alphabetical cards, SVG mini-map, nav, and hreflang", async () => {
    const esHtml = await requestPage(
      "/agenda/barrios",
      "cookie",
      "en",
      async () =>
        render(BarrioIndexPage, {
          props: { data: await loadBarrioIndex(() => {}, false, "es") },
        })
    );
    const $es = load(esHtml);
    expect(esHtml).toContain('<html lang="es"');
    expect($es('link[rel="canonical"]').attr("href")).toBe(
      "https://baeventos.com/agenda/barrios"
    );
    expect($es('link[rel="alternate"][hreflang="en"]').attr("href")).toBe(
      "https://baeventos.com/en/neighborhoods"
    );
    expect($es('nav[aria-label="Agenda"] [aria-current="page"]').text()).toBe(
      "Por barrio"
    );
    expect(
      $es('[data-section="barrio-minimap"] svg a[data-barrio-slug]').length
    ).toBe(48);
    expect(
      $es('[data-section="barrios-weekly"] [data-barrio-card="almagro"]').text()
    ).toContain("1 evento");
    expect($es('[data-section="barrios-quiet"] summary').text()).toContain(
      "47 barrios"
    );
    expect(
      $es('[data-section="discovery-cta"] a[href="/chat"]').text()
    ).toContain("Preguntar en el chat");

    const enHtml = await requestPage(
      "/en/neighborhoods",
      "cookie",
      "es",
      async () =>
        render(BarrioIndexPage, {
          props: { data: await loadBarrioIndex(() => {}, false, "en") },
        })
    );
    const $en = load(enHtml);
    expect(enHtml).toContain('<html lang="en"');
    expect($en('link[rel="canonical"]').attr("href")).toBe(
      "https://baeventos.com/en/neighborhoods"
    );
    expect($en('link[rel="alternate"][hreflang="es"]').attr("href")).toBe(
      "https://baeventos.com/agenda/barrios"
    );
    const enNav = $en('nav[aria-label="Agenda dates"]');
    expect(enNav.find('[aria-current="page"]').text()).toBe("Neighborhoods");
    expect(enNav.find('a[href^="/agenda/"]').length).toBe(0);
    expect(
      $en('[data-section="barrio-minimap"] svg a[data-barrio-slug]').length
    ).toBe(48);
    expect(
      $en(
        '[data-section="barrio-minimap"] svg a[data-barrio-slug="palermo"]'
      ).attr("href")
    ).toBe("/en/palermo");
    expect(
      $en('[data-section="discovery-cta"] a[href="/chat"]').text()
    ).toContain("Ask the chat");
  });

  it("renders Sobre el lugar on /lugares/[slug] when a completed venue_profiles row exists", async () => {
    const expiresFuture = new Date(
      Date.now() + 30 * 24 * 60 * 60 * 1000
    ).toISOString();
    await fixture.db
      .prepare(
        `INSERT INTO venue_profiles (
           venue_id, status, summary_es, summary_en, space_type, logistics,
           sources, enrichment_version, enriched_at, expires_at, updated_at
         ) VALUES (
           'fixture-sala', 'completed',
           'Sala independiente de Almagro dedicada a muestras y ciclos de cámara.',
           'Independent venue in Almagro hosting exhibitions and chamber series.',
           'cultural_center',
           '{"seating":"seated","hasBarOrFood":true,"vibeTags":["íntimo","barrial"]}',
           '[{"title":"Sala de Ejemplo","domain":"saladeejemplo.com.ar","url":"https://saladeejemplo.com.ar/"}]',
           'vp-v3', '2026-12-09T00:00:00.000Z', ?, '2026-12-09T00:00:00.000Z'
         )`
      )
      .bind(expiresFuture)
      .run();

    try {
      const html = await requestPage(
        "/lugares/sala-de-ejemplo",
        "cookie",
        "es",
        async () =>
          render(AgendaPage, {
            props: {
              data: await loadVenuePage("sala-de-ejemplo", () => {}, false),
            },
          })
      );
      const $ = load(html);
      const card = $('[data-section="venue-profile"]');
      expect(card).toHaveLength(1);
      expect(card.text()).toContain("Sobre el lugar");
      expect(card.text()).toContain("Sala independiente de Almagro");
      expect(card.text()).toContain("Centro cultural");
      expect(card.text()).toContain("Con butacas");
      expect(card.text()).toContain("Bar y comida");
      expect(
        card.find('a[href="https://saladeejemplo.com.ar/"]').text()
      ).toContain("saladeejemplo.com.ar");
    } finally {
      await fixture.db
        .prepare("DELETE FROM venue_profiles WHERE venue_id = 'fixture-sala'")
        .run();
    }
  });
});
