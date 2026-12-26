import { describe, expect, it } from "vitest";

import {
  SURFACE_COPY_EN,
  SURFACE_COPY_ES,
  UI_MESSAGES_EN,
  UI_MESSAGES_ES,
  type AppLocale,
  type SurfaceCopy,
} from "./index.ts";

interface CopyEntry {
  readonly locale: AppLocale;
  readonly key: string;
  readonly value: string;
}

function collectSurfaceEntries(
  locale: AppLocale,
  copy: SurfaceCopy
): ReadonlyArray<CopyEntry> {
  return [
    {
      locale,
      key: "email.magicLink.subject",
      value: copy.email.magicLink.subject,
    },
    { locale, key: "email.magicLink.title", value: copy.email.magicLink.title },
    {
      locale,
      key: "email.magicLink.body",
      value: copy.email.magicLink.body(15),
    },
    {
      locale,
      key: "email.magicLink.button",
      value: copy.email.magicLink.button,
    },
    {
      locale,
      key: "email.magicLink.ignore",
      value: copy.email.magicLink.ignore,
    },
    {
      locale,
      key: "email.magicLink.footer",
      value: copy.email.magicLink.footer,
    },
    {
      locale,
      key: "telegram.saveUnavailable",
      value: copy.telegram.saveUnavailable,
    },
    {
      locale,
      key: "telegram.unsaveUnavailable",
      value: copy.telegram.unsaveUnavailable,
    },
    {
      locale,
      key: "telegram.loginUnavailable",
      value: copy.telegram.loginUnavailable,
    },
    {
      locale,
      key: "telegram.shareGuidance",
      value: copy.telegram.shareGuidance,
    },
    { locale, key: "telegram.timeTba", value: copy.telegram.timeTba },
    { locale, key: "telegram.locationTba", value: copy.telegram.locationTba },
    { locale, key: "telegram.directions", value: copy.telegram.directions },
    { locale, key: "telegram.venue", value: copy.telegram.venue },
    { locale, key: "telegram.instagram", value: copy.telegram.instagram },
    {
      locale,
      key: "telegram.eventsLead",
      value: copy.telegram.eventsLead(3),
    },
    { locale, key: "telegram.pickLead", value: copy.telegram.pickLead },
  ];
}

function allEntries(): ReadonlyArray<CopyEntry> {
  const uiEs = Object.entries(UI_MESSAGES_ES).map(([key, value]) => ({
    locale: "es" as const,
    key: `ui.${key}`,
    value,
  }));
  const uiEn = Object.entries(UI_MESSAGES_EN).map(([key, value]) => ({
    locale: "en" as const,
    key: `ui.${key}`,
    value,
  }));
  return [
    ...uiEs,
    ...uiEn,
    ...collectSurfaceEntries("es", SURFACE_COPY_ES),
    ...collectSurfaceEntries("en", SURFACE_COPY_EN),
  ];
}

function extractPlaceholders(template: string): ReadonlyArray<string> {
  return [
    ...new Set([...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!)),
  ].sort();
}

const UPPERCASE_SENTINEL_RE = /\b(?:TODO|TBD|FIXME)\b/;
const PLACEHOLDER_SENTINEL_RE = /\blorem ipsum\b|\[placeholder\]/i;

const AI_CLICHE_PATTERNS: ReadonlyArray<{
  readonly label: string;
  readonly pattern: RegExp;
}> = [
  { label: "successfully completed", pattern: /\bsuccessfully completed\b/i },
  { label: "loading data", pattern: /\bloading data\b/i },
  { label: "please wait", pattern: /\bplease wait\b/i },
  { label: "validation error", pattern: /\bvalidation error\b/i },
  { label: "invalid input", pattern: /\binvalid input\b/i },
  {
    label: "your inquiry is important",
    pattern: /\byour inquiry is important\b/i,
  },
  {
    label: "query produced no results",
    pattern: /\bquery produced no results\b/i,
  },
];

/**
 * Flags neutral-Spanish (`tú`) leaks in Rioplatense (`es-AR`, vos) copy.
 * Keeps patterns specific to unambiguous `tú` forms so third-person singular
 * verbs (such as "Busca en el catálogo") do not false-positive.
 */
