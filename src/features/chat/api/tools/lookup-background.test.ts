import { describe, expect, it } from "vitest";

import { freshD1 } from "../../../../../tests/support/d1.ts";
import {
  createLookupBackgroundTool,
  parseSafePublicHttpsUrl,
} from "./lookup-background.ts";

const context = {
  userContext: { userId: null, isAuthenticated: false },
  locale: "es" as const,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function htmlResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

describe("parseSafePublicHttpsUrl", () => {
  it("allows public HTTPS URLs and blocks HTTP, loopback, private hosts, and raw IPs", () => {
    expect(
      parseSafePublicHttpsUrl("https://nicetoclub.com/info")?.hostname
    ).toBe("nicetoclub.com");
    expect(parseSafePublicHttpsUrl("http://nicetoclub.com")).toBeNull();
    expect(parseSafePublicHttpsUrl("https://localhost/secret")).toBeNull();
    expect(parseSafePublicHttpsUrl("https://127.0.0.1/secret")).toBeNull();
    expect(
      parseSafePublicHttpsUrl("https://169.254.169.254/latest")
    ).toBeNull();
    expect(parseSafePublicHttpsUrl("https://[::1]/secret")).toBeNull();
    expect(
      parseSafePublicHttpsUrl("https://user:pass@nicetoclub.com")
    ).toBeNull();
    expect(parseSafePublicHttpsUrl("javascript:alert(1)")).toBeNull();
  });
});

describe("lookup_background tool", () => {
  it("fetches venue official website metadata and Wikipedia summary for a venue", async () => {
    const tool = createLookupBackgroundTool(async (input) => {
      const url = String(input);
      if (url === "https://nicetoclub.com/") {
        return htmlResponse(
          '<html><head><title>Niceto Club</title><meta name="description" content="Sala icónica de música en vivo y fiestas en Palermo, Buenos Aires desde 1998."></head><body></body></html>'
        );
      }
      if (url.includes("wikidata.org")) {
        return jsonResponse({ search: [] });
      }
      if (url.includes("es.wikipedia.org/w/api.php")) {
        return jsonResponse({ query: { search: [{ title: "Niceto Club" }] } });
      }
      if (
        url.includes("es.wikipedia.org/api/rest_v1/page/summary/Niceto_Club")
      ) {
        return jsonResponse({
          type: "standard",
          title: "Niceto Club",
          extract:
            "Niceto Club es una reconocida sala de conciertos y club nocturno del barrio de Palermo en Buenos Aires.",
          content_urls: {
            desktop: { page: "https://es.wikipedia.org/wiki/Niceto_Club" },
          },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const result = await tool.execute(
      {
        subject: "Niceto Club",
        kind: "venue",
        websiteUrl: "https://nicetoclub.com/",
      },
      context
    );

    expect(result.success).toBe(true);
    expect(result.background?.untrustedBackgroundOnly).toBe(true);
    expect(result.background?.matchConfidence).toBe("confirmed");
    expect(result.background?.snippets).toHaveLength(2);
    expect(result.background?.snippets[0]).toMatchObject({
      sourceDomain: "nicetoclub.com",
      sourceTitle: "Niceto Club",
    });
    expect(result.background?.snippets[1]).toMatchObject({
      sourceDomain: "es.wikipedia.org",
      sourceTitle: "Niceto Club",
    });
  });

  it("resolves cross-language film titles via Wikidata (Los inútiles -> I Vitelloni) and sets matchConfidence based on creator", async () => {
    const mockFetch = async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("cinenacional.com/pelicula/")) {
        return new Response("Not Found", { status: 404 });
      }
      if (url.includes("wbsearchentities")) {
        return jsonResponse({
          search: [
            {
              id: "Q18399",
              label: "I Vitelloni",
              description: "1953 film directed by Federico Fellini",
            },
            { id: "Q16593358", label: "Los inutiles", description: undefined },
          ],
        });
      }
      if (url.includes("wbgetentities") && url.includes("ids=Q18399")) {
        return jsonResponse({
          entities: {
            Q18399: {
              labels: {
                en: { value: "I Vitelloni" },
                es: { value: "Los inútiles" },
              },
              descriptions: {
                en: { value: "1953 film directed by Federico Fellini" },
              },
              sitelinks: {
                enwiki: { title: "I Vitelloni" },
                eswiki: { title: "Los inútiles" },
              },
            },
          },
        });
      }
      if (
        url.includes("en.wikipedia.org/api/rest_v1/page/summary/I_Vitelloni")
      ) {
        return jsonResponse({
          type: "standard",
          title: "I Vitelloni",
          extract:
            "I Vitelloni is a 1953 Italian comedy-drama film directed by Federico Fellini about five aimless young men in a small Adriatic coastal town.",
          content_urls: {
            desktop: { page: "https://en.wikipedia.org/wiki/I_Vitelloni" },
          },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const tool = createLookupBackgroundTool(mockFetch);

    const unverified = await tool.execute(
      { subject: "Los inútiles", kind: "work", workType: "film", locale: "en" },
      context
    );
    expect(unverified.success).toBe(true);
    expect(unverified.background?.matchConfidence).toBe("unverified_title");
    expect(unverified.background?.disclaimer).toContain(
      "not confirmed by the listing"
    );
    expect(unverified.background?.snippets[0]).toMatchObject({
      sourceDomain: "en.wikipedia.org",
      sourceTitle: "I Vitelloni",
    });

    const confirmed = await tool.execute(
      {
        subject: "Los inútiles",
        kind: "work",
        workType: "film",
        creator: "Federico Fellini",
        locale: "en",
      },
      context
    );
    expect(confirmed.success).toBe(true);
    expect(confirmed.background?.matchConfidence).toBe("confirmed");
  });

  it("rejects Wikidata homonyms by entity type (Árbol band vs tree; film vs song)", async () => {
    const tool = createLookupBackgroundTool(async (input) => {
      const url = String(input);
      if (url.includes("cinenacional.com"))
        return new Response("Not Found", { status: 404 });
      if (url.includes("musicbrainz.org")) return jsonResponse({ artists: [] });

      if (
        url.includes("wbsearchentities") &&
        url.includes("search=%C3%81rbol")
      ) {
        return jsonResponse({
          search: [
            {
              id: "Q10884",
              label: "tree",
              description: "perennial woody plant",
            },
            { id: "Q223655", label: "tree", description: "abstract data type" },
            {
              id: "Q9098443",
              label: "Árbol",
              description: "rock band from Argentina",
            },
          ],
        });
      }
      if (url.includes("wbgetentities") && url.includes("ids=Q9098443")) {
        return jsonResponse({
          entities: {
            Q9098443: {
              sitelinks: { eswiki: { title: "Árbol (banda)" } },
            },
          },
        });
      }
      if (
        url.includes(
          "es.wikipedia.org/api/rest_v1/page/summary/%C3%81rbol_(banda)"
        )
      ) {
        return jsonResponse({
          type: "standard",
          title: "Árbol (banda)",
          extract:
            "Árbol es una banda argentina de rock alternativo formada en Haedo en 1994.",
          content_urls: {
            desktop: {
              page: "https://es.wikipedia.org/wiki/%C3%81rbol_(banda)",
            },
          },
        });
      }

      if (url.includes("wbsearchentities") && url.includes("c%C3%ADrculo")) {
        return jsonResponse({
          search: [
            {
              id: "Q2894528",
              label: "Los amantes del círculo polar",
              description: "song performed by La Oreja de Van Gogh",
            },
            {
              id: "Q224985",
              label: "Lovers of the Arctic Circle",
              description: "1998 film directed by Julio Médem",
            },
          ],
        });
      }
      if (url.includes("wbgetentities") && url.includes("ids=Q224985")) {
        return jsonResponse({
          entities: {
            Q224985: {
              sitelinks: { eswiki: { title: "Los amantes del círculo polar" } },
            },
          },
        });
      }
      if (
        url.includes(
          "es.wikipedia.org/api/rest_v1/page/summary/Los_amantes_del_c%C3%ADrculo_polar"
        )
      ) {
        return jsonResponse({
          type: "standard",
          title: "Los amantes del círculo polar",
          extract:
            "Los amantes del círculo polar es una película española de 1998 dirigida por Julio Medem.",
          content_urls: {
            desktop: {
              page: "https://es.wikipedia.org/wiki/Los_amantes_del_c%C3%ADrculo_polar",
            },
          },
        });
      }

      throw new Error(`Unexpected URL: ${url}`);
    });

    const arbol = await tool.execute(
      { subject: "Árbol", kind: "artist", locale: "es" },
      context
    );
    expect(arbol.success).toBe(true);
    expect(arbol.background?.snippets[0]?.sourceTitle).toBe("Árbol (banda)");

    const medem = await tool.execute(
      {
        subject: "Los amantes del círculo polar",
        kind: "work",
        workType: "film",
        locale: "es",
      },
      context
    );
    expect(medem.success).toBe(true);
    expect(medem.background?.snippets[0]?.excerpt).toContain("Julio Medem");
  });

  it("rejects unrelated direct Wikipedia title mismatches when Wikidata misses", async () => {
    const tool = createLookupBackgroundTool(async (input) => {
      const url = String(input);
      if (url.includes("cinenacional.com"))
        return new Response("Not Found", { status: 404 });
      if (url.includes("wikidata.org")) return jsonResponse({ search: [] });
      if (url.includes("wikipedia.org/w/api.php")) {
        return jsonResponse({
          query: { search: [{ title: "The Settlers (2023 film)" }] },
        });
      }
      if (
        url.includes(
          "wikipedia.org/api/rest_v1/page/summary/The_Settlers_(2023_film)"
        )
      ) {
        return jsonResponse({
          type: "standard",
          title: "The Settlers (2023 film)",
          extract:
            "The Settlers (Spanish: Los colonos) is a 2023 Chilean-Argentine drama film.",
        });
      }
      if (url === "https://html.duckduckgo.com/html/") {
        return new Response("", { status: 202 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const result = await tool.execute(
      { subject: "Los inútiles", kind: "work", workType: "film", locale: "en" },
      context
    );
    expect(result).toMatchObject({
      success: false,
      error: "no_background_found",
    });
  });

  it("looks up Argentine films directly on Cinenacional by ASCII slug", async () => {
    const tool = createLookupBackgroundTool(async (input) => {
      const url = String(input);
      if (url === "https://cinenacional.com/pelicula/museo-de-la-subversion") {
        return htmlResponse(`
          <html>
            <head>
              <title>Museo de la subversión (2025) — cinenacional.com</title>
              <meta name="description" content="Documental que parte de un material inédito: en 1985, un grupo de periodistas extranjeros registra una visita guiada a un museo antisubversivo en Palermo.">
            </head>
          </html>
        `);
      }
      if (url.includes("wikidata.org")) return jsonResponse({ search: [] });
      if (url.includes("wikipedia.org"))
        return jsonResponse({ query: { search: [] } });
      throw new Error(`Unexpected URL: ${url}`);
    });

    const result = await tool.execute(
      {
        subject: "Museo de la subversión",
        kind: "work",
        workType: "film",
        locale: "es",
      },
      context
    );

    expect(result.success).toBe(true);
    expect(result.background?.snippets[0]).toMatchObject({
      sourceDomain: "cinenacional.com",
      sourceTitle: "Museo de la subversión (2025)",
      excerpt: expect.stringContaining("periodistas extranjeros"),
    });
  });

  it("looks up independent BA plays on Alternativa Teatral and confirms matching venue", async () => {
    const tool = createLookupBackgroundTool(async (input) => {
      const url = String(input);
      if (url.includes("alternativateatral.com/buscar.asp")) {
        return htmlResponse(`
          <a href="/obra36093-la-pilarcita">La Pilarcita</a>
          <a href="/obra94108-la-pilarcita">La Pilarcita (gira)</a>
        `);
      }
      if (url === "https://www.alternativateatral.com/obra36093-la-pilarcita") {
        return htmlResponse(`
          <html>
            <head>
              <title>La Pilarcita - Alternativa Teatral</title>
              <meta property="og:description" content="Selva, y su enigmática pareja, Horacio, llegan desde la gran ciudad a este remoto pueblo correntino en busca de un milagro.">
            </head>
            <body><div>Sala: El Camarín de las Musas</div></body>
          </html>
        `);
      }
      if (url.includes("wikidata.org")) return jsonResponse({ search: [] });
      if (url.includes("wikipedia.org"))
        return jsonResponse({ query: { search: [] } });
      throw new Error(`Unexpected URL: ${url}`);
    });

    const result = await tool.execute(
      {
        subject: "La Pilarcita",
        kind: "work",
        workType: "theater",
        venueName: "El Camarín de las Musas",
        locale: "es",
      },
      context
    );

    expect(result.success).toBe(true);
    expect(result.background?.matchConfidence).toBe("confirmed");
    expect(result.background?.snippets[0]).toMatchObject({
      sourceDomain: "alternativateatral.com",
      sourceTitle: "La Pilarcita",
      excerpt: expect.stringContaining("pueblo correntino"),
    });
  });

  it("synthesizes Argentine band metadata from MusicBrainz and ignores bare stub entries", async () => {
    const tool = createLookupBackgroundTool(async (input) => {
      const url = String(input);
      if (url.includes("wikidata.org")) return jsonResponse({ search: [] });
      if (url.includes("wikipedia.org"))
        return jsonResponse({ query: { search: [] } });
      if (url.includes("musicbrainz.org/ws/2/artist/")) {
        return jsonResponse({
          artists: [
            {
              id: "stub-id",
              name: "Octafonic",
              score: 95,
            },
            {
              id: "d5b700e5-dbcc-4c4f-8359-e881f0971023",
              name: "Octafonic",
              score: 100,
              type: "Group",
              country: "AR",
              area: { name: "Argentina" },
              disambiguation: "Argentine jazz-rock octet",
              "life-span": { begin: "2013" },
              tags: [
                { name: "jazz rock", count: 3 },
                { name: "progressive rock", count: 2 },
              ],
            },
          ],
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const result = await tool.execute(
      { subject: "Octafonic", kind: "artist", locale: "es" },
      context
    );

    expect(result.success).toBe(true);
    expect(result.background?.matchConfidence).toBe("confirmed");
    expect(result.background?.snippets[0]).toMatchObject({
      sourceDomain: "musicbrainz.org",
      excerpt: expect.stringContaining("jazz rock"),
    });
  });

  it("ignores ticket-seller SEO boilerplate on non-allowlisted ticket URLs and uses allowlisted cultural pages", async () => {
    const tool = createLookupBackgroundTool(async (input) => {
      const url = String(input);
      if (
        url ===
        "https://www.complejoteatral.gob.ar/ver/la-verdadera-historia-de-ricardo-iii"
      ) {
        return htmlResponse(`
          <html>
            <head>
              <title>La verdadera historia de Ricardo III</title>
              <meta property="og:description" content="Versión libre sobre el clásico shakespeariano centrada en la ambición y la intriga política.">
            </head>
          </html>
        `);
      }
      if (url.includes("alternativateatral.com"))
        return new Response("Not found", { status: 404 });
      if (url.includes("wikidata.org")) return jsonResponse({ search: [] });
      if (url.includes("wikipedia.org"))
        return jsonResponse({ query: { search: [] } });
      if (url.includes("html.duckduckgo.com"))
        return new Response("", { status: 202 });
      throw new Error(`Unexpected URL: ${url}`);
    });

    const passlineBlocked = await tool.execute(
      {
        subject: "Unknown Show",
        kind: "work",
        workType: "theater",
        ticketUrl: "https://www.passline.com/eventos/unknown-show-123",
        locale: "es",
      },
      context
    );
    expect(passlineBlocked.success).toBe(false);

    const ctbaAllowed = await tool.execute(
      {
        subject: "La verdadera historia de Ricardo III",
        kind: "work",
        workType: "theater",
        ticketUrl:
          "https://www.complejoteatral.gob.ar/ver/la-verdadera-historia-de-ricardo-iii",
        locale: "es",
      },
      context
    );
    expect(ctbaAllowed.success).toBe(true);
    expect(ctbaAllowed.background?.matchConfidence).toBe("confirmed");
    expect(ctbaAllowed.background?.snippets[0]?.sourceDomain).toBe(
      "complejoteatral.gob.ar"
    );
  });

  it("falls back from es.wikipedia to en.wikipedia for an artist and skips disambiguation pages", async () => {
    const tool = createLookupBackgroundTool(async (input) => {
      const url = String(input);
      if (url.includes("wikidata.org")) return jsonResponse({ search: [] });
      if (url.includes("musicbrainz.org")) return jsonResponse({ artists: [] });
      if (url.includes("es.wikipedia.org/w/api.php")) {
        return jsonResponse({
          query: { search: [{ title: "Juana Molina (desambiguación)" }] },
        });
      }
      if (url.includes("es.wikipedia.org/api/rest_v1/page/summary/")) {
        return jsonResponse({
          type: "disambiguation",
          title: "Juana Molina",
          extract: "Puede referirse a...",
        });
      }
      if (url.includes("en.wikipedia.org/w/api.php")) {
        return jsonResponse({ query: { search: [{ title: "Juana Molina" }] } });
      }
      if (
        url.includes("en.wikipedia.org/api/rest_v1/page/summary/Juana_Molina")
      ) {
        return jsonResponse({
          type: "standard",
          title: "Juana Molina",
          extract:
            "Juana Molina is an Argentine singer-songwriter known for folktronica and experimental indie music.",
          content_urls: {
            desktop: { page: "https://en.wikipedia.org/wiki/Juana_Molina" },
          },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const result = await tool.execute(
      { subject: "Juana Molina", kind: "artist" },
      context
    );

    expect(result.success).toBe(true);
    expect(result.background?.snippets).toEqual([
      expect.objectContaining({
        sourceDomain: "en.wikipedia.org",
        sourceTitle: "Juana Molina",
        excerpt: expect.stringContaining("folktronica"),
      }),
    ]);
  });

  it("falls back to DuckDuckGo Lite with work-type qualifiers when primary sources miss and handles HTTP 202 gracefully", async () => {
    let capturedBody = "";
    const tool = createLookupBackgroundTool(async (input, init) => {
      const url = String(input);
      if (url.includes("cinenacional.com"))
        return new Response("Not Found", { status: 404 });
      if (url.includes("wikidata.org")) return jsonResponse({ search: [] });
      if (url.includes("wikipedia.org"))
        return jsonResponse({ query: { search: [] } });
      if (url === "https://html.duckduckgo.com/html/") {
        capturedBody = String(init?.body ?? "");
        return htmlResponse(`
          <div class="result">
            <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fletterboxd.com%2Ffilm%2Frare-indie-film">Rare Indie Film on Letterboxd</a>
            <a class="result__snippet">A lyrical coming-of-age documentary filmed in coastal Patagonia.</a>
          </div>
        `);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const result = await tool.execute(
      {
        subject: "Rare Indie Film",
        kind: "work",
        workType: "film",
        locale: "en",
      },
      context
    );

    expect(result.success).toBe(true);
    const parsedQuery = new URLSearchParams(capturedBody).get("q") ?? "";
    expect(parsedQuery).toContain("film synopsis");
    expect(parsedQuery).not.toContain("Buenos Aires music");
    expect(result.background?.snippets[0]?.sourceDomain).toBe("letterboxd.com");

    const challenged = createLookupBackgroundTool(async (input) => {
      const url = String(input);
      if (url.includes("html.duckduckgo.com"))
        return new Response("", { status: 202 });
      return jsonResponse({ search: [], query: { search: [] }, artists: [] });
    });
    const empty = await challenged.execute(
      { subject: "Unknown Indie Trio", kind: "artist" },
      context
    );
    expect(empty).toMatchObject({
      success: false,
      error: "no_background_found",
    });
  });

  it("rejects immediately when already aborted", async () => {
    let calls = 0;
    const tool = createLookupBackgroundTool(async () => {
      calls++;
      return jsonResponse({});
    });
    const controller = new AbortController();
    controller.abort();
    await expect(
      tool.execute(
        { subject: "Niceto Club", kind: "venue" },
        { ...context, abortSignal: controller.signal }
      )
    ).rejects.toThrow();
    expect(calls).toBe(0);
  });

  it("looks up films via TMDB with es-AR fallback for Spanish titles, supports v4 Bearer and v3 api_key, and confirms matching director", async () => {
    const authModes: string[] = [];
    const tool = createLookupBackgroundTool({
      tmdbApiKey: () =>
        "eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJ0bWRiLXY0LXRva2VuLTEyMzQ1Njc4OTAxMjM0NTY3ODkwIn0.sig",
      fetchFn: async (input, init) => {
        const url = String(input);
        const auth = (init?.headers as Record<string, string> | undefined)
          ?.Authorization;
        if (auth) authModes.push(auth);
        if (url.includes("cinenacional.com"))
          return new Response("Not Found", { status: 404 });
        if (url.includes("wikidata.org")) return jsonResponse({ search: [] });
        if (url.includes("wikipedia.org"))
          return jsonResponse({ query: { search: [] } });

        if (url.includes("/3/search/movie") && url.includes("language=en-US")) {
          return jsonResponse({ results: [] });
        }
        if (url.includes("/3/search/movie") && url.includes("language=es-AR")) {
          return jsonResponse({
            results: [
              {
                id: 10347,
                title: "Los inútiles",
                original_title: "I vitelloni",
                release_date: "1953-08-26",
                popularity: 25,
              },
            ],
          });
        }
        if (url.includes("/3/movie/10347?language=en-US")) {
          return jsonResponse({
            id: 10347,
            title: "I Vitelloni",
            original_title: "I vitelloni",
            release_date: "1953-08-26",
            popularity: 25,
            overview:
              "Five young men dream of escaping their quiet Adriatic town but struggle to grow up.",
            credits: { crew: [{ job: "Director", name: "Federico Fellini" }] },
          });
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
    });

    const unverified = await tool.execute(
      { subject: "Los inútiles", kind: "work", workType: "film", locale: "en" },
      context
    );
    expect(unverified.success).toBe(true);
    expect(unverified.background?.matchConfidence).toBe("unverified_title");
    expect(unverified.background?.snippets[0]).toMatchObject({
      sourceDomain: "themoviedb.org",
      sourceTitle: "I Vitelloni",
      excerpt: expect.stringContaining("Federico Fellini"),
    });
    expect(authModes[0]).toMatch(/^Bearer /);

    const v3Urls: string[] = [];
    const v3Tool = createLookupBackgroundTool({
      tmdbApiKey: () => "v3-short-api-key",
      fetchFn: async (input) => {
        const url = String(input);
        if (url.includes("api.themoviedb.org")) v3Urls.push(url);
        if (url.includes("cinenacional.com"))
          return new Response("Not Found", { status: 404 });
        if (url.includes("wikidata.org")) return jsonResponse({ search: [] });
        if (url.includes("wikipedia.org"))
          return jsonResponse({ query: { search: [] } });
        if (url.includes("/3/search/movie")) {
          return jsonResponse({
            results: [
              { id: 10347, title: "Los inútiles", release_date: "1953-08-26" },
            ],
          });
        }
        if (url.includes("/3/movie/10347")) {
          return jsonResponse({
            id: 10347,
            title: "Los inútiles",
            release_date: "1953-08-26",
            overview:
              "Cinco jóvenes ociosos en una pequeña ciudad costera de Italia sueñan con irse a Roma.",
            credits: { crew: [{ job: "Director", name: "Federico Fellini" }] },
          });
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
    });
    const confirmed = await v3Tool.execute(
      {
        subject: "Los inútiles",
        kind: "work",
        workType: "film",
        creator: "Federico Fellini",
        locale: "es",
      },
      context
    );
    expect(confirmed.success).toBe(true);
    expect(confirmed.background?.matchConfidence).toBe("confirmed");
    expect(v3Urls.some((u) => u.includes("api_key=v3-short-api-key"))).toBe(
      true
    );
  });

  it("uses Serper Google JSON fallback for local BA musicians, filters social login shells, and skips DDG when Serper succeeds", async () => {
    let ddgCalled = 0;
    const tool = createLookupBackgroundTool({
      serperApiKey: () => "serper-test-key",
      fetchFn: async (input, init) => {
        const url = String(input);
        if (url.includes("wikidata.org")) return jsonResponse({ search: [] });
        if (url.includes("wikipedia.org"))
          return jsonResponse({ query: { search: [] } });
        if (url.includes("musicbrainz.org"))
          return jsonResponse({ artists: [] });
        if (url.includes("html.duckduckgo.com")) {
          ddgCalled++;
          return new Response("", { status: 202 });
        }
        if (url === "https://google.serper.dev/search") {
          expect(
            (init?.headers as Record<string, string> | undefined)?.["X-API-KEY"]
          ).toBe("serper-test-key");
          return jsonResponse({
            organic: [
              {
                title: "Carlos Michelini (@carlosmichelini) • Instagram",
                link: "https://www.instagram.com/carlosmichelini/",
                snippet:
                  "1,200 Followers, 400 Following, 80 Posts - See Instagram photos and videos from Carlos Michelini",
              },
              {
                title: "Carlos Michelini Cuarteto en Prez Jazz",
                link: "https://www.pagina12.com.ar/jazz-carlos-michelini",
                snippet:
                  "El saxofonista porteño Carlos Michelini lidera su cuarteto de jazz contemporáneo en la escena local.",
              },
            ],
          });
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
    });

    const res = await tool.execute(
      { subject: "Carlos Michelini Cuarteto", kind: "artist", locale: "es" },
      context
    );
    expect(res.success).toBe(true);
    expect(ddgCalled).toBe(0);
    expect(res.background?.snippets).toHaveLength(1);
    expect(res.background?.snippets[0]).toMatchObject({
      sourceDomain: "pagina12.com.ar",
      excerpt: expect.stringContaining("saxofonista porteño"),
    });
  });

  it("serves subsequent identical lookups from D1 cache with zero outbound HTTP calls", async () => {
    const { db, dispose } = await freshD1();
    try {
      let fetchCalls = 0;
      const tool = createLookupBackgroundTool({
        getCacheDb: () => db,
        fetchFn: async (input) => {
          fetchCalls++;
          const url = String(input);
          if (url === "https://cinenacional.com/pelicula/hermanados") {
            return htmlResponse(`
              <html><head>
                <title>Hermanados (2026) — cinenacional.com</title>
                <meta name="description" content="Antonio, un joven con síndrome de Down, vive en una habitación de su club de barrio junto a su madre.">
              </head></html>
            `);
          }
          if (url.includes("wikidata.org")) return jsonResponse({ search: [] });
          if (url.includes("wikipedia.org"))
            return jsonResponse({ query: { search: [] } });
          throw new Error(`Unexpected URL: ${url}`);
        },
      });

      const first = await tool.execute(
        { subject: "Hermanados", kind: "work", workType: "film", locale: "es" },
        context
      );
      expect(first.success).toBe(true);
      expect(first.metadata?.cached).toBe(false);
      const callsAfterFirst = fetchCalls;
      expect(callsAfterFirst).toBeGreaterThan(0);

      const second = await tool.execute(
        { subject: "Hermanados", kind: "work", workType: "film", locale: "es" },
        context
      );
      expect(second.success).toBe(true);
      expect(second.metadata?.cached).toBe(true);
      expect(fetchCalls).toBe(callsAfterFirst);
    } finally {
      await dispose();
    }
  });
});
