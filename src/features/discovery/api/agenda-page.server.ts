import { buildEventJsonLd } from "#features/events/lib/event-summary.ts";
import {
  agendaDisplayDay,
  groupOccurrences,
  HOME_FEED_HEADERS,
  type HomeAgendaCardEvent,
} from "#features/events/lib/home-feed.ts";
import { getEnabledInstagramSourceCount } from "#shared/lib/db/client.server.ts";
import type { AgendaListing } from "#shared/lib/db/event-reads-d1.server.ts";
import { error } from "#shared/lib/http/request-event.ts";
import {
  getEventUrl,
  getSiteUrl,
  resolveSiteUrl,
} from "#shared/lib/utils/url.ts";

import {
  agendaCopyValues,
  agendaPages,
  selectAgendaPage,
  type DiscoverySnapshot,
} from "../lib/agenda-pages.ts";
import {
  fillCopy,
  pageCopy,
  type AgendaCopy,
  type CopyValues,
} from "../lib/copy.ts";
import {
  buildDiscoveryGraphJsonLd,
  type VenueSchemaInput,
} from "../lib/seo-schema.ts";
import type { PublicVenueProfile } from "../lib/venue-profile-card.ts";
import { readDiscoveryAgenda } from "./read-agenda.server.ts";

type Section = { heading?: string | undefined; cards: HomeAgendaCardEvent[] };
export type DiscoveryInfo = {
  label: string;
  value: string;
  href?: string | undefined;
};

function cardsFor(
  events: AgendaListing[],
  asOf: number
): HomeAgendaCardEvent[] {
  return groupOccurrences(
    events.map(({ details: _, ...event }) => event),
    asOf
  );
}

export function buildAgendaPage(input: {
  path: string;
  lang: "es" | "en";
  snapshot: DiscoverySnapshot;
  copy: AgendaCopy;
  values: CopyValues;
  current: AgendaListing[];
  later: AgendaListing[];
  extraDetails?: AgendaListing[];
  sections?: Section[];
  info?: DiscoveryInfo[];
  venueProfile?: PublicVenueProfile | null;
  venueSchema?: VenueSchemaInput | undefined;
}) {
  const {
    path,
    lang,
    snapshot,
    copy,
    values,
    current,
    later,
    extraDetails = [],
  } = input;
  const cards = cardsFor(current, snapshot.asOf);
  const laterCards = cardsFor(later, snapshot.asOf).slice(0, 6);
  const defaultSections: Section[] = copy.todayHeading
    ? [
        {
          heading: fillCopy(copy.todayHeading, values),
          cards: cards.filter(
            (card) =>
              agendaDisplayDay(card, snapshot.window.day) ===
              snapshot.window.day
          ),
        },
        {
          heading: copy.weekHeading
            ? fillCopy(copy.weekHeading, values)
            : undefined,
          cards: cards.filter(
            (card) =>
              agendaDisplayDay(card, snapshot.window.day) !==
              snapshot.window.day
          ),
        },
        {
          heading: copy.laterHeading
            ? fillCopy(copy.laterHeading, values)
            : undefined,
          cards: laterCards,
        },
      ].filter((section) => section.cards.length > 0)
    : [{ cards }, { heading: copy.laterHeading, cards: laterCards }].filter(
        (section) => section.cards.length > 0
      );
  const sections = input.sections ?? defaultSections;
  const details = new Map(
    [...current, ...later, ...extraDetails].map((event) => [
      event.id,
      event.details,
    ])
  );
  const origin = getSiteUrl();
  const renderedCopy = pageCopy(copy, values);
  const faq = copy.faq.map(({ question, answer }) => ({
    question: fillCopy(question, values),
    answer: fillCopy(answer, values),
  }));
  const itemListElement = sections
    .flatMap((section) => section.cards)
    .map((card, i) => {
      const row = details.get(card.id);
      const item = buildEventJsonLd(
        {
          ...card,
          ...row,
          source: row?.source ?? "instagram",
          ticket_url: row?.ticket_url ?? null,
          status: "scheduled",
        },
        getEventUrl(card.id),
        resolveSiteUrl(card.image_url),
        lang
      );
      return { "@type": "ListItem", position: i + 1, item };
    });
  const jsonLd = buildDiscoveryGraphJsonLd({
    origin,
    path,
    lang,
    title: renderedCopy.title,
    heading: renderedCopy.heading,
    description: renderedCopy.description,
    itemListElement,
    faq,
    venue: input.venueSchema,
  });
  const intro = cards.length
    ? copy.intro
    : laterCards.length
      ? copy.emptyLater
      : copy.empty;
  return {
    day: snapshot.window.day,
    lang,
    path,
    canonical: origin + path,
    sections,
    jsonLd,
    info: input.info ?? [],
    venueProfile: input.venueProfile ?? null,
    ...renderedCopy,
    intro: fillCopy(intro ?? "", values),
    faq,
  };
}

export type AgendaPageData = ReturnType<typeof buildAgendaPage>;

export function setDiscoveryHeaders(
  setHeaders: (headers: Record<string, string>) => void,
  signedIn: boolean
) {
  setHeaders(
    signedIn ? { "Cache-Control": "private, no-store" } : HOME_FEED_HEADERS
  );
}

export async function loadAgendaPage(
  path: string,
  setHeaders: (headers: Record<string, string>) => void,
  signedIn: boolean
) {
  const definition = Object.hasOwn(agendaPages, path)
    ? agendaPages[path]
    : undefined;
  if (!definition) error(404, "Agenda not found");
  const snapshot = await readDiscoveryAgenda();
  const selection = selectAgendaPage(snapshot, definition);
  const sourceCount =
    path === "/agenda/esta-semana" ? await getEnabledInstagramSourceCount() : 0;
  setDiscoveryHeaders(setHeaders, signedIn);
  return buildAgendaPage({
    path,
    snapshot,
    ...definition,
    ...selection,
    values: agendaCopyValues(
      snapshot,
      selection,
      sourceCount,
      definition.topic
    ),
  });
}

export { cardsFor };
