import { describe, expect, it } from "vitest";

import {
  buildDisplayDescription,
  buildFallbackSummary,
  formatParagraphsDeterministic,
  needsParagraphFormatting,
  pickDescriptionSummary,
  pickDisplayDescription,
  preserveExactTextGuard,
} from "./description-presentation.ts";

describe("description presentation helpers", () => {
  it("preserves paragraph boundaries while cleaning html", () => {
    const input = `
      <p>First paragraph with <strong>detail</strong>.</p>
      <p>Second paragraph line one.<br/>Line two.</p>
    `;

    const output = buildDisplayDescription(input);
    expect(output).toBe(
      "First paragraph with detail.\n\nSecond paragraph line one. Line two."
    );
    expect(
      buildDisplayDescription("First paragraph.&#10;&#10;Second paragraph.")
    ).toBe("First paragraph.\n\nSecond paragraph.");
  });

  it("removes known noisy semantic description prefixes", () => {
    const input =
      "Semantic description for indexing: Intimate jazz night in Palermo.";
    const output = buildDisplayDescription(input);
    expect(output).toBe("Intimate jazz night in Palermo.");
  });

  it("builds short summary fallback from first sentence", () => {
    const input =
      "An energetic indie concert with local bands and visual art installations. Bring friends.\n\nFood trucks on site.";
    const output = buildFallbackSummary(input, 120);
    expect(output).toBe(
      "An energetic indie concert with local bands and visual art installations."
    );
  });

  it("uses locale-first summary fallback chain", () => {
    const summary = pickDescriptionSummary(
      {
        description_summary_es:
          "Fiesta electrónica íntima en un espacio industrial.",
        description_summary_en:
          "Intimate electronic party in an industrial venue.",
      },
      "es"
    );
    expect(summary).toBe("Fiesta electrónica íntima en un espacio industrial.");
  });

  it("falls back to cleaned display text when explicit display fields are absent", () => {
    const display = pickDisplayDescription(
      {
        description_en:
          "<p>Hands-on pottery workshop.</p><p>All materials included.</p>",
      },
      "en"
    );
    expect(display).toBe(
      "Hands-on pottery workshop.\n\nAll materials included."
    );
  });

  it("detects dense blocks and inline credits needing paragraph breaks", () => {
    expect(needsParagraphFormatting(null)).toBe(false);
    expect(needsParagraphFormatting("Short description.")).toBe(false);
    expect(
      needsParagraphFormatting("First paragraph.\n\nSecond paragraph.")
    ).toBe(false);

    const inlineCredits =
      "Muestra de fotografía sobre el agua. Artistas: Ana Uno, Luz Dos. Curaduría: Sol Tres. Sala 2.";
    expect(needsParagraphFormatting(inlineCredits)).toBe(true);

    const longNarrative =
      "Primera oración de más de ochenta caracteres sobre una noche de jazz acústico en Palermo. Segunda oración describiendo el formato íntimo y el repertorio de estándares clásicos con invitados locales.";
    expect(needsParagraphFormatting(longNarrative)).toBe(true);
  });

  it("accepts exact-text paragraph breaks and rejects modified words", () => {
    const original = "First sentence. Second sentence.";
    expect(
      preserveExactTextGuard(original, "First sentence.\n\nSecond sentence.")
    ).toBe("First sentence.\n\nSecond sentence.");
    expect(
      preserveExactTextGuard(
        original,
        "First sentence.\n\n\nSecond sentence.\n"
      )
    ).toBe("First sentence.\n\nSecond sentence.");
    expect(
      preserveExactTextGuard(
        original,
        "First sentence.\n\nUpdated second sentence."
      )
    ).toBeNull();
    expect(
      preserveExactTextGuard(
        original,
        "First.\n\nSec.\n\nTh.\n\nFo.\n\nFi.\n\nSi."
      )
    ).toBeNull();
  });

  it("formats inline credits, logistics, and long narratives deterministically without splitting abbreviations", () => {
    const exhibition =
      "Inauguración de una muestra fotográfica sobre el agua, dirigida por Dir. Sol Pérez en Av. Corrientes. Artistas: Ana Uno, Luz Dos. Curaduría: Sol Tres. Fotogalería del Palacio, primer piso.";
    expect(formatParagraphsDeterministic(exhibition)).toBe(
      "Inauguración de una muestra fotográfica sobre el agua, dirigida por Dir. Sol Pérez en Av. Corrientes.\n\nArtistas: Ana Uno, Luz Dos. Curaduría: Sol Tres.\n\nFotogalería del Palacio, primer piso."
    );

    const narrative =
      "Primera oración de la muestra anual en el barrio. Segunda oración sobre el recorrido visual por la sala principal. Tercera oración explicando la charla abierta con el público. Cuarta oración con detalles de cierre de la temporada.";
    expect(formatParagraphsDeterministic(narrative)).toBe(
      "Primera oración de la muestra anual en el barrio. Segunda oración sobre el recorrido visual por la sala principal.\n\nTercera oración explicando la charla abierta con el público. Cuarta oración con detalles de cierre de la temporada."
    );
  });
});
