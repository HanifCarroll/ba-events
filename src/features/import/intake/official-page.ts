/** Preview and commit verify evidence against the official page fetched by the jobs Worker. */
import { load, type CheerioAPI } from "cheerio/slim";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { es } from "date-fns/locale";
import { Clock, Effect, Option } from "effect";

import {
  hasBotChallengeBodyMarker,
  isBotChallengeTitle,
} from "#shared/lib/html-parsing.ts";
import {
  ALTERNATIVA_HOSTS,
  EVENTBRITE_HOSTS,
  isEntradasBaDomain,
  TICKET_SELLERS,
} from "#shared/lib/ticket-sellers.ts";

import {
  clockTokens,
  ENGLISH_MONTHS,
  normalizeEvidenceText,
  SPANISH_WEEKDAYS as WEEKDAYS,
} from "./clock-evidence.ts";
import { normalizeTitle } from "./planning.ts";
import { isOfficialPage, validPublicUrl, type Evidence } from "./schema.ts";
export { TICKET_SELLERS } from "#shared/lib/ticket-sellers.ts";

const MAX_BYTES = 2_097_152;
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;
const MIN_EXCERPT = 8;
// A challenge page shows at most a line or two ("Verifying you are human…"); any event page with a name, date and venue is longer.
const CHALLENGE_TEXT = 200;
const UNREADABLE =
  "the site shows a bot check or an empty page to automated readers; cite another official page";
const MISSING_EXCERPT =
  "Official page evidence must be an excerpt of the page's visible text";
const MISSING_PERFORMANCE =
  "Official page date or time evidence must quote the selected future performance";
const INVALID_FANZ_SELECTION =
  "Official page could not verify the selected future Fanz performance";
const INVALID_EVENTBRITE_SESSION =
  "Official page could not verify a live future Eventbrite session; cite the session's own page";
const EVENTBRITE_LINE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} *\|.+$/u;
export const OFFICIAL_NEXT_DATA =
  'script#__NEXT_DATA__[type="application/json"]:not([src])';
const UNCONFIRMED_HEADING =
  "Official page needs its rendered heading to confirm the show name";
class RenderableReadError extends Error {}

/** Public HTTPS host names only: no IP literals, no single-label or local names. */
export function publicPageUrl(value: string): boolean {
  if (!validPublicUrl(value)) return false;
  const host = new URL(value).hostname.toLowerCase();
  return (
    !host.startsWith("[") &&
    !/^[\d.]+$/.test(host) &&
    !/(^|\.)(local|localhost|internal|lan|home|arpa)$/.test(host)
  );
}

// Social sites, link pages, translators, caches and archives never count, even when a venue or caption points at them.
const NEVER = new Set([
  "instagram.com",
  "facebook.com",
  "fb.com",
  "fb.me",
  "x.com",
  "twitter.com",
  "t.co",
  "tiktok.com",
  "youtube.com",
  "youtu.be",
  "linktr.ee",
  "translate.goog",
  "googleusercontent.com",
  "archive.org",
]);
// shortcut: a small second-level list instead of the Public Suffix List; add a suffix when a venue's site uses another one.
const SECOND_LEVEL = new Set([
  "com.ar",
  "org.ar",
  "net.ar",
  "gob.ar",
  "gov.ar",
  "edu.ar",
  "tur.ar",
  "int.ar",
  "com.br",
  "com.uy",
  "com.mx",
  "com.es",
  "co.uk",
]);
const hostnameKey = (host: string) => host.toLowerCase().replace(/\.$/, "");
/** The registrable domain of a host: `www.teatropicadero.com.ar` → `teatropicadero.com.ar`. */
export function siteOf(host: string): string {
  const labels = hostnameKey(host).split(".");
  return labels
    .slice(SECOND_LEVEL.has(labels.slice(-2).join(".")) ? -3 : -2)
    .join(".");
}
const hostOf = (value: string) => {
  try {
    return new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`)
      .hostname;
  } catch {
    return null;
  }
};
const FANZ_SITE = "fanz.com.ar";
const fanzSubdomain = (host: string) =>
  host.endsWith(`.${FANZ_SITE}`) && host !== `www.${FANZ_SITE}`;
// Fanz tenants and exact-host sellers do not grant authority to other subdomains.
function officialSiteOf(host: string): string {
  const key = hostnameKey(host),
    site = siteOf(key);
  if (ALTERNATIVA_HOSTS.includes(site))
    return key === `www.${site}` ? site : key;
  return site === FANZ_SITE || isEntradasBaDomain(key) ? key : site;
}

/**
 * The sites whose pages count as official for a candidate: the venue's stored website, the ticket link when a post backs
 * it, any site a cited post's caption links to, and the known ticket sellers. Social and wrapper sites never count.
 */
export function officialSites(sources: {
  website?: string | null;
  ticketUrl?: string | null;
  captions?: readonly string[];
}): Set<string> {
  const urls = [
    sources.website,
    sources.ticketUrl,
    ...(sources.captions ?? []).flatMap((caption) =>
      (caption.match(/\b(?:https?:\/\/|www\.)[^\s<>()"']+/gi) ?? []).map(
        (link) => link.replace(/[.,;:!?…]+$/u, "")
      )
    ),
  ];
  const sites = new Set(TICKET_SELLERS);
  for (const url of urls) {
    const host = url && hostOf(url);
    if (host && host.includes(".")) sites.add(officialSiteOf(host));
  }
  for (const site of NEVER) sites.delete(site);
  return sites;
}
export const officialPageAllowed = (
  url: string,
  sites: ReadonlySet<string>
) => {
  const site = officialSiteOf(new URL(url).hostname);
  return !NEVER.has(site) && sites.has(site);
};
export function requireOfficialPageUrl(
  url: string,
  sites: ReadonlySet<string>,
  redirected: boolean
) {
  if (!publicPageUrl(url)) throw new Error("not a public HTTPS page");
  const { hostname } = new URL(url);
  if (redirected && siteOf(hostname) === "queue-it.net")
    throw new Error(
      "the page sits behind a waiting room; cite another official page"
    );
  if (!officialPageAllowed(url, sites))
    throw new Error(
      `${redirected ? "redirected to" : "is on"} ${hostname}, which is not the venue's, organizer's or a ticket seller's site`
    );
}

/** Accent- and case-insensitive, with every whitespace run as one space: words and numbers keep their boundaries. */
export const normalizePageText = normalizeEvidenceText;
/** Ordinary ticket-page titles can use a standalone Spanish `y` as an artist separator. */
const nameText = (value: string) =>
  normalizeTitle(value)
    .split(" ")
    .filter((word) => word !== "y")
    .join(" ");
const TICKET_H1_PREFIX = /^(?:compra tus |tus )?entradas para /;
const TICKET_TITLE_PREFIX = /^comprar entradas para /;
const TITLE_WEEKDAY = `(?:${WEEKDAYS})\\.?`;
const TITLE_DATE = String.raw`(?:0?[1-9]|[12]\d|3[01])/(?:0?[1-9]|1[0-2])(?:/\d{2}(?:\d{2})?)?`;
const DATE_TITLE_PREFIX = new RegExp(
  String.raw`^(?:${TITLE_WEEKDAY}(?: ${TITLE_DATE})?|${TITLE_DATE}) *[:|–—-] *`,
  "u"
);
const withoutDatePrefix = (value: string) =>
  normalizePageText(value).replace(DATE_TITLE_PREFIX, "");
function withoutSellerPrefix(title: string, url: string): string | undefined {
  const site = officialSiteOf(new URL(url).hostname);
  if (!TICKET_SELLERS.includes(site)) return;
  const [, prefix, show] = /^(.+?)\s*[-–—|:]\s*(.+)$/u.exec(title) ?? [];
  const brand = prefix && normalizePageText(prefix).replaceAll(" ", "");
  if (
    brand &&
    (brand === site.split(".")[0] ||
      (ALTERNATIVA_HOSTS.includes(site) && brand === "alternativateatral"))
  )
    return show;
}

