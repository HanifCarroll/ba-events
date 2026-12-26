export type AppLocale = "es" | "en";

/**
 * Cookie name retained from the previous Paraglide setup so returning visitors
 * keep their saved language choice without resetting.
 */
export const LOCALE_COOKIE_NAME = "PARAGLIDE_LOCALE";

const LOCALE_COOKIE_RE = /(?:^|;\s*)PARAGLIDE_LOCALE=(es|en)(?:;|$)/;

export function parseLocaleCookie(
  cookieHeader: string | null | undefined
): AppLocale | null {
  if (!cookieHeader) return null;
  const match = LOCALE_COOKIE_RE.exec(cookieHeader);
  if (match?.[1] === "en" || match?.[1] === "es") return match[1];
  return null;
}

/**
 * Reads the active locale in a browser context (cookie first, then `<html lang>`),
 * defaulting to `"es"` during SSR or when no preference is set.
 */
export function readBrowserLocale(): AppLocale {
  if (typeof document === "undefined") return "es";
  const fromCookie = parseLocaleCookie(document.cookie);
  if (fromCookie) return fromCookie;
  const htmlLang = document.documentElement?.lang?.toLowerCase();
  if (htmlLang === "en" || htmlLang?.startsWith("en-")) return "en";
  return "es";
}
