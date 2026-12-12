import { describe, expect, it } from "vitest";

import { ENRICHMENT_VERSION } from "#shared/lib/background/store.server.ts";
import {
  localizeVibeTag,
  normalizeVibeTags,
} from "#shared/lib/background/tag-labels.ts";
import type { StoredEventBackground } from "#shared/lib/background/types.ts";

import {
  deduplicateEventBackground,
  descriptionBackgroundOverlap,
  formatBackgroundMetadataPills,
  formatLanguageLabel,
  toPublicEventBackground,
} from "./event-background-card.ts";

function storedRow(
  overrides: Partial<StoredEventBackground> = {}
): StoredEventBackground {
  return {
    eventId: "evt-1",
    status: "completed",
    matchConfidence: "confirmed",
    matchSignals: ["multi_provider_film_agreement"],
    entityKeys: ["work:film:hermanados"],
    contextEs:
      "Dos hermanos distanciados regresan a la casa familiar en las sierras.",
    contextEn:
      "Two estranged brothers return to their family home in the hills.",
    structuredFacts: {
      canonicalTitle: "Hermanados",
      creator: "Sebastián Suárez",
      year: 2026,
      durationMinutes: 96,
      originalLanguage: "es",
      genres: [
        "drama",
        "Drama",
        "aventura",
        "animación",
        "presencial",
        "adultos teatro empire hipólito…",
      ],
      genresEn: ["drama", "adventure", "animation"],
      vibeTags: [
        "íntimo",
        "familiar",
        "elegante",
        "adultos 6 hist&oacute;rico de funciones centro cultural caras y caretas (2022)",
      ],
      previewLinks: {
        youtubeTrailerUrl: "https://www.youtube.com/watch?v=demo123",
        bandcampUrl: "https://evil.example/fake-bandcamp",
        audioPreviewUrl: "https://evil.example/untrusted.mp3",
      },
    },
    sources: [
      {
        title: "Cinenacional",
        domain: "spoofed.org",
        url: "https://www.cinenacional.com/pelicula/hermanados",
      },
      {
        title: "TMDB",
        domain: "themoviedb.org",
        url: "https://www.themoviedb.org/movie/1234",
      },
      {
        title: "Duplicate",
        domain: "cinenacional.com",
        url: "https://cinenacional.com/otra",
      },
      { title: "Private", domain: "127.0.0.1", url: "http://127.0.0.1/secret" },
    ],
    searchText: "Drama argentino.",
    sourceFingerprint: "fp-1",
    enrichmentVersion: ENRICHMENT_VERSION,
    error: null,
    enrichedAt: "2026-12-09T00:00:00.000Z",
    updatedAt: "2026-12-09T00:00:00.000Z",
    ...overrides,
  };
}

