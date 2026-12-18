import { describe, expect, it } from "@effect/vitest";

import {
  decodeHtmlEntities,
  extractMetaContent,
  isBotChallengeHtml,
  isBotChallengeSnapshot,
  isBotChallengeTitle,
} from "./html-parsing.ts";

describe("shared HTML parsing and bot-challenge detection", () => {
  it("decodes named, hex, and decimal HTML entities", () => {
    expect(
      decodeHtmlEntities("M&uacute;sica &amp; Teatro &#8212; &#xA1;Hola!")
    ).toBe("Música & Teatro — ¡Hola!");
  });

  it("extracts meta content regardless of attribute order", () => {
    const html1 = '<meta property="og:title" content="Jazz en Vivo">';
    const html2 = '<meta content="Teatro Abierto" name="description">';
    expect(extractMetaContent(html1, "og:title")).toBe("Jazz en Vivo");
    expect(extractMetaContent(html2, "description")).toBe("Teatro Abierto");
  });

  it("detects Cloudflare and Imperva bot challenges consistently", () => {
    expect(isBotChallengeTitle("Just a moment...")).toBe(true);
    expect(isBotChallengeTitle("Request Rejected")).toBe(true);
    expect(isBotChallengeTitle("Show de Jazz en Niceto")).toBe(false);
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
