import { describe, expect, it } from "vitest";

import { SURFACE_COPY_EN, SURFACE_COPY_ES } from "#shared/copy/index.ts";

const privacyText = [SURFACE_COPY_EN.privacy, SURFACE_COPY_ES.privacy]
  .flatMap((doc) => [
    doc.title,
    doc.updated,
    doc.intro,
    ...doc.sections.flatMap((section) => [section.title, ...section.body]),
  ])
  .join("\n");

describe("privacy policy copy", () => {
  it.each([
    "that content",
    "ese contenido",
    "this policy",
    "esta política",
    "these rights",
    "estos derechos",
    "these providers",
    "estos proveedores",
    "the date above",
    "below",
    "abajo",
    "outcomes without user IDs",
    "producto sin identificadores",
    "only after",
    "solo después",
    "how AI providers process",
    "cómo los proveedores de IA procesan",
  ])("does not say %s", (phrase) => {
    expect(privacyText.toLowerCase()).not.toContain(phrase.toLowerCase());
  });

  it("names the Telegram notice as the bot shows it", () => {
    expect(privacyText).toContain(
      "The BA Eventos Telegram bot displays a privacy notice stating that it uses AI and may retain chats for up to 30 days."
    );
    expect(privacyText).toContain(
      "El bot de Telegram de BA Eventos usa IA y puede conservar los chats hasta 30 días."
    );
  });
});
