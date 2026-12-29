import { afterEach, describe, expect, it, vi } from "vitest";

import {
  LOCALE_COOKIE_NAME,
  parseLocaleCookie,
  readBrowserLocale,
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

function collectStaticEntries(
  locale: AppLocale,
  value: unknown,
  prefix: string
): CopyEntry[] {
  if (typeof value === "string") {
    return [{ locale, key: prefix, value }];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, index) =>
      collectStaticEntries(locale, item, `${prefix}[${index}]`)
    );
  }
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) =>
      collectStaticEntries(locale, item, prefix ? `${prefix}.${key}` : key)
    );
  }
  return [];
}

function collectStructureKeys(value: unknown, prefix: string): string[] {
  if (typeof value === "string" || typeof value === "function") {
    return [`${prefix}:${typeof value}`];
  }
  if (Array.isArray(value)) {
    return [
      `${prefix}:array(${value.length})`,
      ...value.flatMap((item, index) =>
        typeof item === "object" && item !== null
          ? collectStructureKeys(item, `${prefix}[${index}]`)
          : []
      ),
    ];
  }
  if (value && typeof value === "object") {
    return Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .flatMap(([key, item]) =>
        collectStructureKeys(item, prefix ? `${prefix}.${key}` : key)
      );
  }
  return [];
}

function collectFunctionPaths(value: unknown, prefix: string): string[] {
  if (typeof value === "function") {
    return [prefix];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, index) =>
      collectFunctionPaths(item, `${prefix}[${index}]`)
    );
  }
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) =>
      collectFunctionPaths(item, prefix ? `${prefix}.${key}` : key)
    );
  }
  return [];
}

interface SurfaceFunctionSample {
  readonly render: (copy: SurfaceCopy) => string;
  readonly expectedSubstring: string;
}

const SURFACE_FUNCTION_SAMPLES: Readonly<
  Record<string, SurfaceFunctionSample>
