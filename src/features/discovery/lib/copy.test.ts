import { describe, expect, it } from "vitest";

import {
  UI_MESSAGES_EN as english,
  UI_MESSAGES_ES as spanish,
} from "#shared/copy/index.ts";

import about from "./about-copy.json";
import dates from "./date-copy.json";
import englishAgenda from "./english-agenda-copy.json";
import places from "./place-copy.json";
import topics from "./topic-copy.json";

// AI answers quote one sentence at a time, so each sentence of public copy names its own date
// and never points at a position or a section on the page.
const position =
  /\b(arriba|abajo|esta página|esta lista|this page|this list|above|below)\b|«Más adelante»|«Hoy en/i;
const count =
  /\{\{n_(eventos|lugares|salas|semana|gratis|gratis_hoy|proximos|events|venues|free|free_today)\}\}/;
const date =
  /\{\{(hoy|ultimo_dia|viernes|domingo|last_day|friday|sunday|today)\}\}/;
// Interface controls and system error banners, not prose an answer would quote.
const controls = new Set([
  "/messages/es/home_back_to_top",
  "/messages/en/home_back_to_top",
  "/messages/es/page_unavailable",
  "/messages/en/page_unavailable",
  "/messages/es/app_load_view_error",
  "/messages/en/app_load_view_error",
]);

function strings(value: unknown, path: string): [string, string][] {
  if (typeof value === "string") return [[path, value]];
  if (Array.isArray(value))
    return value.flatMap((item, i) => strings(item, `${path}[${i}]`));
  if (value && typeof value === "object")
    return Object.entries(value).flatMap(([key, item]) =>
      strings(item, `${path}/${key}`)
    );
  return [];
}

// The same sentence split fillCopy uses.
const sentences = (text: string) =>
  text.replace("{{frase_hoy}} ", "").split(/(?<=[.!?]) (?=[A-ZÁÉÍÓÚ¿¡])/u);

const copy = strings(
  { about, dates, english: englishAgenda, places, topics },
  ""
);
const messages = strings({ messages: { es: spanish, en: english } }, "").filter(
  ([path]) => !controls.has(path)
);

describe("discovery copy read out of context", () => {
  it("never points at a position or a section on the page", () => {
    expect(
      [...copy, ...messages]
        .filter(([, text]) => position.test(text))
        .map(([path]) => path)
    ).toEqual([]);
  });

  it("dates every sentence that states a current count", () => {
    const undated = copy.flatMap(([path, text]) =>
      sentences(text)
        .filter((sentence) => count.test(sentence) && !date.test(sentence))
        .map((sentence) => `${path}: ${sentence}`)
    );
    expect(undated).toEqual([]);
  });

  it("never uses banned English phrasing such as 'what's on'", () => {
    const banned = /\bwhat(?:['’]s|\s+is)\s+on\b/i;
    expect(
      copy.filter(([, text]) => banned.test(text)).map(([path]) => path)
    ).toEqual([]);
  });

  it("names BA Eventos in every sentence that states a count or the next date", () => {
    const next = /\{\{(proxima_fecha|next_date)\}\}/;
    const unnamed = copy.flatMap(([path, text]) =>
      sentences(text)
        .filter(
          (sentence) =>
            (count.test(sentence) || next.test(sentence)) &&
            !sentence.includes("BA Eventos")
        )
        .map((sentence) => `${path}: ${sentence}`)
    );
    expect(unnamed).toEqual([]);
  });
});

describe("barrio empty text", () => {
  it("keeps every sentence and names BA Eventos, the barrio, and the dates", () => {
    const template = places["/agenda/barrio/{slug}"].empty.replace(
      "lo que hay en {{barrios_vecinos}}, o la",
      "la"
    );
    const values: Record<string, string> = {
      barrio: "Almagro",
      hoy: "martes 1 de diciembre",
      ultimo_dia: "lunes 7 de diciembre",
      proxima_fecha: "miércoles 9 de diciembre",
    };
    const filled = sentences(template).map((sentence) =>
      sentence.replace(
        /\{\{(\w+)\}\}/g,
        (_, key) => values[key] ?? "{{missing}}"
      )
    );
    expect(filled.join(" ")).not.toContain("{{missing}}");
    expect(filled[0]).toBe(
      "BA Eventos no tiene eventos en Almagro entre hoy, martes 1 de diciembre, y el lunes 7 de diciembre."
    );
    expect(filled[1]).toBe(
      "En BA Eventos, la próxima fecha con eventos en Almagro es el miércoles 9 de diciembre."
    );
  });

  it("keeps every English barrio empty sentence and names BA Eventos, the barrio, and the dates", () => {
    const template = places["/en/{barrio}"].empty.replace(
      "check events in {{other_barrios}}, or see",
      "see"
    );
    const values: Record<string, string> = {
      barrio: "Palermo",
      today: "Tuesday, December 1",
      last_day: "Monday, December 7",
      next_date: "Wednesday, December 9",
    };
    const filled = sentences(template).map((sentence) =>
      sentence.replace(
        /\{\{(\w+)\}\}/g,
        (_, key) => values[key] ?? "{{missing}}"
      )
    );
    expect(filled.join(" ")).not.toContain("{{missing}}");
    expect(filled[0]).toBe(
      "BA Eventos has no events listed in Palermo between today, Tuesday, December 1, and Monday, December 7."
    );
    expect(filled[1]).toBe(
      "On BA Eventos, the next date with events in Palermo is Wednesday, December 9."
    );
  });
});
