interface ExternalEventLike {
  ticket_url: string | null;
  link: string | null;
}

const SOURCE_LABELS: Record<string, string> = {
  passline: "Passline",
  eventbrite: "Eventbrite",
  "ba-tourism": "BA Tourism",
  meetup: "Meetup",
  luma: "Luma",
  venti: "Venti",
  instagram: "Instagram",
};

const KNOWN_URL_HOST_LABELS: ReadonlyArray<readonly [string, string]> = [
  ["instagram.com", "Instagram"],
  ["passline.com", "Passline"],
  ["eventbrite.com", "Eventbrite"],
  ["eventbrite.com.ar", "Eventbrite"],
  ["venti.com.ar", "Venti"],
  ["meetup.com", "Meetup"],
  ["lu.ma", "Luma"],
  ["luma.com", "Luma"],
];

/**
 * What the external URL of an event actually does, derived from the import
 * source. Importers store the event/source page in `ticket_url` for Meetup,
 * Luma and BA Tourism, so the URL alone cannot tell tickets from RSVPs.
 */
export type ExternalActionKind = "tickets" | "rsvp" | "register" | "source";

const SOURCE_ACTION_KINDS: Record<string, ExternalActionKind> = {
  passline: "tickets",
  eventbrite: "tickets",
  venti: "tickets",
  meetup: "rsvp",
  luma: "register",
};

function parseHostname(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function hostMatches(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

export function isInstagramUrl(rawUrl: string | null | undefined): boolean {
  const host = parseHostname(rawUrl);
  return host !== null && hostMatches(host, "instagram.com");
}

export function getSourceLabel(
  source: string | null | undefined
): string | null {
  if (!source) return null;
  return SOURCE_LABELS[source] ?? null;
}

export function getExternalEventUrl(event: ExternalEventLike): string | null {
  return event.ticket_url || event.link || null;
}

export function getExternalActionKind(
  source: string | null | undefined
): ExternalActionKind {
  if (!source) return "source";
  return SOURCE_ACTION_KINDS[source] ?? "source";
}

/**
 * Action kind for the actual destination URL opened by the primary CTA.
 * Paid or ticketed Instagram-sourced events with a non-Instagram `ticket_url`
 * open an external ticket seller or booking page rather than Instagram.
 */
export function getExternalActionKindForEvent(
  event: ExternalEventLike & { readonly source: string | null | undefined }
): ExternalActionKind {
  if (
    event.source === "instagram" &&
    event.ticket_url &&
    !isInstagramUrl(event.ticket_url)
  ) {
    return "tickets";
  }
  return getExternalActionKind(event.source);
}

/**
 * Destination label that matches the URL the button actually opens so an
 * Instagram-sourced event with a Passline/Alpogo/WhatsApp ticket_url never
 * promises "on Instagram".
 */
export function getExternalDestinationLabel(
  source: string | null | undefined,
  externalUrl: string | null | undefined
): string | null {
  if (source === "instagram" && externalUrl && !isInstagramUrl(externalUrl)) {
    const host = parseHostname(externalUrl);
    if (host) {
      for (const [domain, label] of KNOWN_URL_HOST_LABELS) {
        if (hostMatches(host, domain)) return label;
      }
    }
    return null;
  }
  return getSourceLabel(source);
}

/**
 * Analytics `link_type` value for an external action. Stays `ticket` (singular)
 * for tickets to match existing events; other kinds use their action name.
 */
export function getExternalLinkType(kind: ExternalActionKind): string {
  return kind === "tickets" ? "ticket" : kind;
}