> = {
  "email.magicLink.body": {
    render: (copy) => copy.email.magicLink.body(17),
    expectedSubstring: "17",
  },
  "telegram.eventsLead": {
    render: (copy) => copy.telegram.eventsLead(7),
    expectedSubstring: "7",
  },
  "telegram.recommendationFallback.pluralAck": {
    render: (copy) => copy.telegram.recommendationFallback.pluralAck(5),
    expectedSubstring: "5",
  },
  "discovery.venueIndex.eventCount": {
    render: (copy) => copy.discovery.venueIndex.eventCount(4),
    expectedSubstring: "4",
  },
  "discovery.venueIndex.todayBadge": {
    render: (copy) => copy.discovery.venueIndex.todayBadge(2),
    expectedSubstring: "2",
  },
  "discovery.barrioIndex.quietToggle": {
    render: (copy) => copy.discovery.barrioIndex.quietToggle(12),
    expectedSubstring: "12",
  },
  "discovery.barrioIndex.eventCount": {
    render: (copy) => copy.discovery.barrioIndex.eventCount(6),
    expectedSubstring: "6",
  },
  "discovery.barrioIndex.todayBadge": {
    render: (copy) => copy.discovery.barrioIndex.todayBadge(3),
    expectedSubstring: "3",
  },
  "discovery.barrioIndex.venueCount": {
    render: (copy) => copy.discovery.barrioIndex.venueCount(9),
    expectedSubstring: "9",
  },
  "discovery.barrioIndex.upcomingCount": {
    render: (copy) => copy.discovery.barrioIndex.upcomingCount(8),
    expectedSubstring: "8",
  },
  "discovery.barrioIndex.nextDate": {
    render: (copy) => copy.discovery.barrioIndex.nextDate("Vie 27"),
    expectedSubstring: "Vie 27",
  },
  "discovery.barrioMiniMap.weeklyCount": {
    render: (copy) => copy.discovery.barrioMiniMap.weeklyCount(11),
    expectedSubstring: "11",
  },
  "discovery.barrioMiniMap.todaySuffix": {
    render: (copy) => copy.discovery.barrioMiniMap.todaySuffix(2),
    expectedSubstring: "2",
  },
  "discovery.barrioMiniMap.upcomingCount": {
    render: (copy) => copy.discovery.barrioMiniMap.upcomingCount(5),
    expectedSubstring: "5",
  },
  "discovery.barrioMiniMap.nextDateSuffix": {
    render: (copy) => copy.discovery.barrioMiniMap.nextDateSuffix("Sáb 28"),
    expectedSubstring: "Sáb 28",
  },
  "chatSuggestions.differentAreaPrompt": {
    render: (copy) => copy.chatSuggestions.differentAreaPrompt("Almagro"),
    expectedSubstring: "Almagro",
  },
  "chatSuggestions.inNeighborhoodLabel": {
    render: (copy) => copy.chatSuggestions.inNeighborhoodLabel("Palermo"),
    expectedSubstring: "Palermo",
  },
  "discovery.homeVenueCount.over": {
    render: (copy) => copy.discovery.homeVenueCount.over(180),
    expectedSubstring: "180",
  },
  "discovery.homeVenueCount.exact": {
    render: (copy) => copy.discovery.homeVenueCount.exact(140),
    expectedSubstring: "140",
  },
  "discovery.barrioIndexPage.updated": {
    render: (copy) => copy.discovery.barrioIndexPage.updated("26 dic"),
    expectedSubstring: "26 dic",
  },
  "discovery.barrioIndexPage.introWeekly": {
    render: (copy) => copy.discovery.barrioIndexPage.introWeekly(42, 12, 3),
    expectedSubstring: "42",
  },
  "discovery.barrioIndexPage.introUpcoming": {
    render: (copy) => copy.discovery.barrioIndexPage.introUpcoming(9),
    expectedSubstring: "9",
  },
  "discovery.venueIndexPage.updated": {
    render: (copy) => copy.discovery.venueIndexPage.updated("26 dic"),
    expectedSubstring: "26 dic",
  },
  "discovery.venueIndexPage.introActive": {
    render: (copy) =>
      copy.discovery.venueIndexPage.introActive("26 dic", 35, 110, 14),
    expectedSubstring: "110",
  },
  "chatSuggestions.inNeighborhoodPrompt": {
    render: (copy) => copy.chatSuggestions.inNeighborhoodPrompt("Palermo"),
    expectedSubstring: "Palermo",
  },
  "chatAgent.searchStatus.freeSubject": {
    render: (copy) => copy.chatAgent.searchStatus.freeSubject("jazz"),
    expectedSubstring: "jazz",
  },
  "chatAgent.searchStatus.atVenue": {
    render: (copy) => copy.chatAgent.searchStatus.atVenue("Niceto"),
    expectedSubstring: "Niceto",
  },
  "chatAgent.searchStatus.inNearbyBarrios": {
    render: (copy) => copy.chatAgent.searchStatus.inNearbyBarrios("Palermo"),
    expectedSubstring: "Palermo",
  },
  "chatAgent.searchStatus.inBarrios": {
    render: (copy) => copy.chatAgent.searchStatus.inBarrios("Almagro"),
    expectedSubstring: "Almagro",
  },
  "chatAgent.searchStatus.searching": {
    render: (copy) => copy.chatAgent.searchStatus.searching("jazz"),
    expectedSubstring: "jazz",
  },
  "newsletter.signup.successBody": {
    render: (copy) => copy.newsletter.signup.successBody("ana@example.com"),
    expectedSubstring: "ana@example.com",
  },
};

