import { UI_MESSAGES_EN, SURFACE_COPY_EN } from "./en.ts";
import {
  UI_MESSAGES_ES,
  SURFACE_COPY_ES,
  type MessageKey,
  type SurfaceCopy,
} from "./es.ts";
import type { AppLocale } from "./locale.ts";

export {
  LOCALE_COOKIE_NAME,
  parseLocaleCookie,
  readBrowserLocale,
  type AppLocale,
} from "./locale.ts";
export {
  SURFACE_COPY_ES,
  UI_MESSAGES_ES,
  type MessageKey,
  type SurfaceCopy,
} from "./es.ts";
export { SURFACE_COPY_EN, UI_MESSAGES_EN } from "./en.ts";

const dictionaries: Record<AppLocale, Readonly<Record<MessageKey, string>>> = {
  es: UI_MESSAGES_ES,
  en: UI_MESSAGES_EN,
};

const surfaceCopies: Record<AppLocale, SurfaceCopy> = {
  es: SURFACE_COPY_ES,
  en: SURFACE_COPY_EN,
};

/**
 * Concurrency-safe bilingual message lookup with `{param}` substitution.
 */
export function t(
  locale: AppLocale,
  key: MessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  const template = dictionaries[locale][key] ?? dictionaries.es[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : match
  );
}

export function getSurfaceCopy(locale: AppLocale): SurfaceCopy {
  return surfaceCopies[locale];
}

export function getDictionaryKeys(): {
  readonly es: ReadonlyArray<string>;
  readonly en: ReadonlyArray<string>;
} {
  return {
    es: Object.keys(UI_MESSAGES_ES).sort(),
    en: Object.keys(UI_MESSAGES_EN).sort(),
  };
}
