import { describe, expect, it, vi } from "vitest";

import { buildDescriptionPresentationFields } from "./description-presentation.server.ts";

describe("bilingual description presentation", () => {
  it("translates both the full display description and the card summary when English is missing", async () => {
    const generateSummary = vi.fn(
      async () => "Fiesta íntima de música electrónica."
    );
    const translate = vi.fn(async (text: string) =>
      text === "Una descripción larga en español."
        ? "A long description in Spanish."
        : "An intimate electronic music party."
    );

    const result = await buildDescriptionPresentationFields(
      {
        description_es: "Una descripción larga en español.",
        description_en: null,
      },
      { generateSummary, translate }
    );

    expect(generateSummary).toHaveBeenCalledWith(
      "Una descripción larga en español.",
      "spanish"
    );
    expect(translate).toHaveBeenCalledWith(
      "Una descripción larga en español.",
      "es-to-en"
    );
    expect(translate).toHaveBeenCalledWith(
      "Fiesta íntima de música electrónica.",
      "es-to-en"
    );
    expect(result.description_display_es).toBe(
      "Una descripción larga en español."
    );
    expect(result.description_display_en).toBe(
      "A long description in Spanish."
    );
    expect(result.description_summary_es).toBe(
      "Fiesta íntima de música electrónica."
    );
    expect(result.description_summary_en).toBe(
      "An intimate electronic music party."
    );
  });

  it("formats dense single-block text, falls back deterministically if LLM alters words, and preserves paragraph breaks in translation", async () => {
    const raw =
      "Muestra de fotografía en blanco y negro sobre el agua. Artistas: Ana Uno y Sol Dos. Curaduría: Luz Tres. Sala del primer piso.";
    const formatParagraphs = vi.fn(
      async () => "Altered text that drops words."
    );
    const translate = vi.fn(async (text: string) =>
      text.includes("\n\n")
        ? "Black-and-white photography show about water.\n\nArtists: Ana Uno and Sol Dos. Curated by: Luz Tres.\n\nFirst-floor gallery."
        : "Photography show."
    );
    const generateSummary = vi.fn(
      async () => "Muestra fotográfica sobre el agua."
    );

    const result = await buildDescriptionPresentationFields(
      { description_es: raw, description_en: null },
      { formatParagraphs, translate, generateSummary }
    );

    expect(formatParagraphs).toHaveBeenCalledWith(raw, "spanish");
    expect(result.description_display_es).toBe(
      "Muestra de fotografía en blanco y negro sobre el agua.\n\nArtistas: Ana Uno y Sol Dos. Curaduría: Luz Tres.\n\nSala del primer piso."
    );
    expect(result.description_display_en).toBe(
      "Black-and-white photography show about water.\n\nArtists: Ana Uno and Sol Dos. Curated by: Luz Tres.\n\nFirst-floor gallery."
    );
  });

  it("translates English-only descriptions to Spanish and fails open when translation returns null", async () => {
    const enOnly = await buildDescriptionPresentationFields(
      {
        description_es: null,
        description_en: "Acoustic indie night in Palermo.",
      },
      {
        translate: vi.fn(async () => "Noche indie acústica en Palermo."),
        generateSummary: vi.fn(async () => "Acoustic indie night."),
      }
    );
    expect(enOnly.description_display_es).toBe(
      "Noche indie acústica en Palermo."
    );
    expect(enOnly.description_display_en).toBe(
      "Acoustic indie night in Palermo."
    );
    expect(enOnly.description_summary_es).toBe(
      "Noche indie acústica en Palermo."
    );

    const failedTranslate = await buildDescriptionPresentationFields(
      { description_es: "Concierto de jazz en vivo.", description_en: null },
      {
        translate: vi.fn(async () => null),
        generateSummary: vi.fn(async () => "Concierto de jazz."),
      }
    );
    expect(failedTranslate.description_display_es).toBe(
      "Concierto de jazz en vivo."
    );
    expect(failedTranslate.description_display_en).toBeNull();
    expect(failedTranslate.description_summary_es).toBe("Concierto de jazz.");
    expect(failedTranslate.description_summary_en).toBeNull();
  });
});