function collectSurfaceFunctionEntries(
  locale: AppLocale,
  copy: SurfaceCopy
): CopyEntry[] {
  return Object.entries(SURFACE_FUNCTION_SAMPLES).map(([path, sample]) => ({
    locale,
    key: `surface.${path}`,
    value: sample.render(copy),
  }));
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
    ...collectStaticEntries("es", SURFACE_COPY_ES, "surface"),
    ...collectStaticEntries("en", SURFACE_COPY_EN, "surface"),
    ...collectSurfaceFunctionEntries("es", SURFACE_COPY_ES),
    ...collectSurfaceFunctionEntries("en", SURFACE_COPY_EN),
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
  { label: "invalid display name", pattern: /\binvalid display name\b/i },
  { label: "nombre inválido", pattern: /\bnombre inválido\b/i },
  {
    label: "feedback submission failed",
    pattern: /\bfeedback submission failed\b/i,
  },
  {
    label: "your inquiry is important",
    pattern: /\byour inquiry is important\b/i,
  },
  {
    label: "query produced no results",
    pattern: /\bquery produced no results\b/i,
  },
  { label: "rate limit", pattern: /\brate limit\b/i },
  { label: "límite de solicitudes", pattern: /\blímite de solicitudes\b/i },
  { label: "securely sign in", pattern: /\bsecurely sign in\b/i },
  { label: "de forma segura", pattern: /\bde forma segura\b/i },
  {
    label: "suscripción confirmada con éxito",
    pattern: /\bsuscripción confirmada con éxito\b/i,
  },
  {
    label: "demasiadas solicitudes / too many requests",
    pattern: /\b(?:demasiadas solicitudes|too many requests)\b/i,
  },
  {
    label: "authentication error / error de autenticación",
    pattern: /\b(?:authentication error|error de autenticación)\b/i,
  },
  {
    label: "magic link / enlace mágico",
    pattern: /\b(?:magic link|enlace mágico)\b/i,
  },
];

/**
 * Enforces VOICE.md anti-vocabulary: clickbait hype, Britishisms, vague filler
 * adverbs, and masculine-only Spanish defaults.
 */
