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
