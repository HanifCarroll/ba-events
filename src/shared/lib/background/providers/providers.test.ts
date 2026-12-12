import { describe, expect, it } from "vitest";

import { decodeHtmlEntities, parseSafePublicHttpsUrl } from "../http.ts";
import {
  detectMultiProviderFilmAgreement,
  retrieveBackground,
} from "../retrieve.ts";
import type { BackgroundQueryContext } from "../types.ts";
import {
  fetchAlternativaTeatralSnippet,
  fetchAlternativaVenueSnippet,
} from "./alternativa-teatral.ts";
import { fetchBooksSnippet } from "./books.ts";
import {
  EXA_CONTENTS_URL,
  fetchExaContentsSnippets,
  isEligibleForExaContents,
} from "./exa-contents.ts";
import { fetchItunesMusicSnippet } from "./itunes-music.ts";
import { fetchSerperResults, isSerperSnippetCorroborated } from "./serper.ts";
import { fetchTmdbFilmSnippet } from "./tmdb.ts";
import { fetchTrustedEventPageMatch } from "./trusted-event-page.ts";
import { fetchWikidataWikipediaSnippet } from "./wikidata-wikipedia.ts";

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

const baseWorkCtx = (
  overrides: Partial<BackgroundQueryContext> = {}
): BackgroundQueryContext => ({
  subject: "Synthetic Work",
  kind: "work",
  workType: "theater",
  creator: null,
  locale: "es",
  venueName: null,
  ticketUrl: null,
  websiteUrl: null,
  ...overrides,
});

describe("Tier 0 trusted-event-page provider", () => {
  it("extracts JSON-LD description, durationMinutes, and originalLanguage from BA ticket platforms", async () => {
    const match = await fetchTrustedEventPageMatch(
      "https://www.passline.com/eventos/ciclo-sintetico",
      "Ciclo Sintético",
      async () =>
        htmlResponse(`
          <html>
            <head>
              <title>Ciclo Sintético | Passline</title>
              <script type="application/ld+json">
                {
                  "@type": "TheaterEvent",
                  "description": "Obra íntima de cámara ambientada en un taller de encuadernación porteño.",
                  "duration": "PT1H15M",
                  "inLanguage": "es"
                }
              </script>
            </head>
            <body><nav>Comprá tus entradas ahora</nav></body>
          </html>
        `)
    );

    expect(match).not.toBeNull();
    expect(match?.confirmed).toBe(true);
    expect(match?.snippet.sourceDomain).toBe("passline.com");
    expect(match?.snippet.excerpt).toContain("taller de encuadernación");
    expect(match?.metadata).toMatchObject({
      runtimeMinutes: 75,
      originalLanguage: "es",
      matchSignals: ["ticket_page"],
    });
  });

  it("rejects ticket-seller SEO boilerplate and never falls back to raw HTML on ticket sellers", async () => {
    const match = await fetchTrustedEventPageMatch(
      "https://www.venti.com.ar/evento/demo-123",
      "Demo Show",
      async () =>
        htmlResponse(`
          <html>
            <head>
              <title>Demo Show - Venti</title>
              <meta name="description" content="Venti es la plataforma de entradas digitales para vivir experiencias inolvidables.">
            </head>
            <body><div>Texto suelto de navegación que supera los treinta caracteres fácilmente.</div></body>
          </html>
        `)
    );

    expect(match).toBeNull();
  });

  it("blocks unsafe SSRF redirects and off-allowlist ticket redirects", async () => {
    const redirectToLoopback = await fetchTrustedEventPageMatch(
      "https://venue.example/info",
      "Venue",
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://127.0.0.1/secret" },
        }),
      undefined,
      { allowAnyDomain: true }
    );
    expect(redirectToLoopback).toBeNull();

    const redirectToHttpInternal = await fetchTrustedEventPageMatch(
      "https://venue.example/info",
      "Venue",
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "http://metadata.internal/latest" },
        }),
      undefined,
      { allowAnyDomain: true }
    );
    expect(redirectToHttpInternal).toBeNull();

    const redirectOffAllowlist = await fetchTrustedEventPageMatch(
      "https://www.passline.com/eventos/demo",
      "Demo",
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://untrusted-site.example/phish" },
        }),
      undefined,
      { allowAnyDomain: false }
    );
    expect(redirectOffAllowlist).toBeNull();
  });
});