describe("event-background-card presenter", () => {
  it("returns null for unverified_title, incomplete statuses, or empty summaries", () => {
    expect(toPublicEventBackground(null, "film")).toBeNull();
    expect(
      toPublicEventBackground(
        storedRow({ matchConfidence: "unverified_title" }),
        "film"
      )
    ).toBeNull();
    expect(
      toPublicEventBackground(storedRow({ status: "no_match" }), "film")
    ).toBeNull();
    expect(
      toPublicEventBackground(
        storedRow({ contextEs: null, contextEn: null }),
        "film"
      )
    ).toBeNull();
  });

  it("sanitizes outbound links, strips modality/truncated genres, translates canonical vibes, and omits unmapped free-form vibes", () => {
    const publicBg = toPublicEventBackground(storedRow(), "film");
    expect(publicBg).not.toBeNull();
    expect(publicBg?.eyebrowKind).toBe("film");
    expect(publicBg?.facts.genres).toEqual(["drama", "aventura", "animación"]);
    expect(publicBg?.facts.genresEn).toEqual([
      "drama",
      "adventure",
      "animation",
    ]);
    expect(publicBg?.facts.vibeTags).toEqual(["intimate", "family_friendly"]);
    expect(publicBg?.previewLinks).toEqual({
      youtubeTrailerUrl: "https://www.youtube.com/watch?v=demo123",
    });
    expect(publicBg?.sources.map((s) => s.domain)).toEqual([
      "cinenacional.com",
      "themoviedb.org",
    ]);

    expect(
      formatBackgroundMetadataPills(publicBg!, "Hermanados", "es")
    ).toEqual([
      "96 min",
      "Drama",
      "Aventura",
      "2026",
      "Dir. Sebastián Suárez",
      "Español",
    ]);

    expect(
      formatBackgroundMetadataPills(publicBg!, "Hermanados", "en")
    ).toEqual([
      "96 min",
      "Drama",
      "Adventure",
      "2026",
      "Dir. Sebastián Suárez",
      "Spanish",
    ]);

    expect(
      normalizeVibeTags(
        ["íntimo", "emblemático", "nocturno", "elegante", "palermo"],
        4
      )
    ).toEqual(["intimate", "iconic", "nightlife"]);
    expect(localizeVibeTag("emblemático", "en")).toBe("Iconic");
    expect(localizeVibeTag("elegante", "en")).toBeNull();
  });

  it("translates mixed language codes/names, rejects garbage tags, and avoids festival mislabeling", () => {
    expect(formatLanguageLabel("inglés", "en")).toBe("English");
    expect(formatLanguageLabel("es-AR", "en")).toBe("Spanish");
    expect(formatLanguageLabel("spa", "en")).toBe("Spanish");
    expect(formatLanguageLabel("eng", "es")).toBe("Inglés");
    expect(formatLanguageLabel("und", "en")).toBeNull();
    expect(formatLanguageLabel("instrumental", "en")).toBe("Instrumental");

    const festivalBg = toPublicEventBackground(storedRow(), "festival");
    expect(festivalBg?.eyebrowKind).toBe("other");
  });

  it("omits creator pill when the creator name equals the event title and omits unmapped vibes like live looping", () => {
    const musicBg = toPublicEventBackground(
      storedRow({
        structuredFacts: {
          creator: "Felipe Baldomir",
          originalLanguage: "inglés",
          genres: ["indie folk"],
          genresEn: ["indie folk"],
          vibeTags: ["acústico", "nocturno", "live looping", "elegante"],
          previewLinks: {
            audioPreviewUrl: "https://audio-ssl.itunes.apple.com/preview.m4a",
            appleMusicUrl:
              "https://music.apple.com/ar/artist/felipe-baldomir/123",
            bandcampUrl: "https://felipebaldomir.bandcamp.com/album/live",
          },
        },
      }),
      "music"
    );
    expect(musicBg?.eyebrowKind).toBe("music");
    expect(musicBg?.previewLinks).toEqual({
      audioPreviewUrl: "https://audio-ssl.itunes.apple.com/preview.m4a",
      appleMusicUrl: "https://music.apple.com/ar/artist/felipe-baldomir/123",
      bandcampUrl: "https://felipebaldomir.bandcamp.com/album/live",
    });
    expect(
      formatBackgroundMetadataPills(musicBg!, "Felipe Baldomir", "es")
    ).toEqual(["Indie folk", "Inglés", "Acústico", "Nocturno"]);
    expect(
      formatBackgroundMetadataPills(musicBg!, "Felipe Baldomir", "en")
    ).toEqual(["Indie folk", "English", "Acoustic", "Nightlife"]);
  });

  it("suppresses redundant background blocks without media or work facts, and strips redundant prose when trailers or runtime exist", () => {
    const exhibitionBg = toPublicEventBackground(
      storedRow({
        contextEs:
          "Muestra colectiva de fotografía en blanco y negro que explora el agua como eje visual, desde sus manifestaciones en la naturaleza hasta su huella en la arquitectura. Reúne a siete fotógrafas con curaduría de Dolores Claver.",
        contextEn:
          "A collective black-and-white photography show exploring water as a visual thread, from its forms in nature to its presence in architecture.",
        structuredFacts: {
          genres: ["fotografía", "arte contemporáneo"],
          vibeTags: ["blanco y negro", "colectiva"],
        },
      }),
      "exhibition"
    );
    const listingDescEs =
      "Inauguración de una exposición fotográfica en blanco y negro sobre el agua, desde sus formas en la naturaleza hasta su presencia en la arquitectura. Artistas: Silvana Gallegos y seis fotógrafas más. Curaduría: Dolores Claver.";
    expect(
      descriptionBackgroundOverlap(listingDescEs, exhibitionBg?.contextEs)
    ).toBeGreaterThanOrEqual(0.52);
    expect(
      deduplicateEventBackground(exhibitionBg, { es: listingDescEs })
    ).toBeNull();

    const genuineArtistBio = toPublicEventBackground(
      storedRow({
        contextEs:
          "Cantautor uruguayo radicado en Australia que combina indie folk con grabaciones de campo y bucles en vivo desde su debut solista de 2019.",
        contextEn:
          "Uruguayan singer-songwriter based in Australia blending indie folk with field recordings and live looping since his 2019 solo debut.",
        structuredFacts: {
          genres: ["indie folk"],
          vibeTags: ["acústico"],
        },
      }),
      "music"
    );
    const shortConcertListing =
      "Vuelve a Buenos Aires para presentar su nuevo espectáculo nocturno con invitados locales y repertorio renovado.";
    expect(
      deduplicateEventBackground(genuineArtistBio, { es: shortConcertListing })
    ).toEqual(genuineArtistBio);

    const filmWithTrailer = toPublicEventBackground(
      storedRow({
        contextEs:
          "Documental experimental dirigido por Valentina Carballo donde una hija reconstruye la memoria familiar de su padre, actor de telenovelas de los años noventa.",
        contextEn:
          "Experimental documentary directed by Valentina Carballo where a daughter reconstructs the family memory of her father, a nineties telenovela actor.",
      }),
      "film"
    );
    const matchingFilmListing =
      "Documental experimental dirigido por Valentina Carballo donde una hija reconstruye la memoria familiar de su padre, actor de telenovelas de los años noventa.";
    const stripped = deduplicateEventBackground(filmWithTrailer, {
      es: matchingFilmListing,
    });
    expect(stripped).not.toBeNull();
    expect(stripped?.contextEs).toBeNull();
    expect(stripped?.contextEn).toBeNull();
    expect(stripped?.previewLinks.youtubeTrailerUrl).toBe(
      "https://www.youtube.com/watch?v=demo123"
    );
    expect(stripped?.facts.durationMinutes).toBe(96);
  });
});
