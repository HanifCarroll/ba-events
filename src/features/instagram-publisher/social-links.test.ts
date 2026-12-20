import { expect, it } from "vitest";

import { agendaPathForDraft, socialLink } from "./social-links.ts";

it("adds campaign tags without losing paging or the fragment, or duplicating a tag", () => {
  expect(
    socialLink("/?n=48&utm_source=old#agenda", "draft + 1", "threads")
  ).toBe(
    "https://baeventos.com/?n=48&utm_source=threads&utm_medium=social&utm_campaign=draft+%2B+1#agenda"
  );
});

it("maps publisher draft IDs to their matching agenda routes", () => {
  expect(agendaPathForDraft("hoy-2026-11-30")).toBe("/agenda/hoy");
  expect(agendaPathForDraft("finde-2026-11-28")).toBe("/agenda/fin-de-semana");
  expect(agendaPathForDraft("reel-2026-11-28")).toBe("/agenda/fin-de-semana");
  expect(agendaPathForDraft("gratis-2026-11-30")).toBe("/agenda/gratis");
  expect(agendaPathForDraft("custom-draft")).toBe("/");
});