const NON_RIOPLATENSE_PATTERNS: ReadonlyArray<{
  readonly label: string;
  readonly pattern: RegExp;
}> = [
  { label: "pronoun tú", pattern: /(?:^|[^\p{L}])tú(?=$|[^\p{L}])/iu },
  { label: "contigo", pattern: /(?:^|[^\p{L}])contigo(?=$|[^\p{L}])/iu },
  {
    label: "preposition + ti",
    pattern: /(?:^|[^\p{L}])(?:para|a|de|sin|con)\s+ti(?=$|[^\p{L}])/iu,
  },
  { label: "aquí (use acá)", pattern: /(?:^|[^\p{L}])aquí(?=$|[^\p{L}])/iu },
  {
    label: "tú present verb",
    pattern:
      /(?:^|[^\p{L}])(?:tienes|puedes|quieres|sabes|haces|dices|vienes|eres|necesitas|prefieres|encuentras|buscas|usas|abres|cierras|inicias|revisas|descubres|guardas|envías|intentas|pruebas|eliges|sigues|tocas|escribes|pegas|seleccionas|pones|vuelves|debes|recibes)(?=$|[^\p{L}])/iu,
  },
  {
    label: "tú enclitic imperative",
    pattern:
      /(?:^|[^\p{L}])(?:guárdalos?|ábrelo|míralo|cuéntame|muéstrame|dime|hazlo|ponlo|síguenos|pruébalo|úsalo|conéctalo|revísalo|compártelo|inténtalo|búscalo)(?=$|[^\p{L}])/iu,
  },
  {
    label: "tú UI imperative",
    pattern:
      /(?:^|[.!?¡¿]\s+)(?:Inicia sesión|Revisa tu|Descubre\b|Toca el|Abre\b|Prueba\b|Elige\b|Escribe\b|Pega\b|Conecta\b|Guarda\b|Vuelve\b|Sigue\b|Comparte\b)/u,
  },
];

describe("shared copy catalog", () => {
  it("keeps identical UI message keys across es and en", () => {
    const esKeys = Object.keys(UI_MESSAGES_ES).sort();
    const enKeys = Object.keys(UI_MESSAGES_EN).sort();
    expect(esKeys).toEqual(enKeys);
  });

  it("keeps identical interpolation placeholders across es and en", () => {
    const mismatches: string[] = [];
    for (const key of Object.keys(UI_MESSAGES_ES) as Array<
      keyof typeof UI_MESSAGES_ES
    >) {
      const esParams = extractPlaceholders(UI_MESSAGES_ES[key]);
      const enParams = extractPlaceholders(UI_MESSAGES_EN[key]);
      if (esParams.join(",") !== enParams.join(",")) {
        mismatches.push(
          `${key}: es=[${esParams.join(",")}] vs en=[${enParams.join(",")}]`
        );
      }
    }
    expect(mismatches).toEqual([]);
  });

  it("contains no empty strings or draft sentinels", () => {
    const failures = allEntries()
      .filter(
        ({ value }) =>
          value.trim().length === 0 ||
          UPPERCASE_SENTINEL_RE.test(value) ||
          PLACEHOLDER_SENTINEL_RE.test(value)
      )
      .map(
        ({ locale, key, value }) =>
          `[${locale}] ${key}: ${JSON.stringify(value)}`
      );
    expect(failures).toEqual([]);
  });

  it("blocks boilerplate AI clichés and raw system jargon", () => {
    const failures: string[] = [];
    for (const { locale, key, value } of allEntries()) {
      for (const { label, pattern } of AI_CLICHE_PATTERNS) {
        if (pattern.test(value)) {
          failures.push(`[${locale}] ${key} matched "${label}": ${value}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("keeps Spanish copy in Rioplatense vos", () => {
    const failures: string[] = [];
    for (const { locale, key, value } of allEntries()) {
      if (locale !== "es") continue;
      for (const { label, pattern } of NON_RIOPLATENSE_PATTERNS) {
        if (pattern.test(value)) {
          failures.push(`[${locale}] ${key} matched "${label}": ${value}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });
});
