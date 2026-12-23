/**
 * Canonical domain lists for background enrichment, Exa contents filtering,
 * and trusted event-page classification.
 *
 * Official-page seller authority for Instagram Intake remains explicitly scoped
 * in `src/shared/lib/ticket-sellers.ts` (`TICKET_SELLERS`) so intake verification
 * authority is never silently expanded.
 */

export const TICKET_EVENT_DOMAINS = [
  "passline.com",
  "venti.com.ar",
  "alpogo.com",
  "eventbrite.com.ar",
  "eventbrite.com",
  "entradasba.buenosaires.gob.ar",
  "tickethoy.com",
  "plateanet.com",
  "fanz.com.ar",
  "ticketek.com.ar",
  "allaccess.com.ar",
  "tuentrada.com",
  "entradauno.com",
  "centralticket.net",
  "etickets.com.ar",
] as const;

export const SOCIAL_AND_LINK_SHELL_DOMAINS = [
  // Social & link-in-bio shells (rarely index clean article copy and often hit login walls)
  "instagram.com",
  "facebook.com",
  "tiktok.com",
  "x.com",
  "twitter.com",
  "threads.net",
  "threads.com",
  "linkedin.com",
  "linktr.ee",
  // Video / streaming shells (prefer metadata links rather than page scrapes)
  "youtube.com",
  "youtu.be",
  "open.spotify.com",
  "spotify.com",
  "music.apple.com",
  // Google redirectors
  "google.com",
  "google.com.ar",
] as const;

export function matchesDomainOrSubdomain(
  domain: string,
  list: readonly string[]
): boolean {
  const clean = domain
    .replace(/\.$/, "")
    .replace(/^www\./i, "")
    .toLowerCase();
  return list.some(
    (allowed) => clean === allowed || clean.endsWith(`.${allowed}`)
  );
}

export const LIVENESS_CHECK_KINDS = [
  "luma_api",
  "meetup_page",
  "ticket_or_event_page",
] as const;

export type LivenessCheckKind = (typeof LIVENESS_CHECK_KINDS)[number];

export const UNCHECKABLE_DOMAINS = new Set([
  "instagram.com",
  "facebook.com",
  "fb.me",
  "x.com",
  "twitter.com",
  "tiktok.com",
  "wa.me",
  "whatsapp.com",
  "t.me",
  "telegram.me",
  "linktr.ee",
  "linktree.com",
  "forms.gle",
  "docs.google.com",
  "youtube.com",
  "youtu.be",
  "spotify.com",
  "maps.google.com",
  "maps.app.goo.gl",
  "goo.gl",
]);

export interface LivenessTarget {
  url: string;
  kind: LivenessCheckKind;
  lumaSlug?: string;
}

/** Allow only public HTTPS URLs (blocks SSRF to loopback, private IPv4/IPv6, link-local, or non-https schemes). */
export function parseSafePublicHttpsUrl(
  raw: string | null | undefined
): URL | null {
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (!host || !host.includes(".")) return null;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localdomain") ||
    host.endsWith(".arpa")
  ) {
    return null;
  }
  if (host.startsWith("[") || /^[\d.]+$/.test(host)) return null;
  return parsed;
}

export function domainOf(url: URL): string {
  return url.hostname.replace(/^www\./i, "").toLowerCase();
}

export function lumaSlug(eventUrl: string): string | null {
  try {
    const slug = new URL(eventUrl, "https://luma.com").pathname.replace(
      /^\/+|\/+$/g,
      ""
    );
    return slug && !slug.includes("/") ? slug : null;
  } catch {
    return null;
  }
}

function isUncheckableDomain(domain: string): boolean {
  if (UNCHECKABLE_DOMAINS.has(domain)) return true;
  for (const blocked of UNCHECKABLE_DOMAINS) {
    if (domain.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

function isLumaHost(domain: string): boolean {
  return (
    domain === "luma.com" || domain === "lu.ma" || domain.endsWith(".luma.com")
  );
}

function isMeetupHost(domain: string): boolean {
  return domain === "meetup.com" || domain.endsWith(".meetup.com");
}

export function resolveLivenessTarget(event: {
  source?: string | null;
  ticket_url?: string | null;
  link?: string | null;
}): LivenessTarget | null {
  const candidates = [event.ticket_url, event.link];
  for (const raw of candidates) {
    const parsed = parseSafePublicHttpsUrl(raw);
    if (!parsed) continue;
    const domain = domainOf(parsed);
    if (isUncheckableDomain(domain)) continue;

    if (isLumaHost(domain) || (event.source === "luma" && raw === event.link)) {
      const slug = lumaSlug(parsed.toString());
      if (!slug) continue;
      return {
        url: parsed.toString(),
        kind: "luma_api",
        lumaSlug: slug,
      };
    }

    if (
      isMeetupHost(domain) ||
      (event.source === "meetup" && raw === event.link)
    ) {
      return {
        url: parsed.toString(),
        kind: "meetup_page",
      };
    }

    return {
      url: parsed.toString(),
      kind: "ticket_or_event_page",
    };
  }
  return null;
}
