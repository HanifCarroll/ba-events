import { SITE_ORIGIN } from "#shared/domain/links.ts";

const browser = typeof document !== "undefined";

export function normalizeBaseUrl(url: string): string {
  return url.replace(/\/+$/, "");
}

export function getSiteUrl(): string {
  if (browser && window.location?.origin) {
    return window.location.origin;
  }

  return SITE_ORIGIN;
}

export function resolveSiteUrl(path: string): string {
  if (/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(path)) {
    return path;
  }

  const base = getSiteUrl();
  if (path.startsWith("/")) {
    return `${base}${path}`;
  }

  return `${base}/${path}`;
}

export function getEventUrl(id: string): string {
  return `${getSiteUrl()}/events/${encodeURIComponent(id)}`;
}