const withoutHashtags = (title: string) =>
  title.replace(/(?<![\p{L}\p{M}\p{N}_#])#[\p{L}\p{M}\p{N}_]+/gu, "");
function withoutVenueOrHostSuffix(
  title: string,
  venueName?: string | null,
  url?: string
): string | undefined {
  const text = normalizePageText(title);
  const hostBrand = url
    ? normalizeTitle(siteOf(new URL(url).hostname).split(".")[0]).replaceAll(
        " ",
        ""
      )
    : "";
  const venue = normalizeTitle(venueName ?? "");
  for (const { index } of text.matchAll(/ [-–—|] /gu)) {
    const suffix = normalizeTitle(text.slice(index + 3));
    if (
      suffix &&
      (suffix === venue || suffix.replaceAll(" ", "") === hostBrand)
    )
      return text.slice(0, index);
  }
}
const AGE_RATING =
  /^(?:atp|apto todo publico|\+(?:13|16|18)|sam (?:13|16|18)|r(?:13|16|18))$/;
type Heading = { text: string; withoutRating?: string[]; homeLink?: boolean };
const headingText = (text: string) => text.replace(/\s+/g, " ").trim();
const linksToHome = (href: string | undefined, page: URL, base = page) =>
  !!href?.trim() && URL.parse(href, base)?.href === `${page.origin}/`;
const pageTitleHint = (title: string | null) =>
  title ? ` (page title: ${JSON.stringify(title.slice(0, 255))})` : "";

// React's inline reveal calls: `$RS("S:n","P:m")` moves a segment into a placeholder, `$RC("B:m","S:n")` into a boundary.
const REVEAL =
  /\$RS\(\s*(["'])(S:\d+)\1\s*,\s*(["'])(P:\d+)\3\s*\)|\$RC\(\s*(["'])(B:\d+)\5\s*,\s*(["'])(S:\d+)\7\s*\)/g;

/**
 * Replays the reveal calls of a streamed Next.js/React page in script order, moving each hidden segment where the browser
 * puts it. A segment without a call or a destination stays hidden, and content moved into a still-hidden parent stays hidden.
 */
function revealStreamedSegments($: CheerioAPI) {
  for (const script of $("script:not([src])").toArray()) {
    for (const [, , placed, , placeholder, , boundary, , boundarySegment] of $(
      script
    )
      .text()
      .matchAll(REVEAL)) {
      const segment = $(
        `div[hidden][id="${placed ?? boundarySegment}"]`
      ).first();
      const target = $(`[id="${placeholder ?? boundary}"]`).first();
      if (!segment.length || !target.length) continue;
      if (placeholder) {
        target.replaceWith(segment.contents());
        segment.remove();
        continue;
      }
      // The boundary's fallback runs from its template to the matching `<!--/$-->`; nested boundaries open with `<!--$…-->`.
      type Node = { type: string; data?: string; nextSibling: Node | null };
      const fallback: Node[] = [];
      let node: Node | null = target[0] as unknown as Node;
      let depth = 0;
      for (
        ;
        node && !(node.type === "comment" && node.data === "/$" && depth === 0);
        node = node.nextSibling
      ) {
        if (node.type === "comment")
          depth +=
            node.data === "/$"
              ? -1
              : /^\$[?!~]?$/.test(node.data ?? "")
                ? 1
                : 0;
        fallback.push(node);
      }
      if (!node) continue;
      // Inserted before the template (an element): cheerio's `before` does nothing on a comment node.
      target.before(segment.contents());
      for (const item of fallback) $(item as never).remove();
      segment.remove();
    }
  }
}

type Performance = { text: string; date: string; time: string; title: string };
type EventbriteSession = Performance & { startsAt: number };
type EventbritePage = EventbriteSession | "parent";
type SelectedPerformance = Omit<Performance, "text"> & {
  lines: string[];
  confirmed: boolean;
};
type CinemaDay = {
  date: string;
  tab: string;
  tabsAfter: string;
  visible: string;
  times: string[];
};
type PageRead = {
  url?: string | undefined;
  visible: string;
  title: string | null;
  h1: string | null;
  h1WithoutRating?: string[] | undefined;
  h1WithoutSite?: string | undefined;
  titleName?: string | undefined;
  ogTitle?: string | undefined;
  productName?: string | undefined;
  linkedFanzHosts?: string[] | undefined;
  identityNeedsRender?: "site-heading" | "home-link" | undefined;
  selected?: SelectedPerformance | null | undefined;
  eventbrite?: Option.Option<EventbritePage> | undefined;
  cinema?: CinemaDay | null | undefined;
  calendar?: { host: string; entries: Performance[] } | undefined;
  ticketekRows?: readonly string[] | undefined;
};

const UNAVAILABLE_PERFORMANCE =
  /suspens|suspend|cancel|reprogram|posterg|pospue|pospon/;
const calendarHost = (hostname: string) => hostname.replace(/^www\./, "");
const eventbriteHost = (url: URL) =>
  EVENTBRITE_HOSTS.includes(hostnameKey(url.hostname).replace(/^www\./, ""));
const eventbriteId = (url: URL) =>
  /^\/e\/(?:[^/]+-)?(\d+)\/?$/.exec(url.pathname)?.[1];
const BUENOS_AIRES = "America/Argentina/Buenos_Aires";
const LOCAL_SECOND = "yyyy-MM-dd'T'HH:mm:ss";
type EventbriteDate = { timezone?: unknown; local?: unknown; utc?: unknown };

function eventbriteInstant(
  value: EventbriteDate | undefined,
  requireUtc: boolean
) {
  if (
    value?.timezone !== BUENOS_AIRES ||
    typeof value.local !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(value.local)
  )
    return;
  const instant = fromZonedTime(value.local, BUENOS_AIRES);
  const millis = instant.getTime();
  if (
    !Number.isFinite(millis) ||
    formatInTimeZone(instant, BUENOS_AIRES, LOCAL_SECOND) !== value.local
  )
    return;
  // Compare canonical strings: Date.parse can normalize an impossible UTC date.
  const utc = instant.toISOString();
  if (
    (requireUtc || value.utc !== undefined) &&
    value.utc !== utc &&
    value.utc !== utc.replace(/\.000Z$/, "Z")
  )
    return;
  return { local: value.local, millis };
}

/** Recognize a proven parent, or bind start and end to the requested session. */
function readEventbritePage(
  requested: URL,
  final: URL,
  json: string
): Option.Option<EventbritePage> | undefined {
  const requestedHost = eventbriteHost(requested);
  const finalHost = eventbriteHost(final);
  if (!requestedHost && !finalHost) return;
  const id = eventbriteId(final);
  if (!finalHost || !id) return Option.none();
  try {
    const data = JSON.parse(json) as {
      props?: {
        pageProps?: {
          context?: {
            basicInfo?: {
              id?: unknown;
              name?: unknown;
              isSeries?: unknown;
              isParentEvent?: unknown;
              status?: unknown;
              hideStartDate?: unknown;
              startDate?: EventbriteDate;
              endDate?: EventbriteDate;
            };
          };
        };
      };
    };
    const info = data?.props?.pageProps?.context?.basicInfo;
    if (info?.id !== id) return Option.none();
    if (info.isSeries === true && info.isParentEvent === true)
      return Option.some("parent");
    if (!requestedHost || eventbriteId(requested) !== id) return Option.none();
    if (info.isSeries === false && info.isParentEvent !== true) return;
    if (
      info.isSeries !== true ||
      info.isParentEvent !== false ||
      info.status !== "live" ||
      info.hideStartDate !== false ||
      typeof info.name !== "string" ||
      !info.name.trim()
    )
      return Option.none();
    const start = eventbriteInstant(info.startDate, true);
    const end = eventbriteInstant(info.endDate, false);
    if (!start || !end || end.millis <= start.millis) return Option.none();
    const date = start.local.slice(0, 10),
      time = start.local.slice(11, 16);
    return Option.some({
      date,
      time,
      title: info.name,
      startsAt: start.millis,
      text: `${date} ${time} | ${info.name}`,
    });
  } catch {
    return Option.none();
  }
}

/** Read the Cervantes calendar shape, with no guesses from neighboring shows or dates in the page's prose. */
function calendarPerformances(
  $: CheerioAPI,
  url: URL
): Performance[] | undefined {
  const dayCells = $('table td[id^="li-"]');
  if (!dayCells.find("li .calendar-hora").length) return undefined;
  const performances: Performance[] = [];
  for (const cell of dayCells.toArray()) {
    const date = $(cell).attr("id")!.slice(3);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const midnight = new Date(`${date}T00:00:00Z`);
    if (
      !Number.isFinite(midnight.getTime()) ||
      !midnight.toISOString().startsWith(`${date}T`)
    )
      continue;
    const dayLabel = $(cell).clone();
    dayLabel.find("li").remove();
    if (!matchesWeekday(dayLabel.text(), midnight)) continue;
    for (const entry of $(cell).find("li").toArray()) {
      if ($(entry).closest("td").get(0) !== cell) continue;
      const own = (selector: string) =>
        $(entry)
          .find(selector)
          .filter((_, node) => $(node).closest("li").get(0) === entry);
      const starts = own(".calendar-hora");
      const time =
        starts.length === 1
          ? /^((?:[01]\d|2[0-3]):[0-5]\d)(?:\s*hs?\.?)?$/i.exec(
              starts.text().trim()
            )?.[1]
          : undefined;
      const showLinks = own("a[href]").filter((_, link) => {
        try {
          const target = new URL($(link).attr("href")!, url);
          return (
            publicPageUrl(target.href) &&
            siteOf(target.hostname) === siteOf(url.hostname) &&
            /^\/obra\/[^/]+\/?$/.test(target.pathname)
          );
        } catch {
          return false;
        }
      });
      const title =
        showLinks.length === 1
          ? showLinks.text().replace(/\s+/g, " ").trim()
          : "";
      if (!time || !title) continue;
      const ownText = $(entry).clone();
      ownText.find("li").remove();
      if (UNAVAILABLE_PERFORMANCE.test(normalizePageText(ownText.text())))
        continue;
      // A weekday in the production title isn't a statement about the performance date.
      const showHref = showLinks.attr("href");
      ownText
        .find("a[href]")
        .filter((_, link) => $(link).attr("href") === showHref)
        .remove();
      if (!matchesWeekday(ownText.text(), midnight)) continue;
      performances.push({
        date,
        time,
        title,
        text: `${date} ${time} | ${title}`,
      });
    }
  }
  return performances;
}

function staticHeadings($: CheerioAPI, page: URL): Heading[] {
  const base =
    URL.parse($("base[href]").first().attr("href") ?? "", page) ?? page;
  // Inspect the original children before visibility cleanup can remove siblings of the link.
  const homeLinks = new Set(
    $("h1")
      .filter((_, element) => {
        const contents = $(element)
          .contents()
          .filter(
            (_, node) =>
              node.nodeType !== 8 && (node.nodeType !== 3 || !!node.data.trim())
          );
        return (
          contents.length === 1 &&
          contents.is("a") &&
          linksToHome(contents.attr("href"), page, base)
        );
      })
      .toArray()
  );
  prepareVisibleDom($);
  return $("h1")
    .toArray()
    .map((element) => {
      const text = headingText($(element).text());
      const parts = $(element)
        .contents()
        .toArray()
        .map((node) => ({
          text: $(node).text().trim(),
          element: String(node.type) === "tag",
        }))
        .filter((part) => part.text);
      const withoutRating: string[] = [];
      if (parts.length > 1) {
        for (const index of [0, parts.length - 1]) {
          if (
            parts[index].element &&
            AGE_RATING.test(normalizePageText(parts[index].text))
          ) {
            withoutRating.push(
              parts
                .filter((_, offset) => offset !== index)
                .map((part) => part.text)
                .join(" ")
            );
          }
        }
      }
      return { text, withoutRating, homeLink: homeLinks.has(element) };
    });
}

/** Both arguments have already been normalized. A suffix can contain its own dash separators. */
function withoutSiteSuffix(
  text: string,
  site: string,
  separators = ["-"]
): string | undefined {
  if (!site) return;
  for (const separator of separators) {
    const suffix = ` ${separator} ${site}`;
    if (text.endsWith(suffix)) return text.slice(0, -suffix.length);
  }
}
const SITE_SEPARATORS = ["-", "–", "—", "|"];

const brandKey = (value: string) =>
  normalizeTitle(value).replace(/^(?:\p{L} )+\p{L}$/u, (initials) =>
    initials.replaceAll(" ", "")
  );
function matchesBrand(suffix: string, brand: string): boolean {
  if (!brand) return false;
  if (brandKey(suffix) === brand) return true;
  // One mark among initials can stand in for a letter. Require at least three exact letters around it.
  if (!/^\p{L}(?: \p{L})* \p{S} \p{L}(?: \p{L})*$/u.test(suffix)) return false;
  const styled = Array.from(suffix.replaceAll(" ", "")),
    plain = Array.from(brand);
  return (
    styled.length >= 4 &&
    styled.length === plain.length &&
    styled.every(
      (letter, i) =>
        letter === plain[i] ||
        (/\p{S}/u.test(letter) && /\p{L}/u.test(plain[i]))
    )
  );
}

function identity(
  url: string,
  title: string | null,
  headings: readonly Heading[],
  siteName?: string | null,
  styles?: { sheets: boolean; inline: boolean }
) {
  const documentTitle = normalizePageText(title ?? "");
  const [, left, right] = /^(.*) (?:-|\|) (.+)$/.exec(documentTitle) ?? [];
  const site = normalizePageText(siteName ?? "");
  const brand = brandKey(site);
  const [first, next, ...later] = headings.filter(({ text }) => text.trim());
  const heading = normalizePageText(first?.text ?? "");
  // In `Seller - Event`, the Event heading corroborates the show, not trailing site branding.
  const sellerEventHeading =
    !!heading && withoutSellerPrefix(documentTitle, url) === heading;
  const titleShow = sellerEventHeading
    ? undefined
    : heading === left
      ? right
      : heading === right
        ? left
        : undefined;
  const titleWithoutSite = withoutSiteSuffix(
    documentTitle,
    site,
    SITE_SEPARATORS
  );
  const titleWithoutHeader = sellerEventHeading
    ? undefined
    : withoutSiteSuffix(titleWithoutSite ?? documentTitle, heading);
  const agreesWithHeader = (text: string) =>
    !!titleWithoutHeader &&
    (text === titleWithoutHeader ||
      withoutSiteSuffix(text, heading) === titleWithoutHeader);
  const confirmsHeading = (text: string) => {
    const normalized = normalizePageText(text);
    return normalized === titleShow || agreesWithHeader(normalized);
  };
  const splitSiteHeader =
    !!titleWithoutHeader &&
    (!next || agreesWithHeader(normalizePageText(next.text)));
  const skip =
    !!heading &&
    (heading === site ||
      splitSiteHeader ||
      (!!next && confirmsHeading(next.text)));
  const titleName =
    (splitSiteHeader ? titleWithoutHeader : titleWithoutSite) ??
    (site === right ? left : site === left ? right : undefined) ??
    (right && matchesBrand(right, brand) ? left : undefined);
  const exactTitle = headingText(title ?? "");
  const matchesDocumentTitle = ({ text, homeLink }: Heading) =>
    !homeLink && headingText(text) === exactTitle;
  const homeLinkMatch = first?.homeLink && next && matchesDocumentTitle(next);
  // CSS can hide the apparently corroborating H1 or an intervening heading before it.
  const confirmHomeLink =
    (styles?.sheets || styles?.inline) &&
    !skip &&
    first?.homeLink &&
    (homeLinkMatch || later.some(matchesDocumentTitle));
  const identityNeedsRender: PageRead["identityNeedsRender"] = confirmHomeLink
    ? "home-link"
    : styles?.sheets &&
        (skip || later.some(({ text }) => confirmsHeading(text)))
      ? "site-heading"
      : undefined;
  const chosen = skip || homeLinkMatch ? next : first;
  const h1 = chosen?.text ?? null;
  const normalizedH1 = normalizePageText(h1 ?? "");
  const h1WithoutSite =
    withoutSiteSuffix(normalizedH1, site, SITE_SEPARATORS) ??
    (splitSiteHeader ? withoutSiteSuffix(normalizedH1, heading) : undefined);
  return {
    title,
    h1,
    h1WithoutRating: chosen?.withoutRating,
    h1WithoutSite,
    titleName,
    identityNeedsRender,
  };
}

/** Use the matching Fanz event/date IDs to bind the start time, never JSON descriptions or other performances. */
function selectedFanzPerformance(
  url: URL,
  requested: URL,
  fanz: boolean,
  json: string,
  shown: { visible: string; singleDate: string; rendered: boolean }
): SelectedPerformance | null | undefined {
  const originalSelection = requested.searchParams.getAll("eventDateId");
  const selection = url.searchParams.getAll("eventDateId");
  if (!originalSelection.length && !selection.length) return undefined;
  const changedSelection =
    originalSelection.length > 0 &&
    JSON.stringify(originalSelection) !== JSON.stringify(selection);
  // A redirect that drops or changes a selection on the known route cannot fall back to the general schedule.
  if (changedSelection && requested.pathname.startsWith("/event/")) return null;
  // Recognize the platform from branding or data before validating the route name or event fields.
  let identified =
    fanz ||
    /"https:\/\/(?:white-label-(?:logos|banners)|event-banners)-fanz\.s3\.amazonaws\.com\//.test(
      json
    );
  try {
    const data = JSON.parse(json) as {
      page?: unknown;
      query?: { eventId?: unknown; eventDateId?: unknown };
      props?: {
        pageProps?: {
          whiteLabel?: unknown;
          event?: {
            id?: unknown;
            title?: unknown;
            isExternal?: unknown;
            timezone?: unknown;
            Dates?: unknown;
            isFinished?: unknown;
          };
        };
      };
    };
    const pageProps = data?.props?.pageProps;
    const event = pageProps?.event;
    identified ||=
      (data?.page === "/event/[eventId]" && !!pageProps?.whiteLabel) ||
      (!!event &&
        typeof event === "object" &&
        ((data?.query?.eventId != null &&
          data.query.eventDateId != null &&
          event.id != null &&
          "Dates" in event) ||
          (typeof event.isExternal === "boolean" &&
            typeof event.timezone === "string" &&
            ("Dates" in event || "isFinished" in event))));
    if (!identified) return undefined;
    if (changedSelection) return null;
    const [, slug, eventId] =
      /^\/event\/((\d+)(?:-[^/]+)?)\/?$/.exec(url.pathname) ?? [];
    const [dateId, ...otherDates] = selection;
    if (!eventId || !dateId || !/^\d+$/.test(dateId) || otherDates.length)
      return null;
    if (
      data?.page !== "/event/[eventId]" ||
      data.query?.eventId !== slug ||
      data.query?.eventDateId !== dateId ||
      event?.id !== Number(eventId) ||
      typeof event.title !== "string" ||
      !event.title.trim() ||
      event.isExternal !== false ||
      !Array.isArray(event.Dates) ||
      typeof event.timezone !== "string" ||
      !["America/Buenos_Aires", "America/Argentina/Buenos_Aires"].includes(
        event.timezone
      )
    )
      return null;
    const dates = event.Dates as Array<{
      id?: unknown;
      start?: unknown;
      end?: unknown;
    }>;
    const matches = dates.filter((date) => date?.id === Number(dateId));
    if (matches.length !== 1) return null;
    const [{ start, end }] = matches;
    const iso = (value: unknown): value is string =>
      typeof value === "string" &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
      new Date(value).toISOString() === value;
    if (
      !iso(start) ||
      !iso(end) ||
      end < start ||
      Date.parse(start) <= Date.now() ||
      Date.parse(end) - Date.parse(start) >= 86_400_000
    )
      return null;
    const format = (value: string, pattern: string) =>
      formatInTimeZone(value, "America/Argentina/Buenos_Aires", pattern, {
        locale: es,
      });
    // The rendered range can end the next morning, but its one displayed date is the start date.
    const date = format(start, "yyyy-MM-dd");
    const time = format(start, "HH:mm");
    const range = `${time} - ${format(end, "HH:mm")}`;
    const picker = `Empieza el ${format(start, "EEE dd 'de' MMM yyyy")} ${range} hs`;
    // Some Fanz pages show a weekday period and an explicit start label, without a trailing unit.
    const labeledPickers = new Set(
      ["d", "dd"].map(
        (day) =>
          `Empieza el ${format(start, `EEE'.' ${day} 'de' MMM yyyy`)} a las ${range}`
      )
    );
    const visibleLines = new Set(
      shown.visible.split(/\r\n?|\n/).map(normalizePageText)
    );
    const lines = [...labeledPickers].filter((line) =>
      visibleLines.has(normalizePageText(line))
    );
    if (normalizePageText(shown.visible).includes(normalizePageText(picker)))
      lines.push(picker);
    // A single-date card has a different visible line; only its own date-and-start block can verify it.
    const card = `${format(start, "EEEE, d 'de' MMMM")} ${range} hs`;
    if (normalizePageText(shown.singleDate) === normalizePageText(card))
      lines.push(shown.singleDate);
    return { date, title: event.title, time, lines, confirmed: shown.rendered };
  } catch {
    return identified ? null : undefined;
  } // Missing Fanz data cannot verify the selection.
}

export function visibleText(html: string): string {
  const $ = load(html);
  revealStreamedSegments($);
  prepareVisibleDom($);
  return $.root().text();
}

// Static HTML has no computed layout. Keep line breaks at common block boundaries and explicit <br>s.
const LINE_ELEMENTS =
  "address, article, aside, blockquote, br, caption, dd, details, div, dl, dt, fieldset, figcaption, figure, footer, form, " +
  "h1, h2, h3, h4, h5, h6, header, hr, li, main, menu, nav, ol, option, p, pre, section, summary, table, td, th, tr, ul";

function prepareVisibleDom($: CheerioAPI) {
  $(
    'head, title, script, style, noscript, template, svg, iframe, [hidden], [aria-hidden="true"]'
  ).remove();
  $("[style]")
    .filter((_, element) =>
      /display\s*:\s*none|visibility\s*:\s*hidden|(?:^|;)\s*opacity\s*:\s*0(?:\.0+)?(?=\s|;|!|$)/i.test(
        $(element).attr("style") ?? ""
      )
    )
    .remove();
  // Source formatting is not a visible line break. Preserve spaces between adjacent inline elements.
  $("*")
    .add($.root())
    .contents()
    .each((_, node) => {
      if (
        String(node.type) === "text" &&
        "data" in node &&
        typeof node.data === "string"
      )
        node.data = node.data.replace(/[\r\n]+/g, " ");
    });
  $("*").each((_, element) => {
    $(element).prepend(" ").append(" ");
  });
  $(LINE_ELEMENTS).before("\n").after("\n");
}

function selectedCinemaDay(
  $: CheerioAPI | null,
  final: URL,
  requested: URL
): CinemaDay | null | undefined {
  const isFilmPage = (url: URL) =>
    calendarHost(url.hostname) === "atlascines.com" &&
    /^\/pelicula\/[^/]+\/?$/.test(url.pathname);
  const selections = requested.searchParams.getAll("dia");
  if (!isFilmPage(requested) || !selections.length) return undefined;
  const [date] = selections,
    finalDates = final.searchParams.getAll("dia");
  if (
    !$ ||
    selections.length !== 1 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !isFilmPage(final) ||
    final.pathname.replace(/\/$/, "") !==
      requested.pathname.replace(/\/$/, "") ||
    (finalDates.length > 0 &&
      (finalDates.length !== 1 || finalDates[0] !== date))
  )
    return null;
  const section = $('section[aria-labelledby="t-horarios"]');
  const nav = section.find("nav.dias");
  const tabs = nav.children("a.dia");
  const current = tabs.filter('[aria-current="page"]');
  if (section.length !== 1 || nav.length !== 1 || current.length !== 1)
    return null;
  const tab = normalizePageText(current.text());
  const activeIndex = tabs.toArray().indexOf(current[0]);
  const tabsAfter = normalizePageText(
    tabs
      .slice(activeIndex + 1)
      .map((_, el) => $(el).text())
      .get()
      .join(" ")
  );
  // The site can drop today's dia from the URL. The listed clock must still carry the requested full date.
  const times: string[] = [];
  for (const el of section.find(".cine-funcs a.hora").toArray()) {
    const time = normalizePageText($(el).text());
    if (
      $(el).attr("data-inicio") !== `${date.replaceAll("-", "")} ${time}` ||
      !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)
    )
      return null;
    times.push(time);
  }
  return times.length && !occurrenceDateReason(tab, date, true)
    ? {
        date,
        tab,
        tabsAfter,
        visible: section.text().replace(nav.text(), `${tab}\n`),
        times,
      }
    : null;
}

/** GET with no cookies or credentials, manual redirects re-checked hop by hop, a time limit and a size limit. */
export async function readOfficialPage(
  url: string,
  sites: ReadonlySet<string>,
  fetcher: typeof fetch = fetch
): Promise<PageRead> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let current = url;
  for (let hop = 0; ; hop++) {
    requireOfficialPageUrl(current, sites, hop > 0);
    const response = await fetcher(current, {
      redirect: "manual",
      signal,
      headers: {
        Accept: "text/html,application/xhtml+xml;q=0.9,text/plain;q=0.5",
        "User-Agent": "BA Eventos intake (+https://baeventos.com)",
      },
    });
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      if (hop >= MAX_REDIRECTS) throw new Error("too many redirects");
      current = new URL(location, current).toString();
      continue;
    }
    const type = response.headers.get("content-type") ?? "";
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      if ([403, 503].includes(response.status))
        throw new RenderableReadError(`answered ${response.status}`);
      throw new Error(`answered ${response.status}`);
    }
    if (!/^(text\/html|application\/xhtml\+xml|text\/plain)\b/i.test(type)) {
      await response.body.cancel();
      throw new Error("not an HTML page");
    }
    if (Number(response.headers.get("content-length")) > MAX_BYTES) {
      await response.body.cancel();
      throw new Error("page exceeds 2 MB");
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > MAX_BYTES) throw new Error("page exceeds 2 MB");
        chunks.push(value);
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    const charset = type.match(/charset=["']?([\w-]+)/i)?.[1];
    let decoder: TextDecoder;
    try {
      decoder = new TextDecoder(charset ?? "utf-8");
    } catch {
      decoder = new TextDecoder("utf-8");
    }
    const text = decoder.decode(bytes);
    const $ = /^text\/plain/i.test(type) ? null : load(text);
    const fanz = $
      ? fanzLink(
          $("a[href]")
            .map((_, element) => $(element).attr("href"))
            .get()
        )
      : false;
    const dataScripts = $?.(OFFICIAL_NEXT_DATA);
    const nextData = dataScripts?.text() ?? "";
    // Cheerio's slim parser leaves the document title in place when optional head tags are omitted.
    const title =
      ($ &&
        $("head > title, html > title")
          .add($.root().children("title"))
          .first()
          .text()
          .replace(/\s+/g, " ")
          .trim()) ||
      null;
    const site = $?.('meta[property="og:site_name"]').first().attr("content");
    // Count every H1 before removing hidden elements or skipping a site heading.
    const ogTitle =
      $ && !$("h1").length
        ? $('meta[property="og:title"]').first().attr("content")
        : undefined;
    const sheets = !!$?.('style, link[rel~="stylesheet"], link[as="style"]')
      .length;
    if ($) revealStreamedSegments($);
    const inline = !!$?.("[style] h1, h1[style], h1 [style]").length;
    const final = new URL(current);
    const requested = new URL(url);
    const headings = $ ? staticHeadings($, final) : [];
    const visible = $ ? $.root().text() : text;
    const linkedFanzHosts = $?.('a[href*=".fanz.com.ar" i]')
      .toArray()
      .flatMap((element) => {
        const href = $(element).attr("href")?.trim();
        if (!href || !publicPageUrl(href)) return [];
        const host = hostnameKey(new URL(href).hostname);
        return fanzSubdomain(host) ? [host] : [];
      });
    // An empty page (Incapsula's stub) or a short Cloudflare challenge page. A protection script alone proves nothing:
    // Imperva and Cloudflare inject theirs into real pages too.
    const shown = visible.replace(/\s+/g, " ").trim().length;
    if (
      !shown ||
      isBotChallengeTitle(title) ||
      (shown < CHALLENGE_TEXT && hasBotChallengeBodyMarker(text))
    ) {
      throw new RenderableReadError(UNREADABLE);
    }
    const cards = $?.(FANZ_SINGLE_DATE);
    const selected = selectedFanzPerformance(final, requested, fanz, nextData, {
      visible,
      singleDate: cards?.length === 1 ? cards.text() : "",
      rendered: false,
    });
    const entries =
      $ && selected === undefined ? calendarPerformances($, final) : undefined;
    const calendar =
      entries === undefined
        ? undefined
        : { host: calendarHost(final.hostname), entries };
    const cinema = selectedCinemaDay($, final, requested);
    const eventbrite = readEventbritePage(
      requested,
      final,
      dataScripts?.length === 1 ? nextData : ""
    );
    return {
      url: current,
      visible,
      ogTitle,
      linkedFanzHosts,
      cinema,
      eventbrite,
      ...identity(current, title, headings, site, { sheets, inline }),
      ...(selected !== undefined ? { selected } : {}),
      ...(calendar ? { calendar } : {}),
    };
  }
}
export type ReadPage = (
  url: string,
  sites: ReadonlySet<string>
) => Promise<PageRead>;
export type RenderPage = (
  url: string,
  sites: ReadonlySet<string>,
  excerpts: readonly RegExp[],
  ticketekQuote?: string
) => Promise<PageRead & { url: string }>;
export const TICKETEK_EVENT =
  /^https:\/\/www\.ticketek\.com\.ar\/([a-z0-9]+(?:-[a-z0-9]+)*)\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?$/;
export const FANZ_SINGLE_DATE = '[class*="styles_singleDateContainer__"]';
export function renderedProductSelector(url: string): string | undefined {
  const { hostname, pathname } = new URL(url);
  if (
    hostname === "tickets.latangente.com.ar" &&
    /^\/musica\/[^/]+\/?$/.test(pathname)
  ) {
    return ".event-detail-content > .th-event-details-top > .th-event-content-left > p.th-event-name";
  }
  if (
    calendarHost(hostname) === "cineartecacodelphia.com.ar" &&
    /^\/pelicula\/\d+\/[a-z0-9]+\/?$/i.test(pathname)
  )
    return ".movie #movieTitle";
}
const fanzLink = (links: readonly (string | undefined)[]) =>
  links.some((link) =>
    /^https:\/\/(?:www\.)?fanz\.com\.ar\/?$/i.test(link ?? "")
  );

export function renderedPageRead(
  requested: string,
  snapshot: {
    url: string;
    visible: string;
    title: string;
    headings: { text: string; soleLink?: string | undefined }[];
    baseUrl?: string;
    hasH1: boolean;
    ogTitle: string | null;
    siteName: string | null;
    fanzLinks: string[];
    nextData: string;
    duplicateNextData?: boolean;
    singleDate: string;
    challenge: boolean;
    productName?: string | undefined;
    ticketekRows?: string[];
  }
): PageRead & { url: string } {
  const {
    url,
    visible,
    title,
    headings,
    hasH1,
    ogTitle,
    siteName,
    fanzLinks,
    nextData,
    duplicateNextData,
    singleDate,
    challenge,
  } = snapshot;
  if (challenge || isBotChallengeTitle(title) || !visible.trim())
    throw new Error(UNREADABLE);
  if (visible.length > MAX_BYTES) throw new Error("page exceeds 2 MB");
  const final = new URL(url);
  const original = new URL(requested);
  const base = URL.parse(snapshot.baseUrl ?? "", final) ?? final;
  const selected = selectedFanzPerformance(
    final,
    original,
    fanzLink(fanzLinks),
    nextData,
    { visible, singleDate, rendered: true }
  );
  const productName =
    !hasH1 && renderedProductSelector(url) ? snapshot.productName : undefined;
  return {
    url,
    visible,
    productName,
    ticketekRows: snapshot.ticketekRows,
    eventbrite: readEventbritePage(
      original,
      final,
      duplicateNextData ? "" : nextData
    ),
    ogTitle: hasH1 ? undefined : (ogTitle ?? undefined),
    ...identity(
      url,
      title || null,
      headings.map(({ text, soleLink }) => ({
        text,
        homeLink: linksToHome(soleLink, final, base),
      })),
      siteName
    ),
    ...(selected !== undefined ? { selected } : {}),
  };
}

/** The candidate facts a page excerpt must back. Dates and clocks are in Buenos Aires time. */
export type PageFacts = {
  name: string;
  date: string;
  time: string | null;
  doorsTime?: string | undefined;
  doorsDate?: string | undefined;
  sites: ReadonlySet<string>;
  venueWebsite?: string | null | undefined;
  venueName?: string | null | undefined;
};

const MONTHS = [
  "ene(?:ro)?",
  "feb(?:rero)?",
  "mar(?:zo)?",
  "abr(?:il)?",
  "may(?:o)?",
  "jun(?:io)?",
  "jul(?:io)?",
  "ago(?:sto)?",
  "sep(?:t(?:iembre)?)?|set(?:iembre)?",
  "oct(?:ubre)?",
  "nov(?:iembre)?",
  "dic(?:iembre)?",
];
const MONTH_PREFIXES = MONTHS.map((pattern) => pattern.slice(0, 3));
const MONTH_NAME = new RegExp(
  String.raw`\b(?:${MONTHS.join("|")}|${ENGLISH_MONTHS.join("|")})\b`,
  "g"
);
const monthNumber = (name: string) =>
  (ENGLISH_MONTHS.includes(name)
    ? ENGLISH_MONTHS.indexOf(name)
    : MONTH_PREFIXES.indexOf(name.slice(0, 3).replace("set", "sep"))) + 1;
const DATE = new RegExp(
  String.raw`\b(?<!\d[./-])(?:(?<isoYear>\d{4})-(?<isoMonth>\d{2})-(?<isoDay>\d{2})|(?<englishMonth>${ENGLISH_MONTHS.join("|")}) (?<englishDay>\d{1,2})(?:,? (?<englishYear>\d{4}))?|(?<day>\d{1,2})(?:(?<sep>[./-])(?<month>\d{1,2})(?:\k<sep>(?<numericYear>\d{4}|\d{2}))?| de (?<spelledMonth>\d{1,2})(?: de (?<spelledYear>\d{4}))?| (?:de )?(?<monthName>${MONTHS.join("|")})(?:(?:[.,]? (?:del? )?| */ *)(?<year>\d{4}))?))\b(?![./-]\d)`,
  "g"
);
const CLOCK_VALUE = String.raw`\d{1,2}(?:[:.]\d{2})?`;
const LIST_JOIN = String.raw`(?: *[,;/|&+] *| (?:y|o|e|u) )`;
// A final unit can qualify two or more clocks. Slashes also support compact lists such as 16/18/20 hs.
const CLOCK_LIST = new RegExp(
  String.raw`\b(?<!\d[:./-])(?:a las? ${CLOCK_VALUE}${LIST_JOIN}${CLOCK_VALUE}\b|` +
    String.raw`${CLOCK_VALUE}(?:${LIST_JOIN}${CLOCK_VALUE}|(?: */ *${CLOCK_VALUE})+) ?(?:hs?|horas|[ap]\.? ?m)\b)`
);
const MULTIPLE_OCCURRENCES =
  "lists multiple dates or start times; cite the single occurrence's line";
const RUN_END = "states the end of a run, not a performance date";
const RUN_SCHEDULE = "states a run schedule, not a performance date";
const CUT_CLOCK = "cuts a clock token; quote the complete date and time";

const RUN_END_PREFIX = new RegExp(
  String.raw`\b(?:hasta|al|del? \d{1,2} a)[,:]?(?: (?:el|dia|(?:${WEEKDAYS})[.,]?))*[,:]? $`
);
const RUN_SCHEDULE_PREFIX = new RegExp(
  String.raw`\b(?:desde(?: (?:el|dia|${WEEKDAYS}))*|(?:cada|(?:todos )?los) (?:${WEEKDAYS}|sabados|domingos)) $`
);
const PLURAL_WEEKEND_DAYS = "sabados|domingos";
const ENGLISH_WEEKDAYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];
const WEEKDAY_NAME = new RegExp(
  String.raw`\b(?:${WEEKDAYS}|${PLURAL_WEEKEND_DAYS}|${ENGLISH_WEEKDAYS.join("|")})\b`,
  "g"
);
const WEEKDAY_PREFIX = ["dom", "lun", "mar", "mie", "jue", "vie", "sab"];
function matchesWeekday(text: string, date: Date): boolean {
  // Strip full dates first so their abbreviated March (`mar`) isn't mistaken for a weekday.
  const index = date.getUTCDay();
  return [
    ...normalizePageText(text).replace(DATE, " ").matchAll(WEEKDAY_NAME),
  ].every(
    ([day]) =>
      day === ENGLISH_WEEKDAYS[index] ||
      day.slice(0, 3) === WEEKDAY_PREFIX[index]
  );
}
const DAY_ONLY = new RegExp(
  String.raw`\b(?:el|dia|${WEEKDAYS}|${MONTHS.join("|")})[.,:]? (\d{1,2})\b(?![./-]\d)`,
  "g"
);
const JOINED_DAYS =
  /\b\d{1,2}\b *(?:[,–—-]|y\b|o\b|al\b) *#|# *(?:[,–—-]|\by\b|\bo\b|\bal\b) *\d{1,2}\b(?! [a-z])/;

const ADJACENT_CLOCKS = new RegExp(
  String.raw`^(?:${LIST_JOIN}| *[•·] *)(?:a las? )?$`
);

const MIDNIGHT_DATE_PREFIX = new RegExp(
  String.raw`${DATE.source}[ ,:•]+(?:a las? )?$`
);

function pageClocks(text: string, allowPrintedMidnight = false) {
  const clocks = [...clockTokens(text, false, allowPrintedMidnight)].filter(
    (clock) =>
      clock.time !== "24:00" ||
      clock.closesRange ||
      (MIDNIGHT_DATE_PREFIX.test(text.slice(0, clock.start)) &&
        // "24 hs de música" states a duration, even immediately after a date.
        !(
          text.slice(clock.start, clock.end).startsWith("24 ") &&
          /^\.? +de\b/.test(text.slice(clock.end))
        ))
  );
  if (!clocks.some((clock) => clock.bareAfterColon)) return clocks;
  // A contextual day can also appear as a colon-delimited number ("viernes: 20").
  const days = new Set(
    [...text.matchAll(DAY_ONLY)].map(
      (day) => day.index + day[0].length - day[1].length
    )
  );
  return clocks.filter(
    (clock) => !clock.bareAfterColon || !days.has(clock.start)
  );
}

/** Read clock tokens without mistaking a range's end for another performance. */
function pageTiming(text: string, allowPrintedMidnight: boolean) {
  const clocks = pageClocks(text, allowPrintedMidnight);
  let listText = text;
  for (const { start, end, slashRangeEnd } of clocks) {
    if (slashRangeEnd)
      listText = `${listText.slice(0, start - 1)}-${listText.slice(start)}`;
    const commaClock = /^\d{1,2},\d{2}/.exec(text.slice(start, end));
    if (commaClock) {
      const comma = start + commaClock[0].indexOf(",");
      listText = `${listText.slice(0, comma)}:${listText.slice(comma + 1)}`;
    }
  }
  let multipleTimes = CLOCK_LIST.test(listText);
  const starts = clocks.filter((clock, index) => {
    if (index && !clock.closesRange) {
      const gap = text.slice(clocks[index - 1].end, clock.start);
      // Parenthetical notes don't turn a list of alternatives into one occurrence.
      multipleTimes ||= ADJACENT_CLOCKS.test(gap.replace(/ *\([^()]*\)/g, ""));
    }
    return !clock.closesRange;
  });
  let calendar = text;
  for (const { start, end } of clocks.toReversed())
    calendar = calendar.slice(0, start) + " " + calendar.slice(end);
  return {
    clocks,
    times: starts.map((clock) => clock.time),
    calendar,
    multipleTimes,
  };
}

function occurrenceDateReason(
  calendar: string,
  date: string,
  required: boolean
): string | null {
  const [year, month, day] = date.split("-").map(Number);
  const dates = [...calendar.matchAll(DATE)];
  const partialCalendar = calendar.replace(DATE, "#");
  const contextualDays = [...partialCalendar.matchAll(DAY_ONLY)];
  const dateCount = dates.length + contextualDays.length;
  // Mark recognized dates so a shorthand list such as "20 y 21 de noviembre" also holds.
  const joinedDays = JOINED_DAYS.test(partialCalendar.replace(DAY_ONLY, "#"));
  if (dateCount > 1 || joinedDays) return MULTIPLE_OCCURRENCES;
  const dateIndex = dates[0]?.index ?? contextualDays[0]?.index;
  if (dateIndex !== undefined) {
    const prefix = calendar.slice(0, dateIndex);
    if (RUN_END_PREFIX.test(prefix)) return RUN_END;
    if (RUN_SCHEDULE_PREFIX.test(prefix)) return RUN_SCHEDULE;
  }
  const groups = dates[0]?.groups;
  const statedDay =
    groups?.isoDay ??
    groups?.englishDay ??
    groups?.day ??
    contextualDays[0]?.[1];
  if ((required || statedDay !== undefined) && Number(statedDay) !== day)
    return `does not state the day ${day}`;
  const wrongMonth = `does not state the month ${String(month).padStart(2, "0")}`;
  const wrongYear = `does not state the year ${year}`;
  if (groups) {
    const namedMonth = groups.englishMonth ?? groups.monthName;
    const statedMonth = namedMonth
      ? monthNumber(namedMonth)
      : Number(groups.isoMonth ?? groups.month ?? groups.spelledMonth);
    const statedYear =
      groups.isoYear ??
      groups.englishYear ??
      groups.year ??
      groups.numericYear ??
      groups.spelledYear;
    if (statedMonth !== month) return wrongMonth;
    if (
      statedYear &&
      Number(statedYear) !== (statedYear.length === 2 ? year % 100 : year)
    )
      return wrongYear;
  }
  // A month heading or a separated year still constrains the quoted occurrence.
  for (const { 0: name, index } of calendar.matchAll(MONTH_NAME)) {
    // Treat bare "mar" as a weekday when there is no day or it comes before a day number.
    if (
      name === "mar" &&
      (!dateCount ||
        /^[.,]? \d{1,2}\b/.test(calendar.slice(index + name.length)))
    )
      continue;
    if (monthNumber(name) !== month) return wrongMonth;
  }
  for (const [number] of calendar.matchAll(/\b(?:19|20)\d{2}\b/g))
    if (Number(number) !== year) return wrongYear;
  if (!matchesWeekday(calendar, new Date(`${date}T00:00:00Z`)))
    return `states a weekday that does not match ${date}`;
  return null;
}

const citesTiming = (fields: readonly string[]) =>
  fields.includes("date") ||
  fields.includes("time") ||
  fields.includes("doors_time");

/** Check complete clock tokens and occurrence context even if a quote starts or ends mid-line. */
function matchedTimingReason(
  lines: readonly string[],
  quoted: RegExp,
  date: string,
  fields: readonly string[],
  facts: PageFacts,
  {
    allowPrintedMidnight,
    printedMidnight,
  }: { allowPrintedMidnight: boolean; printedMidnight: boolean }
): string | null {
  const normalized = lines.join(" ");
  let first = 0,
    offset = 0;
  // Include overlapping matches; a standalone copy of a quote must not mask a clipped token or schedule.
  for (const { 1: text, index } of normalized.matchAll(
    new RegExp(`(?=(${quoted.source}))`, "gu")
  )) {
    while (offset + lines[first].length <= index)
      offset += lines[first++].length + 1;
    let last = first,
      end = offset + lines[first].length;
    while (end < index + text.length) end += lines[++last].length + 1;
    const context = lines.slice(first, last + 1).join(" ");
    const start = index - offset,
      stop = start + text.length;
    const { clocks, times, calendar, multipleTimes } = pageTiming(
      context,
      allowPrintedMidnight
    );
    if (times.includes("24:00") && !printedMidnight) return CUT_CLOCK;
    if (
      clocks.some(
        (clock) =>
          clock.start < stop &&
          clock.evidenceEnd > start &&
          (clock.evidenceStart < start || clock.evidenceEnd > stop)
      )
    )
      return CUT_CLOCK;
    if (multipleTimes || (printedMidnight && times.length > 1))
      return MULTIPLE_OCCURRENCES;
    const prefix = context.slice(0, start);
    if (RUN_END_PREFIX.test(prefix)) return RUN_END;
    if (RUN_SCHEDULE_PREFIX.test(prefix)) return RUN_SCHEDULE;
    const wrongDate = occurrenceDateReason(calendar, date, false);
    if (wrongDate) return wrongDate;
    const citesTime = (time: string) =>
      clocks.some(
        (clock) =>
          !clock.closesRange &&
          clock.time === time &&
          clock.evidenceStart >= start &&
          clock.evidenceEnd <= stop
      );
    if (
      (fields.includes("time") || printedMidnight) &&
      facts.time &&
      !citesTime(printedMidnight ? "24:00" : facts.time)
    )
      return `does not state the time ${facts.time}`;
    if (
      fields.includes("doors_time") &&
      facts.doorsTime &&
      !citesTime(facts.doorsTime)
    )
      return `does not state the doors time ${facts.doorsTime}`;
  }
  return null;
}

function cinemaQuote(cinema: CinemaDay, excerpt: string): string | undefined {
  for (const tab of [cinema.tab, cinema.tab.replace(/^\S+ /u, "")]) {
    const prefix = cinema.tabsAfter ? `${tab} ${cinema.tabsAfter} ` : `${tab} `;
    if (excerpt.startsWith(prefix))
      return `${cinema.tab} ${excerpt.slice(prefix.length)}`;
  }
}

function pageReason(
  {
    url,
    visible,
    title,
    titleName,
    ogTitle,
    productName,
    h1,
    h1WithoutRating,
    h1WithoutSite,
    selected,
    eventbrite,
    cinema,
    calendar,
    identityNeedsRender,
  }: PageRead,
  quoted: RegExp,
  excerpt: string,
  fields: readonly string[],
  facts: PageFacts,
  now: number
): string | null {
  const eventbriteLine =
    eventbrite !== undefined && EVENTBRITE_LINE.test(excerpt);
  const session = eventbrite && Option.getOrUndefined(eventbrite);
  const citesDate = fields.includes("date");
  if (eventbriteLine || (session === "parent" && citesDate)) {
    if (!session || session === "parent" || session.startsAt <= now)
      return INVALID_EVENTBRITE_SESSION;
    if (normalizePageText(session.text) !== excerpt)
      return "Official page Eventbrite evidence must quote the matching session line (YYYY-MM-DD HH:mm | Event name)";
    if (fields.some((field) => field !== "date" && field !== "time"))
      return "An Eventbrite session excerpt can only support date and time";
    if (nameText(session.title) !== nameText(facts.name))
      return `Official page Eventbrite session is not for "${facts.name}"${pageTitleHint(session.title)}`;
    if (session.date !== facts.date)
      return `Official page Eventbrite session does not state the date ${facts.date}`;
    if (fields.includes("time")) {
      if (session.startsAt % 60_000 !== 0)
        return "The Eventbrite session starts between minutes; use the session line for date only";
      if (session.time !== facts.time)
        return `Official page Eventbrite session starts at ${session.time}; cite visible text for a different Start Time`;
    }
  } else if (calendar) {
    if (fields.some((field) => field !== "date" && field !== "time"))
      return "A calendar performance excerpt can only support date and time";
    const venueHost = facts.venueWebsite && hostOf(facts.venueWebsite);
    if (!venueHost || calendar.host !== calendarHost(venueHost))
      return "Official page calendar evidence must be on the selected venue's stored website";
    const name = normalizeTitle(facts.name);
    const match = calendar.entries.find(
      (entry) =>
        normalizePageText(entry.text) === excerpt &&
        entry.date === facts.date &&
        name &&
        normalizeTitle(entry.title) === name
    );
    if (!match)
      return "Official page calendar evidence must quote the matching performance line (YYYY-MM-DD HH:mm | Show title)";
    return facts.time === match.time
      ? null
      : `Official page calendar performance starts at ${match.time}; set the candidate's start time to match`;
  }
  const timingEvidence = !eventbriteLine && citesTiming(fields);
  const citesStart = fields.includes("time"),
    citesDoors = fields.includes("doors_time");
  if (selected === null && timingEvidence) return INVALID_FANZ_SELECTION;
  const selectedLine = selected?.lines.some(
    (line) => normalizePageText(line) === excerpt
  );
  if (selected && (selectedLine || timingEvidence)) {
    if (
      selectedLine &&
      fields.some((field) => field !== "date" && field !== "time")
    )
      return "The selected performance excerpt can only support date and time";
    if (
      !selected.confirmed ||
      !selected.lines.length ||
      (citesDate && !selectedLine)
    )
      return MISSING_PERFORMANCE;
    if (selected.date !== facts.date)
      return `Official page excerpt does not state the selected performance date ${facts.date}`;
    if (
      selectedLine &&
      citesStart &&
      facts.time &&
      selected.time !== facts.time
    ) {
      return `Official page excerpt does not state the time ${facts.time}`;
    }
    const selectedName = normalizeTitle(facts.name);
    if (!selectedName || normalizeTitle(selected.title) !== selectedName)
      return `Official page selected performance is not for "${facts.name}"${pageTitleHint(selected.title)}`;
  }
  if (!eventbriteLine && !quoted.test(normalizePageText(visible)))
    return MISSING_EXCERPT;
  if (timingEvidence) {
    const separateDoorsDate =
      citesDoors && facts.doorsDate && facts.doorsDate !== facts.date
        ? facts.doorsDate
        : null;
    if (separateDoorsDate && (citesDate || citesStart))
      return "Official page doors on a different date need a separate citation";
    const date = separateDoorsDate ?? facts.date;
    let timingText = visible,
      timingExcerpt = excerpt,
      timingQuote = quoted;
    if (cinema !== undefined && (citesDate || citesStart)) {
      const singleDay = cinema && cinemaQuote(cinema, excerpt);
      if (!cinema || cinema.date !== date || !singleDay)
        return `Official page excerpt does not state the selected cinema day ${date} with one listed start time`;
      timingText = cinema.visible;
      timingExcerpt = singleDay;
      timingQuote = excerptPattern(singleDay);
      const clocks = pageClocks(singleDay);
      if (clocks.length > 1)
        return `Official page excerpt ${MULTIPLE_OCCURRENCES}`;
      if (
        clocks.length !== 1 ||
        !cinema.times.includes(clocks[0].time) ||
        !timingQuote.test(normalizePageText(timingText))
      ) {
        return "Official page excerpt does not state one listed start time for the selected cinema day";
      }
    }
    const lines = timingText
      .split(/\r\n?|\n/)
      .map(normalizePageText)
      .filter(Boolean);
    const allowPrintedMidnight =
      !selected && cinema === undefined && (citesDate || citesStart);
    const { times, calendar } = pageTiming(timingExcerpt, allowPrintedMidnight);
    const printedMidnight = times.includes("24:00");
    if (printedMidnight && times.length > 1)
      return `Official page excerpt ${MULTIPLE_OCCURRENCES}`;
    if (printedMidnight && facts.time !== "00:00")
      return "Official page excerpt states midnight at the start of the next day";
    let printedDate = date;
    if (printedMidnight) {
      // UTC is only used for calendar arithmetic, not to interpret the local clock.
      const nextDay = new Date(`${date}T00:00:00Z`);
      if (
        !Number.isFinite(nextDay.getTime()) ||
        !nextDay.toISOString().startsWith(`${date}T`)
      )
        return "Official page excerpt cannot verify an invalid calendar date";
      nextDay.setUTCDate(nextDay.getUTCDate() - 1);
      printedDate = nextDay.toISOString().slice(0, 10);
    }
    const reason = matchedTimingReason(
      lines,
      timingQuote,
      printedDate,
      fields,
      facts,
      { allowPrintedMidnight, printedMidnight }
    );
    if (reason) return `Official page excerpt ${reason}`;
    // Fanz single-date cards can omit their year; the confirmed selection supplies it.
    const wrongDate = occurrenceDateReason(
      calendar,
      printedDate,
      printedMidnight || (citesDate && !selectedLine) || !!separateDoorsDate
    );
    if (wrongDate) return `Official page excerpt ${wrongDate}`;
    if (
      citesStart &&
      facts.time &&
      !printedMidnight &&
      !times.includes(facts.time)
    )
      return `Official page excerpt does not state the time ${facts.time}`;
    if (citesDoors && (!facts.doorsTime || !times.includes(facts.doorsTime))) {
      return `Official page excerpt does not state the doors time${facts.doorsTime ? ` ${facts.doorsTime}` : ""}`;
    }
  }
  if (identityNeedsRender) return UNCONFIRMED_HEADING;
  const name = nameText(facts.name);
  const primaryNames = h1
    ? [h1, h1WithoutSite, ...(h1WithoutRating ?? [])]
    : [title, titleName];
  const names = h1
    ? [normalizeTitle(withoutHashtags(h1)).replace(TICKET_H1_PREFIX, "")]
    : [
        ogTitle,
        productName,
        title &&
          normalizeTitle(withoutHashtags(title)).replace(
            TICKET_TITLE_PREFIX,
            ""
          ),
        title && url && withoutSellerPrefix(title, url),
      ];
  if (
    name &&
    (primaryNames.some((value) => {
      if (!value) return false;
      const cleaned = withoutHashtags(value);
      return [
        value,
        cleaned,
        withoutVenueOrHostSuffix(cleaned, facts.venueName, url),
      ].some(
        (part) =>
          part &&
          (nameText(part) === name ||
            nameText(withoutDatePrefix(part)) === name)
      );
    }) ||
      names.some((value) => value && nameText(value) === name))
  )
    return null;
  const headings = [
    title && `page title: ${JSON.stringify(title.slice(0, 255))}`,
    h1 && `H1: ${JSON.stringify(h1.slice(0, 255))}`,
  ]
    .filter(Boolean)
    .join("; ");
  return `Official page does not name "${facts.name}"${headings ? ` (${headings})` : ""}`;
}

const readResult = (pending: Promise<PageRead>) =>
  pending.then(
    (value) => ({ value }),
    (error: unknown) => ({ error })
  );
const excerptPattern = (excerpt: string) =>
  new RegExp(
    `(?<![\\p{L}\\p{N}])${excerpt.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`,
    "u"
  );

// Ticketek prints no year. Compare the candidate's full local start, never infer one from the picker.
function ticketekStart(
  facts: PageFacts,
  excerpt: string,
  route: RegExpExecArray
) {
  const venue = (name: string) => normalizeTitle(name).replace(/ de /g, " ");
  if (
    !facts.time ||
    normalizeTitle(facts.name) !== normalizeTitle(route[1]) ||
    (facts.venueName && venue(facts.venueName) !== venue(route[2]))
  )
    return Option.none<number>();
  const start = fromZonedTime(`${facts.date}T${facts.time}:00`, BUENOS_AIRES);
  if (!Number.isFinite(start.getTime())) return Option.none<number>();
  const line = formatInTimeZone(start, BUENOS_AIRES, "EEEE d MMMM HH:mm", {
    locale: es,
  });
  return normalizePageText(line) === excerpt
    ? Option.some(start.getTime())
    : Option.none<number>();
}

function confirmsTicketekRow(page: PageRead, excerpt: string) {
  // Neither static HTML nor a flattened body proves which clock belongs to this day and month.
  const [, day, month] = excerpt.split(" ");
  const rows = page.ticketekRows?.map(normalizePageText);
  return (
    rows?.includes(excerpt) &&
    rows.filter((row) => {
      const [, d, m] = row.split(" ");
      return Number(d) === Number(day) && m === month;
    }).length === 1 &&
    !UNAVAILABLE_PERFORMANCE.test(normalizePageText(page.visible))
  );
}

/** The reasons official-page evidence doesn't verify now; empty when every page was fetched and backs its facts. */
export const verifyOfficialPagesEffect = Effect.fn(
  "intake.verifyOfficialPages"
)(function* (
  evidence: readonly Evidence[],
  facts: PageFacts,
  readPage: ReadPage = readOfficialPage,
  renderPage?: RenderPage
) {
  const pages = evidence.filter(isOfficialPage);
  const sites = new Set(facts.sites);
  const website = facts.venueWebsite?.includes("://")
    ? facts.venueWebsite
    : facts.venueWebsite && `https://${facts.venueWebsite}`;
  if (
    website &&
    publicPageUrl(website) &&
    pages.some(
      ({ url }) =>
        publicPageUrl(url) &&
        fanzSubdomain(hostnameKey(new URL(url).hostname)) &&
        !officialPageAllowed(url, sites)
    )
  ) {
    const venueHost = new URL(website).hostname;
    const source = yield* Effect.promise(() =>
      readResult(readPage(website, new Set([officialSiteOf(venueHost)])))
    );
    if (
      "value" in source &&
      source.value.url &&
      calendarHost(new URL(source.value.url).hostname) ===
        calendarHost(venueHost)
    ) {
      for (const host of source.value.linkedFanzHosts ?? []) sites.add(host);
    }
  }
  const groups = new Map<
    string,
    Array<{
      index: number;
      excerpt: string;
      quoted: RegExp;
      ticketek: boolean;
      check: (page: PageRead, now: number) => string | null;
    }>
  >();
  const reasons = new Array<string | undefined>(pages.length);
  for (const [index, page] of pages.entries()) {
    if (!publicPageUrl(page.url)) {
      reasons[index] =
        `Official page must be a public HTTPS address: ${page.url}`;
      continue;
    }
    if (!officialPageAllowed(page.url, sites)) {
      reasons[index] =
        `Official page must be on the venue's website, a site a cited post links to, the post-backed ticket site, or a known ticket seller: ${page.url}`;
      continue;
    }
    const excerpt = normalizePageText(page.excerpt);
    // A complete clock token can itself be shorter than a general page excerpt.
    if (
      excerpt.length < MIN_EXCERPT &&
      !(
        (page.fields.includes("time") || page.fields.includes("doors_time")) &&
        [...clockTokens(excerpt)].length
      )
    ) {
      reasons[index] =
        `Official page excerpt is too short to verify: ${page.url}`;
      continue;
    }
    const route = citesTiming(page.fields) && TICKETEK_EVENT.exec(page.url);
    const start = route
      ? ticketekStart(facts, excerpt, route)
      : Option.none<number>();
    if (route) {
      const now = yield* Clock.currentTimeMillis;
      if (
        Option.isNone(start) ||
        start.value <= now ||
        start.value > now + 366 * 86_400_000 ||
        page.fields.some((field) => field !== "date" && field !== "time")
      ) {
        reasons[index] = `${MISSING_PERFORMANCE}: ${page.url}`;
        continue;
      }
    }
    const quoted = excerptPattern(excerpt);
    const group = groups.get(page.url) ?? [];
    group.push({
      index,
      excerpt,
      quoted,
      ticketek: !!route,
      check: (value, now) => {
        if (
          Option.isSome(start) &&
          (value.url !== page.url ||
            start.value <= now ||
            !confirmsTicketekRow(value, excerpt))
        )
          return MISSING_PERFORMANCE;
        return pageReason(value, quoted, excerpt, page.fields, facts, now);
      },
    });
    groups.set(page.url, group);
  }
  for (const [url, group] of groups) {
    const initial = yield* Effect.promise(() =>
      readResult(readPage(url, sites))
    );
    const now = yield* Clock.currentTimeMillis;
    let result = initial;
    let failures =
      "value" in initial
        ? group.map((item) => item.check(initial.value, now))
        : [];
    if (
      renderPage &&
      ("error" in initial
        ? initial.error instanceof RenderableReadError
        : failures.some(
            (reason) =>
              reason === MISSING_EXCERPT ||
              reason === MISSING_PERFORMANCE ||
              reason === INVALID_FANZ_SELECTION ||
              reason === UNCONFIRMED_HEADING
          ))
    ) {
      const eventbrite =
        "value" in initial ? initial.value.eventbrite : undefined;
      const eventbriteRecord = eventbrite && Option.getOrUndefined(eventbrite);
      const requested = new URL(url);
      // The browser can recover a blocked Eventbrite read, but only visible quotes can reach its wait condition.
      const skipStructuredLine =
        eventbriteRecord !== undefined ||
        ("error" in initial &&
          eventbriteHost(requested) &&
          !!eventbriteId(requested));
      const visibleExcerpts = group.flatMap(({ excerpt, quoted }) =>
        skipStructuredLine && EVENTBRITE_LINE.test(excerpt) ? [] : [quoted]
      );
      const ticketek = group.find((item) => item.ticketek);
      if (ticketek && "value" in initial && initial.value.url !== url) {
        reasons[ticketek.index] = `${MISSING_PERFORMANCE}: ${url}`;
        continue;
      }
      const row = ticketek?.excerpt;
      const hydrated = yield* Effect.promise(() =>
        readResult(
          renderPage(url, sites, visibleExcerpts, row).then((rendered) => {
            requireOfficialPageUrl(rendered.url, sites, rendered.url !== url);
            if (!rendered.visible.trim() || isBotChallengeTitle(rendered.title))
              throw new Error(UNREADABLE);
            // A browser read without series data cannot make a proven parent supply a date.
            if (eventbriteRecord === "parent")
              rendered = { ...rendered, eventbrite };
            else if (
              eventbrite !== undefined &&
              rendered.eventbrite === undefined
            )
              rendered = { ...rendered, eventbrite: Option.none() };
            // A redirect or changed page cannot replace a recognized selection with generic page evidence.
            if (
              "value" in initial &&
              initial.value.selected !== undefined &&
              rendered.selected === undefined
            )
              return { ...rendered, selected: null };
            if ("value" in initial && initial.value.cinema !== undefined)
              return { ...rendered, cinema: null };
            // If CSS hides both headings, the title alone cannot confirm a home-link skip.
            if (
              "value" in initial &&
              initial.value.identityNeedsRender === "home-link" &&
              !rendered.h1
            )
              return { ...rendered, identityNeedsRender: "home-link" };
            return rendered;
          })
        )
      );
      // Never combine an early static excerpt with another excerpt from the page after hydration.
      result = hydrated;
      if ("value" in hydrated) {
        const now = yield* Clock.currentTimeMillis;
        failures = group.map((item) => item.check(hydrated.value, now));
      }
    }
    for (const [position, { index }] of group.entries()) {
      if ("error" in result)
        reasons[index] =
          `Official page could not be read: ${url} (${result.error instanceof Error ? result.error.message : String(result.error)})`;
      else if (failures[position])
        reasons[index] = `${failures[position]}: ${url}`;
    }
  }
  return reasons.filter((reason): reason is string => reason !== undefined);
});
