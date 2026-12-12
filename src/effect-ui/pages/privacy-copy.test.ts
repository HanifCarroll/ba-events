import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const page = readFileSync(new URL("./StaticPages.ts", import.meta.url), "utf8");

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
    expect(page.toLowerCase()).not.toContain(phrase.toLowerCase());
  });

  it("names the Telegram notice as the bot shows it", () => {
    expect(page).toContain(
      "The BA Eventos Telegram bot displays a privacy notice stating that it uses AI and may retain chats for up to 30 days."
    );
    expect(page).toContain(
      "El bot de Telegram de BA Eventos usa IA y puede conservar los chats hasta 30 días."
    );
  });
});
