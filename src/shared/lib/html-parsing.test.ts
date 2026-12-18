import { describe, expect, it } from "@effect/vitest";

import {
  decodeHtmlEntities,
  extractMetaContent,
  hasBotChallengeBodyMarker,
  isBotChallengeHtml,
  isBotChallengeSnapshot,
  isBotChallengeTitle,
} from "./html-parsing.ts";

describe("shared HTML parsing and bot-challenge detection", () => {
  it("decodes named, hex, and decimal HTML entities in a single pass without double-decoding", () => {
    expect(
      decodeHtmlEntities("M&uacute;sica &amp; Teatro &#8212; &#xA1;Hola!")
    ).toBe("Música & Teatro — ¡Hola!");
    expect(decodeHtmlEntities("&amp;#8212; &amp;#xA1;")).toBe("&#8212; &#xA1;");
  });

  it("extracts meta content regardless of attribute order and preserves inner apostrophes", () => {
    const html1 =
      '<meta property="og:title" content="Rock \'n\' Roll con Guns N\' Roses">';
    const html2 =
      '<meta content="L\'orchestra en Teatro Abierto" name="description">';
    expect(extractMetaContent(html1, "og:title")).toBe(
      "Rock 'n' Roll con Guns N' Roses"
    );
    expect(extractMetaContent(html2, "description")).toBe(
      "L'orchestra en Teatro Abierto"
    );
  });

  it("detects Cloudflare and Imperva bot challenges consistently", () => {
    expect(isBotChallengeTitle("Just a moment...")).toBe(true);
    expect(isBotChallengeTitle("Request Rejected")).toBe(true);
    expect(isBotChallengeTitle("Show de Jazz en Niceto")).toBe(false);
    expect(
      hasBotChallengeBodyMarker("Incapsula incident ID: 12345-67890")
    ).toBe(true);
    expect(
      hasBotChallengeBodyMarker("<script>window._cf_chl_opt = {}</script>")
    ).toBe(true);
    expect(hasBotChallengeBodyMarker("<p>Show en Palermo</p>")).toBe(false);
    expect(
      isBotChallengeHtml(
        "<html><head><title>Attention Required! | Cloudflare</title></head></html>"
      )
    ).toBe(true);
    expect(
      isBotChallengeSnapshot(
        "Checking your browser",
        "Enable JavaScript and cookies to continue"
      )
    ).toBe(true);
    expect(
      isBotChallengeSnapshot("Entradas Teatro Colón", "Sábado 20:00 hs")
    ).toBe(false);
  });
});
