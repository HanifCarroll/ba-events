import { SURFACE_COPY_EN, SURFACE_COPY_ES } from "#shared/copy/index.ts";
import {
  ENGLISH_BARRIO_SLUGS,
  type EnglishBarrioSlug,
} from "#shared/domain/links.ts";

const navEs = SURFACE_COPY_ES.discovery.navigation;
const navEn = SURFACE_COPY_EN.discovery.navigation;

const ENGLISH_BARRIO_LABELS: Record<EnglishBarrioSlug, string> = {
  palermo: "Palermo",
  recoleta: "Recoleta",
  "san-telmo": "San Telmo",
  "villa-crespo": "Villa Crespo",
  "la-boca": "La Boca",
  "puerto-madero": "Puerto Madero",
};

const englishBarrioLinks = ENGLISH_BARRIO_SLUGS.map((slug) => ({
  label: ENGLISH_BARRIO_LABELS[slug],
  href: `/en/${slug}`,
}));

const englishBarrioTranslations: ReadonlyArray<readonly [string, string]> =
  ENGLISH_BARRIO_SLUGS.map(
    (slug) => [`/agenda/barrio/${slug}`, `/en/${slug}`] as const
  );

export const dateLinks = [
  { label: navEs.dates.today, href: "/agenda/hoy" },
  { label: navEs.dates.weekend, href: "/agenda/fin-de-semana" },
  { label: navEs.dates.week, href: "/agenda/esta-semana" },
  { label: navEs.dates.free, href: "/agenda/gratis" },
  { label: navEs.dates.neighborhoods, href: "/agenda/barrios" },
];

export const topicLinks = [
  { label: navEs.topics.theater, href: "/agenda/teatro" },
  { label: navEs.topics.liveMusic, href: "/agenda/musica-en-vivo" },
  { label: navEs.topics.markets, href: "/agenda/ferias" },
  { label: navEs.topics.exhibitions, href: "/agenda/muestras" },
  { label: navEs.topics.poetry, href: "/agenda/poesia" },
  { label: navEs.topics.tango, href: "/agenda/tango" },
  { label: navEs.topics.jazz, href: "/agenda/jazz" },
  { label: navEs.topics.film, href: "/agenda/cine" },
];

export const englishCategoryTopicLinks = [
  { label: navEn.topics.liveMusic, href: "/en/live-music" },
  { label: navEn.topics.jazz, href: "/en/jazz" },
  { label: navEn.topics.markets, href: "/en/markets" },
  { label: navEn.topics.theater, href: "/en/theater" },
  { label: navEn.topics.exhibitions, href: "/en/art-exhibitions" },
];

export const englishTopicLinks = [
  ...englishCategoryTopicLinks,
  { label: navEn.venuesShort, href: "/en/venues" },
  ...englishBarrioLinks,
];

export function topicNavigation(lang: "es" | "en") {
  return lang === "en" ? englishCategoryTopicLinks : topicLinks;
}

export const footerGroups = [
  {
    lang: "es" as const,
    heading: navEs.footer.agendaHeading,
    links: [
      ...dateLinks,
      { label: navEs.footer.venuesAndSpaces, href: "/lugares" },
      ...topicLinks,
    ],
  },
  {
    lang: "es" as const,
    heading: navEs.footer.guidesHeading,
    links: [
      {
        label: navEs.footer.guideTheater,
        href: "/guia/teatro-independiente-buenos-aires",
      },
      {
        label: navEs.footer.guideLiveMusic,
        href: "/guia/salas-musica-en-vivo-buenos-aires",
      },
      {
        label: navEs.footer.guideFreeCulture,
        href: "/guia/agenda-cultural-gratis-buenos-aires",
      },
    ],
  },
  {
    lang: "es" as const,
    heading: navEs.footer.brandHeading,
    links: [
      { label: navEs.footer.about, href: "/que-es-ba-eventos" },
      { label: navEs.footer.mcp, href: "/mcp" },
      { label: navEs.footer.privacy, href: "/privacy" },
    ],
  },
  {
    lang: "en" as const,
    heading: navEn.footer.agendaHeading,
    links: [
      { label: navEn.footer.dateLinks.today, href: "/en/things-to-do-today" },
      {
        label: navEn.footer.dateLinks.weekend,
        href: "/en/things-to-do-this-weekend",
      },
      { label: navEn.footer.dateLinks.week, href: "/en/this-week" },
      {
        label: navEn.footer.dateLinks.free,
        href: "/en/free-events-this-week",
      },
      {
        label: navEn.footer.dateLinks.neighborhoods,
        href: "/en/neighborhoods",
      },
      { label: navEn.footer.venuesAndSpaces, href: "/en/venues" },
      { label: navEn.topics.liveMusic, href: "/en/live-music" },
      { label: navEn.topics.jazz, href: "/en/jazz" },
      { label: navEn.footer.marketsAndFairs, href: "/en/markets" },
      { label: navEn.footer.independentTheater, href: "/en/theater" },
      { label: navEn.topics.exhibitions, href: "/en/art-exhibitions" },
      ...englishBarrioLinks,
      {
        label: navEn.footer.guideTheater,
        href: "/en/guides/independent-theater-buenos-aires",
      },
      {
        label: navEn.footer.guideLiveMusic,
        href: "/en/guides/buenos-aires-live-music-venues",
      },
      {
        label: navEn.footer.guideFreeCulture,
        href: "/en/guides/free-culture-buenos-aires",
      },
      { label: navEn.footer.about, href: "/en/about" },
    ],
  },
];

const englishDateLinks = [
  { label: navEn.dates.today, href: "/en/things-to-do-today" },
  { label: navEn.dates.weekend, href: "/en/things-to-do-this-weekend" },
  { label: navEn.dates.week, href: "/en/this-week" },
  { label: navEn.dates.free, href: "/en/free-events-this-week" },
  { label: navEn.dates.neighborhoods, href: "/en/neighborhoods" },
];

export function dateNavigation(language: "es" | "en") {
  return language === "en"
    ? { label: navEn.dateNavLabel, links: englishDateLinks }
    : { label: navEs.dateNavLabel, links: dateLinks };
}

const translations = [
  ["/agenda/hoy", "/en/things-to-do-today"],
  ["/agenda/fin-de-semana", "/en/things-to-do-this-weekend"],
  ["/agenda/esta-semana", "/en/this-week"],
  ["/agenda/gratis", "/en/free-events-this-week"],
  ["/agenda/barrios", "/en/neighborhoods"],
  ["/lugares", "/en/venues"],
  ["/agenda/musica-en-vivo", "/en/live-music"],
  ["/agenda/jazz", "/en/jazz"],
  ["/agenda/ferias", "/en/markets"],
  ["/agenda/teatro", "/en/theater"],
  ["/agenda/muestras", "/en/art-exhibitions"],
  ...englishBarrioTranslations,
  [
    "/guia/teatro-independiente-buenos-aires",
    "/en/guides/independent-theater-buenos-aires",
  ],
  [
    "/guia/salas-musica-en-vivo-buenos-aires",
    "/en/guides/buenos-aires-live-music-venues",
  ],
  [
    "/guia/agenda-cultural-gratis-buenos-aires",
    "/en/guides/free-culture-buenos-aires",
  ],
  ["/que-es-ba-eventos", "/en/about"],
] as const;

export function discoveryAlternate(path: string) {
  for (const [es, en] of translations) {
    if (path === es)
      return { href: en, label: navEn.alternateLabel, language: "en" };
    if (path === en)
      return { href: es, label: navEs.alternateLabel, language: "es" };
  }
  return undefined;
}
