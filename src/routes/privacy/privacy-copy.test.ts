import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

// AI answers quote one sentence at a time, so no privacy sentence may lean on the one before it
// or promise more than the Telegram bot's own notice says.
const page = readFileSync(new URL("./+page.svelte", import.meta.url), "utf8");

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
      "a privacy notice that says the bot uses AI and that chats may be stored for up to 30 days"
    );
    expect(page).toContain(
      "un aviso de privacidad que dice que el bot usa IA y que los chats pueden guardarse hasta 30 días"
    );
  });
});