describe("TMDB film provider", () => {
  it("extracts runtime, original language, genres, YouTube trailer, and confirms on year match", async () => {
    const match = await fetchTmdbFilmSnippet(
      baseWorkCtx({ subject: "Noche de Lluvia 1998", workType: "film" }),
      async (input) => {
        const url = String(input);
        if (url.includes("/3/search/movie")) {
          return jsonResponse({
            results: [
              {
                id: 501,
                title: "Noche de Lluvia",
                release_date: "1998-05-12",
                popularity: 12,
              },
            ],
          });
        }
        if (url.includes("/3/movie/501")) {
          expect(url).toContain("append_to_response=credits,videos");
          return jsonResponse({
            id: 501,
            title: "Noche de Lluvia",
            original_title: "Pioggia di notte",
            release_date: "1998-05-12",
            runtime: 98,
            original_language: "it",
            overview:
              "Un historiador nocturno recorre cines barriales buscando una cinta perdida.",
            genres: [{ name: "Drama" }, { name: "Mystery" }],
            production_countries: [{ iso_3166_1: "IT", name: "Italy" }],
            credits: { crew: [{ job: "Director", name: "Clara Rossi" }] },
            videos: {
              results: [
                {
                  site: "YouTube",
                  type: "Trailer",
                  key: "abc123XYZ9",
                  official: true,
                },
              ],
            },
          });
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
      undefined,
      "synthetic-tmdb-token"
    );

    expect(match).not.toBeNull();
    expect(match?.confirmed).toBe(true);
    expect(match?.metadata).toMatchObject({
      canonicalTitle: "Noche de Lluvia",
      originalTitle: "Pioggia di notte",
      creator: "Clara Rossi",
      year: 1998,
      country: "Italy",
      runtimeMinutes: 98,
      originalLanguage: "it",
      genres: ["Drama", "Mystery"],
      previewLinks: {
        youtubeTrailerUrl: "https://www.youtube.com/watch?v=abc123XYZ9",
      },
      matchSignals: ["tmdb_year_match"],
    });
  });
});

describe("Alternativa Teatral provider", () => {
  it("extracts duration and dramaturgia/dirección credits from obra HTML and supports venue lookups", async () => {
    const mockFetch = async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("objetivo=obras")) {
        return htmlResponse(
          '<a href="/obra111-el-patio-de-atras">El patio de atrás</a>'
        );
      }
      if (url.endsWith("/obra111-el-patio-de-atras")) {
        return htmlResponse(`
          <html>
            <head>
              <title>El patio de atrás - Alternativa Teatral</title>
              <meta property="og:description" content="Tres hermanos reabren una ferretería familiar durante un corte de luz en Boedo.">
            </head>
            <body>
              <div>Sala: Teatro del Pasillo</div>
              <div>Dramaturgia: Lucía Méndez. Duración: 75 minutos. Clasificaciones: Comedia dramática</div>
            </body>
          </html>
        `);
      }
      if (url.includes("objetivo=teatros")) {
        return htmlResponse(
          '<a href="/espacio222-teatro-del-pasillo">Teatro del Pasillo</a>'
        );
      }
      if (url.endsWith("/espacio222-teatro-del-pasillo")) {
        return htmlResponse(`
          <html>
            <head>
              <title>Teatro del Pasillo - Alternativa Teatral</title>
              <meta name="description" content="Sala independiente de Boedo dedicada al teatro contemporáneo y ciclos de dramaturgia local.">
            </head>
          </html>
        `);
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const workMatch = await fetchAlternativaTeatralSnippet(
      baseWorkCtx({
        subject: "El patio de atrás",
        venueName: "Teatro del Pasillo",
      }),
      mockFetch
    );
    expect(workMatch?.confirmed).toBe(true);
    expect(workMatch?.metadata).toMatchObject({
      runtimeMinutes: 75,
      creator: "Lucía Méndez",
      genres: ["Comedia dramática"],
      matchSignals: ["alternativa_venue_match"],
    });

    const venueMatch = await fetchAlternativaVenueSnippet(
      "Teatro del Pasillo",
      mockFetch
    );
    expect(venueMatch?.confirmed).toBe(true);
    expect(venueMatch?.snippet).toMatchObject({
      sourceDomain: "alternativateatral.com",
      sourceTitle: "Teatro del Pasillo",
    });

    const genericOnly = await fetchAlternativaVenueSnippet(
      "Teatro Nuevo",
      async () =>
        htmlResponse('<a href="/espacio99-teatro-viejo">Teatro Viejo</a>')
    );
    expect(genericOnly).toBeNull();
  });
});

describe("Music providers (iTunes Search)", () => {
  it("extracts exact-artist 30s previewUrl and genre from iTunes without self-confirming", async () => {
    const match = await fetchItunesMusicSnippet(
      {
        subject: "Trío Ribera",
        kind: "artist",
        workType: "music",
        creator: null,
        locale: "es",
        venueName: null,
        ticketUrl: null,
        websiteUrl: null,
      },
      async () =>
        jsonResponse({
          results: [
            {
              artistName: "Otro Trío Ribera",
              trackName: "Falso",
              primaryGenreName: "Pop",
              previewUrl: "https://audio-ssl.itunes.apple.com/wrong.m4a",
            },
            {
              artistName: "Trio Ribera",
              trackName: "Costanera Sur",
              primaryGenreName: "Jazz",
              previewUrl: "https://audio-ssl.itunes.apple.com/costanera.m4a",
              artistViewUrl:
                "https://music.apple.com/ar/artist/trio-ribera/12345",
            },
          ],
        })
    );

    expect(match).not.toBeNull();
    expect(match?.confirmed).toBe(false);
    expect(match?.snippet.sourceDomain).toBe("music.apple.com");
    expect(match?.metadata).toMatchObject({
      genres: ["Jazz"],
      previewLinks: {
        audioPreviewUrl: "https://audio-ssl.itunes.apple.com/costanera.m4a",
        appleMusicUrl: "https://music.apple.com/ar/artist/trio-ribera/12345",
      },
    });
  });
});

describe("Books provider (Open Library + Google Books)", () => {
  it("confirms matching title and author from Open Library / Google Books", async () => {
    const match = await fetchBooksSnippet(
      baseWorkCtx({
        subject: "Cartografía del Barrio",
        workType: "literature",
        creator: "Mariana Paz",
      }),
      async (input) => {
        const url = String(input);
        if (url.includes("books/v1/volumes")) {
          return jsonResponse({
            items: [
              {
                volumeInfo: {
                  title: "Cartografía del Barrio",
                  authors: ["Mariana Paz"],
                  publishedDate: "2024-03-01",
                  language: "es",
                  categories: ["Essays"],
                  description:
                    "Ensayos breves sobre arquitectura cotidiana y cafés de esquina en Buenos Aires.",
                  canonicalVolumeLink:
                    "https://books.google.com/books?id=demo1",
                },
              },
            ],
          });
        }
        if (url.includes("openlibrary.org")) {
          return jsonResponse({ docs: [] });
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
      undefined,
      "synthetic-books-key"
    );

    expect(match).not.toBeNull();
    expect(match?.confirmed).toBe(true);
    expect(match?.snippet.sourceDomain).toBe("books.google.com");
    expect(match?.metadata).toMatchObject({
      creator: "Mariana Paz",
      year: 2024,
      originalLanguage: "es",
      genres: ["Essays"],
    });
  });
});

describe("Serper BA domain expansion and preview link capture", () => {
  it("ranks Arte Informado / Rock.com.ar high and extracts Bandcamp/Apple Music URLs", async () => {
    const res = await fetchSerperResults(
      {
        subject: "Ficción Sonora",
        kind: "artist",
        workType: "music",
        creator: null,
        locale: "es",
        venueName: null,
        ticketUrl: null,
        websiteUrl: null,
      },
      async () =>
        jsonResponse({
          organic: [
            {
              title: "Blog random",
              link: "https://example.org/post",
              snippet:
                "Una reseña general sobre conciertos independientes en la ciudad.",
            },
            {
              title: "Ficción Sonora | Bandcamp",
              link: "https://ficcionsonora.bandcamp.com/album/ciudad-abierta",
              snippet:
                "Banda porteña de post-punk y synth wave nacida en Villa Crespo.",
            },
            {
              title: "Ficción Sonora en Rock.com.ar",
              link: "https://rock.com.ar/artistas/ficcion-sonora",
              snippet:
                "Biografía y discografía del proyecto independiente de Buenos Aires.",
            },
          ],
        }),
      undefined,
      "synthetic-serper-key"
    );

    expect(res.snippets).toHaveLength(2);
    expect(res.snippets[0]?.sourceDomain).toBe("ficcionsonora.bandcamp.com");
    expect(res.snippets[1]?.sourceDomain).toBe("rock.com.ar");
    expect(res.previewLinks).toEqual({
      bandcampUrl: "https://ficcionsonora.bandcamp.com/album/ciudad-abierta",
    });
  });

  it("rejects partial Wikipedia film homonyms and unrelated footballer profiles for venues", async () => {
    const mockBichosFetch = async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("wikidata.org")) {
        return jsonResponse({ search: [] });
      }
      if (url.includes("action=query&list=search")) {
        return jsonResponse({
          query: {
            search: [{ title: "Bichos: Una aventura en miniatura" }],
          },
        });
      }
      if (url.includes("page/summary/")) {
        return jsonResponse({
          type: "standard",
          title: "Bichos: Una aventura en miniatura",
          extract:
            "Bichos es una película animada estadounidense de Pixar estrenada en 1998 sobre una colonia de hormigas.",
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const bichosMatch = await fetchWikidataWikipediaSnippet(
      baseWorkCtx({ subject: "Bichos del mar", workType: "film" }),
      mockBichosFetch
    );
    expect(bichosMatch).toBeNull();

    const mockVenueFetch = async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("wbsearchentities")) {
        return jsonResponse({
          search: [
            {
              id: "Q123",
              label: "Biri Biri",
              description: "Gambian footballer (1948–2020)",
            },
          ],
        });
      }
      if (url.includes("action=query&list=search")) {
        return jsonResponse({
          query: { search: [{ title: "Alhaji Momodo Njie" }] },
        });
      }
      if (url.includes("page/summary/")) {
        return jsonResponse({
          type: "standard",
          title: "Alhaji Momodo Njie",
          extract:
            "Alhaji Momodo Njie, conocido como Biri Biri, fue un futbolista gambiano destacado en el Sevilla FC.",
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const venueMatch = await fetchWikidataWikipediaSnippet(
      {
        subject: "Biri Biri",
        kind: "venue",
        creator: null,
        locale: "es",
        venueName: "Biri Biri",
        ticketUrl: null,
        websiteUrl: null,
      },
      mockVenueFetch
    );
    expect(venueMatch).toBeNull();
  });

  it("corroborates non-social Serper matches and multi-provider film matches safely", () => {
    const workCtx = baseWorkCtx({
      subject: "Goya, muchas formas de mirar",
      workType: "talk",
      venueName: "Museo Nacional de Bellas Artes",
    });

    expect(
      isSerperSnippetCorroborated(workCtx, {
        sourceTitle: "Goya, muchas formas de mirar",
        sourceDomain: "amigosdelbellasartes.org.ar",
        sourceUrl:
          "https://amigosdelbellasartes.org.ar/producto/goya-muchas-formas-de-mirar/",
        excerpt: "Visita guiada por la colección permanente del Bellas Artes.",
      })
    ).toBe(true);

    expect(
      isSerperSnippetCorroborated(workCtx, {
        sourceTitle: "Goya, muchas formas de mirar",
        sourceDomain: "instagram.com",
        sourceUrl: "https://www.instagram.com/p/demo/",
        excerpt: "En el Bellas Artes.",
      })
    ).toBe(false);

    expect(
      isSerperSnippetCorroborated(workCtx, {
        sourceTitle: "Goya en Madrid",
        sourceDomain: "example.com",
        sourceUrl: "https://example.com/goya",
        excerpt: "Exposición en otro museo de otra ciudad.",
      })
    ).toBe(false);

    expect(
      detectMultiProviderFilmAgreement(
        "Recen por mí: La historia de Francisco",
        [
          {
            confirmed: false,
            snippet: {
              sourceTitle: "Recen por mí: La historia de Francisco (2025)",
              sourceDomain: "cinenacional.com",
              sourceUrl:
                "https://cinenacional.com/pelicula/recen-por-mi-la-historia-de-francisco",
              excerpt: "Documental argentino.",
            },
            metadata: {
              canonicalTitle: "Recen por mí: La historia de Francisco",
              year: 2025,
            },
          },
          {
            confirmed: false,
            snippet: {
              sourceTitle: "Recen por mí: la historia de Francisco",
              sourceDomain: "themoviedb.org",
              sourceUrl: "https://www.themoviedb.org/movie/1510295",
              excerpt: "Documental sobre Francisco.",
            },
            metadata: {
              canonicalTitle: "Recen por mí: la historia de Francisco",
              year: 2025,
            },
          },
        ]
      )
    ).toBe(true);

    expect(
      detectMultiProviderFilmAgreement("La cena", [
        {
          confirmed: false,
          snippet: {
            sourceTitle: "La cena (2005)",
            sourceDomain: "cinenacional.com",
            sourceUrl: "https://cinenacional.com/pelicula/la-cena",
            excerpt: "Animación argentina de 2005.",
          },
          metadata: { canonicalTitle: "La cena", year: 2005 },
        },
        {
          confirmed: false,
          snippet: {
            sourceTitle: "La cena",
            sourceDomain: "themoviedb.org",
            sourceUrl: "https://www.themoviedb.org/movie/1433680",
            excerpt: "Comedia dramática española de posguerra.",
          },
          metadata: { canonicalTitle: "La cena", year: 2025 },
        },
      ])
    ).toBe(false);
  });

  it("requires whole-word venue matches, excludes Provincia/GBA venues on Alternativa, and drops google.com redirect URLs from Serper", async () => {
    const substringMatch = await fetchAlternativaVenueSnippet(
      "Cc.Bula",
      async () =>
        htmlResponse(
          '<a href="/espacio34-teatro-de-la-fabula">TEATRO DE LA FABULA</a>'
        )
    );
    expect(substringMatch).toBeNull();

    const gbaThenCaba = await fetchAlternativaVenueSnippet(
      "Casa de la Cultura",
      async (input) => {
        const url = String(input);
        if (url.includes("objetivo=teatros")) {
          return htmlResponse(`
          <a href="/espacio2760-casa-municipal-de-la-cultura-de-alte-brown">Casa Municipal de la Cultura de Alte. Brown</a>
          <a href="/espacio12-casa-de-la-cultura">Casa de la Cultura</a>
        `);
        }
        if (url.endsWith("/espacio12-casa-de-la-cultura")) {
          return htmlResponse(`
          <html><head><title>Casa de la Cultura - Alternativa Teatral</title>
          <meta name="description" content="Espacio histórico sobre Avenida de Mayo en Buenos Aires con programación escénica.">
          </head></html>
        `);
        }
        throw new Error(`Unexpected URL: ${url}`);
      }
    );
    expect(gbaThenCaba?.snippet.sourceUrl).toBe(
      "https://www.alternativateatral.com/espacio12-casa-de-la-cultura"
    );

    const serperRes = await fetchSerperResults(
      baseWorkCtx({ subject: "Urquiza Coral", workType: "music" }),
      async () =>
        jsonResponse({
          knowledgeGraph: {
            title: "Urquiza Coral",
            description:
              "Agrupación coral nacida en Villa Urquiza hace cuatro décadas.",
            descriptionLink: "https://www.google.com.ar/search?q=urquiza+coral",
          },
          organic: [
            {
              title: "Urquiza Coral redirect",
              link: "https://www.google.com/goto?url=CAES123",
              snippet: "Concierto coral de fin de año en Villa Urquiza.",
            },
            {
              title: "Encuentros Musicales Urquiza Coral",
              link: "https://cc25.org/eventos/urquiza-coral/",
              snippet:
                "Concierto coral de fin de año en el Centro Cultural 25 de Mayo.",
            },
          ],
        }),
      undefined,
      "synthetic-serper-key"
    );
    expect(serperRes.snippets.map((s) => s.sourceDomain)).toEqual(["cc25.org"]);
  });
});

describe("Exa Contents provider & retrieveBackground expansion", () => {
  it("filters eligible public cultural URLs and rejects social, streaming, ticketing, and private URLs", () => {
    expect(
      isEligibleForExaContents("https://cc25.org/eventos/ciclo-piano/")
    ).toBe(true);
    expect(
      isEligibleForExaContents("https://indiehoy.com/recitales/banda-demo/")
    ).toBe(true);
    expect(
      isEligibleForExaContents(
        "https://arteinformado.com/agenda/f/muestra-sur-123"
      )
    ).toBe(true);

    expect(
      isEligibleForExaContents("https://www.instagram.com/p/abc123/")
    ).toBe(false);
    expect(
      isEligibleForExaContents("https://www.facebook.com/events/12345")
    ).toBe(false);
    expect(
      isEligibleForExaContents("https://www.youtube.com/watch?v=dQw4w9WgXcQ")
    ).toBe(false);
    expect(
      isEligibleForExaContents("https://open.spotify.com/artist/123")
    ).toBe(false);
    expect(
      isEligibleForExaContents("https://www.passline.com/eventos/demo")
    ).toBe(false);
    expect(
      isEligibleForExaContents("https://www.google.com/goto?url=CAES123")
    ).toBe(false);
    expect(isEligibleForExaContents("http://127.0.0.1/secret")).toBe(false);
    expect(
      isEligibleForExaContents("https://169.254.169.254/latest/meta-data/")
    ).toBe(false);
  });

  it("sends single content type text with x-api-key, caps at 2 URLs, and fails open", async () => {
    const seenBodies: Array<{
      url: string;
      headers: HeadersInit | undefined;
      body: unknown;
    }> = [];
    const res = await fetchExaContentsSnippets(
      [
        "https://instagram.com/p/skip",
        "https://cc25.org/eventos/ensamble-sur/",
        "https://indiehoy.com/recitales/ensamble-sur/",
        "https://rock.com.ar/artistas/ensamble-sur",
      ],
      async (input, init) => {
        seenBodies.push({
          url: String(input),
          headers: init?.headers,
          body: init?.body ? JSON.parse(String(init.body)) : null,
        });
        return jsonResponse({
          results: [
            {
              url: "https://cc25.org/eventos/ensamble-sur/",
              title: "Ensamble Sur en Centro Cultural 25 de Mayo",
              text: "Ciclo de música de cámara contemporánea presentado por Ensamble Sur en el Centro Cultural 25 de Mayo con repertorio rioplatense.",
            },
          ],
        });
      },
      undefined,
      "synthetic-exa-key"
    );

    expect(seenBodies).toHaveLength(1);
    expect(seenBodies[0]?.url).toBe(EXA_CONTENTS_URL);
    expect(seenBodies[0]?.headers).toMatchObject({
      "x-api-key": "synthetic-exa-key",
    });
    expect(seenBodies[0]?.body).toEqual({
      urls: [
        "https://cc25.org/eventos/ensamble-sur/",
        "https://indiehoy.com/recitales/ensamble-sur/",
      ],
      text: { maxCharacters: 1800 },
    });
    expect(res.get("https://cc25.org/eventos/ensamble-sur/")?.text).toContain(
      "Centro Cultural 25 de Mayo"
    );

    const missingKeyRes = await fetchExaContentsSnippets(
      ["https://cc25.org/eventos/ensamble-sur/"],
      async () => {
        throw new Error("Should not fetch without API key");
      },
      undefined,
      ""
    );
    expect(missingKeyRes.size).toBe(0);

    const errorRes = await fetchExaContentsSnippets(
      ["https://cc25.org/eventos/ensamble-sur/"],
      async () => jsonResponse({ error: "rate limit" }, 429),
      undefined,
      "synthetic-exa-key"
    );
    expect(errorRes.size).toBe(0);
  });

  it("skips Exa when already confirmed, upgrades unconfirmed Serper snippets on corroboration, and keeps unverified otherwise", async () => {
    let exaCalls = 0;
    const alreadyConfirmed = await retrieveBackground(
      baseWorkCtx({
        subject: "Ensamble Porteño",
        workType: "exhibition",
        venueName: "Centro Cultural Recoleta",
      }),
      {
        serperApiKey: "serper-test",
        exaApiKey: "exa-test",
        fetchFn: async (input) => {
          const url = String(input);
          if (url.includes("wikidata.org") || url.includes("wikipedia.org")) {
            return jsonResponse({ search: [], query: { search: [] } });
          }
          if (url.includes("google.serper.dev")) {
            return jsonResponse({
              organic: [
                {
                  title: "Ensamble Porteño en el Recoleta",
                  link: "https://arteinformado.com/guia/f/ensamble-porteno",
                  snippet:
                    "Muestra colectiva curada en Centro Cultural Recoleta durante noviembre.",
                },
              ],
            });
          }
          if (url === EXA_CONTENTS_URL) {
            exaCalls++;
            return jsonResponse({ results: [] });
          }
          throw new Error(`Unexpected URL: ${url}`);
        },
      }
    );
    expect(alreadyConfirmed.matchConfidence).toBe("confirmed");
    expect(exaCalls).toBe(0);

    const upgraded = await retrieveBackground(
      baseWorkCtx({
        subject: "Ensamble Astral",
        workType: "exhibition",
        venueName: "Fundación Proa",
      }),
      {
        serperApiKey: "serper-test",
        exaApiKey: "exa-test",
        fetchFn: async (input) => {
          const url = String(input);
          if (url.includes("wikidata.org") || url.includes("wikipedia.org")) {
            return jsonResponse({ search: [], query: { search: [] } });
          }
          if (url.includes("google.serper.dev")) {
            return jsonResponse({
              organic: [
                {
                  title: "Ensamble Astral — Agenda Cultural",
                  link: "https://arteinformado.com/agenda/ensamble-astral",
                  snippet:
                    "Instalación sonora y lumínica presentada esta temporada.",
                },
              ],
            });
          }
          if (url === EXA_CONTENTS_URL) {
            return jsonResponse({
              results: [
                {
                  url: "https://arteinformado.com/agenda/ensamble-astral",
                  title: "Ensamble Astral — Agenda Cultural",
                  text: "La exposición Ensamble Astral inaugura en Fundación Proa (La Boca) con piezas cinéticas inéditas.",
                },
              ],
            });
          }
          throw new Error(`Unexpected URL: ${url}`);
        },
      }
    );
    expect(upgraded.matchConfidence).toBe("confirmed");
    expect(upgraded.metadata.matchSignals).toContain(
      "exa_contents_corroborated"
    );
    expect(upgraded.snippets[0]?.excerpt).toContain("Fundación Proa");

    const unconfirmed = await retrieveBackground(
      baseWorkCtx({
        subject: "Ensamble Astral",
        workType: "exhibition",
        venueName: "Fundación Proa",
      }),
      {
        serperApiKey: "serper-test",
        exaApiKey: "exa-test",
        fetchFn: async (input) => {
          const url = String(input);
          if (url.includes("wikidata.org") || url.includes("wikipedia.org")) {
            return jsonResponse({ search: [], query: { search: [] } });
          }
          if (url.includes("google.serper.dev")) {
            return jsonResponse({
              organic: [
                {
                  title: "Ensamble Astral — Agenda Cultural",
                  link: "https://arteinformado.com/agenda/ensamble-astral",
                  snippet:
                    "Instalación sonora y lumínica presentada esta temporada.",
                },
              ],
            });
          }
          if (url === EXA_CONTENTS_URL) {
            return jsonResponse({
              results: [
                {
                  url: "https://arteinformado.com/agenda/ensamble-astral",
                  title: "Ensamble Astral — Agenda Cultural",
                  text: "Proyecto europeo presentado en Madrid sin relación con Buenos Aires ni otras salas locales.",
                },
              ],
            });
          }
          throw new Error(`Unexpected URL: ${url}`);
        },
      }
    );
    expect(unconfirmed.matchConfidence).toBe("unverified_title");
    expect(unconfirmed.metadata.matchSignals ?? []).not.toContain(
      "exa_contents_corroborated"
    );
  });

  it("never cross-contaminates URLs when Exa skips the first URL, blocks trailing-dot/localhost SSRF, and hardens corroboration & Alternativa genres", async () => {
    const partialRes = await fetchExaContentsSnippets(
      ["https://cc25.org/missing", "https://indiehoy.com/found"],
      async () =>
        jsonResponse({
          results: [
            {
              url: "https://indiehoy.com/found",
              title: "Found Page",
              text: "Artículo largo sobre música porteña perteneciente únicamente a Indie Hoy.",
            },
          ],
        }),
      undefined,
      "synthetic-exa-key"
    );
    expect(partialRes.get("https://cc25.org/missing")).toBeUndefined();
    expect(partialRes.get("https://indiehoy.com/found")?.title).toBe(
      "Found Page"
    );

    expect(parseSafePublicHttpsUrl("https://localhost./secret")).toBeNull();
    expect(parseSafePublicHttpsUrl("https://sub.localhost/secret")).toBeNull();
    expect(
      parseSafePublicHttpsUrl("https://metadata.google.internal./")
    ).toBeNull();

    expect(
      decodeHtmlEntities(
        "Hist&oacute;rico de &ntilde;u y &#225;rbol &#xE9;xito"
      )
    ).toBe("Histórico de ñu y árbol éxito");

    // Substring match ("luz" inside "Andaluz", "martin" inside "Martínez"), URL-only match, and organizer surname false positive must be rejected
    expect(
      isSerperSnippetCorroborated(
        baseWorkCtx({ subject: "Luz", venueName: "Teatro San Martín" }),
        {
          sourceTitle: "Flamenco Andaluz",
          sourceDomain: "example.com",
          sourceUrl: "https://example.com/flamenco",
          excerpt: "Entrevista con Juan Martínez en Madrid.",
        }
      )
    ).toBe(false);

    expect(
      isSerperSnippetCorroborated(
        baseWorkCtx({
          subject: "Muestra Urbana",
          venueName: "Centro Cultural Palermo",
        }),
        {
          sourceTitle: "Muestra Urbana en otra ciudad",
          sourceDomain: "example.com",
          sourceUrl: "https://example.com/palermo",
          excerpt: "Recorrido por galerías contemporáneas de Palermo.",
        }
      )
    ).toBe(false);

    expect(
      isSerperSnippetCorroborated(
        baseWorkCtx({
          subject: "Concierto Abierto",
          creator: "Ministerio de Cultura",
        }),
        {
          sourceTitle: "Concierto Abierto",
          sourceDomain: "agenda.example",
          sourceUrl: "https://agenda.example/cultura/concierto",
          excerpt: "Ciclo de primavera con entrada libre en Rosario.",
        }
      )
    ).toBe(false);

    const dirtyAlt = await fetchAlternativaTeatralSnippet(
      baseWorkCtx({
        subject: "Obra Limpia",
        workType: "theater",
        venueName: "Caras y Caretas",
      }),
      async (input) => {
        const url = String(input);
        if (url.includes("buscar.asp")) {
          return htmlResponse('<a href="/obra99-obra-limpia">Obra Limpia</a>');
        }
        return htmlResponse(`
          <html>
            <head><title>Obra Limpia - Alternativa Teatral</title>
            <meta property="og:description" content="Comedia dramática presentada en Caras y Caretas.">
            </head>
            <body>
              <div>Clasificaciones: Drama, Adultos 6 hist&oacute;rico de funciones Centro Cultural Caras y Caretas (2022) Web: https://example.com</div>
            </body>
          </html>
        `);
      }
    );
    expect(dirtyAlt?.metadata?.genres).toEqual(["Drama", "Adultos"]);
  });
});