const VOICE_ANTI_VOCABULARY_PATTERNS: ReadonlyArray<{
  readonly label: string;
  readonly locale?: AppLocale;
  readonly pattern: RegExp;
}> = [
  {
    label: "what's on / what is on",
    locale: "en",
    pattern: /\bwhat(?:['’]s|\s+is)\s+on\b/i,
  },
  { label: "the best events", locale: "en", pattern: /\bthe best events\b/i },
  { label: "don't miss", locale: "en", pattern: /\bdon['’]t miss\b/i },
  {
    label: "los mejores eventos",
    locale: "es",
    pattern: /\blos mejores eventos\b/i,
  },
  { label: "imperdible", locale: "es", pattern: /\bimperdible\b/i },
  {
    label: "aventura cultural",
    locale: "es",
    pattern: /\baventura cultural\b/i,
  },
  {
    label: "vague filler adverb",
    locale: "en",
    pattern: /\b(?:cleanly|smoothly|seamlessly|neatly)\b/i,
  },
  {
    label:
      "masculine-only default (bienvenido / anotado / conectado / registrado / suscripto)",
    locale: "es",
    pattern:
      /(?:^|[^\p{L}])(?:bienvenido|anotado|conectado|registrado|suscripto)(?=$|[^\p{L}])/iu,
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
    label: "stiff enviaremos (use mandamos / vamos a mandar)",
    pattern: /(?:^|[^\p{L}])enviaremos(?=$|[^\p{L}])/iu,
  },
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

  it("keeps matching nested surface structures and samples every template function across es and en", () => {
    // Privacy policy prose intentionally groups account details into 1 Spanish
    // paragraph vs 2 English paragraphs; require at least 1 paragraph in both.
    const normalizePrivacyBody = (keys: string[]) =>
      keys.map((entry) =>
        entry.replace(
          /^privacy\.sections\[\d+\]\.body:array\([1-9]\d*\)$/,
          (m) => m.replace(/array\([1-9]\d*\)/, "array(nonempty)")
        )
      );

    expect(
      normalizePrivacyBody(collectStructureKeys(SURFACE_COPY_ES, ""))
    ).toEqual(normalizePrivacyBody(collectStructureKeys(SURFACE_COPY_EN, "")));

    const esFunctions = collectFunctionPaths(SURFACE_COPY_ES, "").sort();
    const enFunctions = collectFunctionPaths(SURFACE_COPY_EN, "").sort();
    expect(esFunctions).toEqual(enFunctions);
    expect(Object.keys(SURFACE_FUNCTION_SAMPLES).sort()).toEqual(esFunctions);

    for (const [path, sample] of Object.entries(SURFACE_FUNCTION_SAMPLES)) {
      expect(sample.render(SURFACE_COPY_ES), `[es] ${path}`).toContain(
        sample.expectedSubstring
      );
      expect(sample.render(SURFACE_COPY_EN), `[en] ${path}`).toContain(
        sample.expectedSubstring
      );
    }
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

  it("blocks VOICE.md anti-vocabulary, hype, and gendered defaults", () => {
    const failures: string[] = [];
    for (const { locale, key, value } of allEntries()) {
      for (const rule of VOICE_ANTI_VOCABULARY_PATTERNS) {
        if (rule.locale && rule.locale !== locale) continue;
        if (rule.pattern.test(value)) {
          failures.push(`[${locale}] ${key} matched "${rule.label}": ${value}`);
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

  it("keeps error copy free of exclamation marks and bare Error/Failed boilerplate", () => {
    const failures: string[] = [];
    const errorKeyRe = /(?:error|invalid|failed|rateLimited|unavailable)/i;
    const bareErrorRe =
      /(?:^\s*(?:Error|Failed)\b|(?:^|\s)(?:Error:|Failed to\b|(?:Action|Sign-in)\s+failed\b))/i;
    const violatesErrorTone = (value: string) =>
      /[!¡]/.test(value) || bareErrorRe.test(value);

    // Negative & positive guard self-check.
    for (const bad of [
      "Error",
      "Failed",
      "Sign-in failed",
      "Error: invalid input",
      "Failed to sign in",
      "Action failed",
      "Error al cargar!",
    ]) {
      expect(violatesErrorTone(bad), `expected guard to reject "${bad}"`).toBe(
        true
      );
    }
    expect(
      violatesErrorTone(
        "We couldn't load this page right now. Try reloading in a moment."
      )
    ).toBe(false);

    for (const { locale, key, value } of allEntries()) {
      if (!errorKeyRe.test(key)) continue;
      if (violatesErrorTone(value)) {
        failures.push(`[${locale}] ${key}: ${value}`);
      }
    }
    expect(failures).toEqual([]);
  });
});

describe("locale cookie and browser detection", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("parses valid PARAGLIDE_LOCALE cookies and ignores invalid values", () => {
    expect(parseLocaleCookie(`${LOCALE_COOKIE_NAME}=en`)).toBe("en");
    expect(parseLocaleCookie(`foo=1; ${LOCALE_COOKIE_NAME}=es; bar=2`)).toBe(
      "es"
    );
    expect(parseLocaleCookie(`${LOCALE_COOKIE_NAME}=fr`)).toBeNull();
    expect(parseLocaleCookie("")).toBeNull();
    expect(parseLocaleCookie(null)).toBeNull();
  });

  it("reads cookie first, falls back to documentElement.lang, and defaults to es", () => {
    expect(readBrowserLocale()).toBe("es");

    vi.stubGlobal("document", {
      cookie: `${LOCALE_COOKIE_NAME}=en`,
      documentElement: { lang: "es" },
    });
    expect(readBrowserLocale()).toBe("en");

    vi.stubGlobal("document", {
      cookie: "",
      documentElement: { lang: "en-US" },
    });
    expect(readBrowserLocale()).toBe("en");

    vi.stubGlobal("document", {
      cookie: "",
      documentElement: { lang: "es-AR" },
    });
    expect(readBrowserLocale()).toBe("es");
  });
});
