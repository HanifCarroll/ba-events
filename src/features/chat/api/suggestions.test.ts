import { describe, expect, it } from "vitest";

import { generateSuggestions } from "./suggestions.ts";

const results = Array.from({ length: 2 }, () => ({
  categories: [],
  event_kind: null,
  is_free: false,
  price: null,
  venue_neighborhood: "Palermo" as const,
}));

describe("generateSuggestions", () => {
  it.each([
    [undefined, 1, false],
    [1, 1, false],
    [4, 4, false],
    [5, 4, true],
  ] as const)(
    "offers alternatives only if eligible matches (%s) exceed shown matches (%s)",
    (totalMatches, shownMatches, offers) => {
      const suggestions = generateSuggestions({
        originalQuery: "¿Qué hay hoy?",
        toolInput: { timeFilter: "today" },
        results: results.slice(0, 1),
        locale: "es",
        totalMatches,
        shownMatches,
      });
      const alternative = suggestions.find(
        (suggestion) => suggestion.id === "show-alternatives"
      );
      expect(!!alternative).toBe(offers);
      if (offers)
        expect(alternative?.prompt).toBe(
          "muéstrame algunas opciones alternativas"
        );
    }
  );

  it.each([
    ["en", ["tonight", "this weekend", "free only", "in Palermo"]],
    ["es", ["esta noche", "este fin de semana", "solo gratis", "en Palermo"]],
  ] as const)(
    "uses concise %s contextual refinements",
    (locale, expectedPrompts) => {
      const originalQuery =
        locale === "es" ? "música en vivo" : "live music tonight";
      const suggestions = generateSuggestions({
        originalQuery,
        toolInput: { query: originalQuery },
        results,
        locale,
      });

      expect(suggestions.map((suggestion) => suggestion.prompt)).toEqual(
        expectedPrompts
      );
      expect(
        suggestions.every(
          (suggestion) => !suggestion.prompt.includes(originalQuery)
        )
      ).toBe(true);
    }
  );

  it("uses event_kind for single-recommendation vibe refinements", () => {
    const visitPick = generateSuggestions({
      originalQuery: "visita guiada hoy",
      toolInput: { timeFilter: "today" },
      results: [
        {
          categories: [],
          event_kind: "guided_visit",
          is_free: false,
          price: 12000,
          venue_neighborhood: "Almagro",
        },
      ],
      locale: "es",
    });
    expect(visitPick.map((s) => s.id)).toEqual([
      "more-energy",
      "different-area",
      "more-budget",
    ]);

    const dancePick = generateSuggestions({
      originalQuery: "danza",
      toolInput: {},
      results: [
        {
          categories: [],
          event_kind: "dance",
          is_free: true,
          price: 0,
          venue_neighborhood: "Palermo",
        },
      ],
      locale: "en",
    });
    expect(dancePick.map((s) => s.id)).toEqual([
      "more-chill",
      "different-area",
      "more-upscale",
    ]);
  });

  it("proposes constraint-aware relaxations on zero results and never suggests off-scope dining", () => {
    const constrained = generateSuggestions({
      originalQuery: "jazz gratis en Almagro hoy",
      toolInput: {
        query: "jazz",
        neighborhoods: ["Almagro"],
        timeFilter: "today",
        isFree: true,
      },
      results: [],
      locale: "es",
    });

    expect(constrained.map((s) => s.id)).toEqual([
      "relax-neighborhood",
      "relax-time-week",
      "relax-free",
      "browse-all",
    ]);
    expect(
      constrained.some((s) => /gastronom|food|dining/i.test(s.label))
    ).toBe(false);

    const unconstrained = generateSuggestions({
      originalQuery: "ópera submarina",
      toolInput: { query: "ópera submarina" },
      results: [],
      locale: "en",
    });
    expect(unconstrained.map((s) => s.id)).toEqual([
      "tonight",
      "browse-all",
      "category-music",
      "category-theater",
    ]);
    expect(unconstrained.some((s) => /food|dining/i.test(s.label))).toBe(false);
  });
});
