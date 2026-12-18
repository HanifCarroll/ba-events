import {
  ENGLISH_BARRIO_SLUGS,
  type EnglishBarrioSlug,
} from "#shared/domain/links.ts";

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
  { label: "Hoy", href: "/agenda/hoy" },
  { label: "Este finde", href: "/agenda/fin-de-semana" },
  { label: "Esta semana", href: "/agenda/esta-semana" },
  { label: "Gratis", href: "/agenda/gratis" },
  { label: "Por barrio", href: "/agenda/barrios" },
];

export const topicLinks = [
  { label: "Teatro", href: "/agenda/teatro" },
  { label: "Música en vivo", href: "/agenda/musica-en-vivo" },
  { label: "Ferias", href: "/agenda/ferias" },
  { label: "Muestras", href: "/agenda/muestras" },
  { label: "Poesía", href: "/agenda/poesia" },
  { label: "Tango", href: "/agenda/tango" },
  { label: "Jazz", href: "/agenda/jazz" },
  { label: "Cine", href: "/agenda/cine" },
];

export const englishTopicLinks = [
  { label: "Live music", href: "/en/live-music" },
  { label: "Jazz", href: "/en/jazz" },
  { label: "Markets", href: "/en/markets" },
  { label: "Theater", href: "/en/theater" },
  { label: "Art exhibitions", href: "/en/art-exhibitions" },
  { label: "Venues", href: "/en/venues" },
  ...englishBarrioLinks,
];

export const footerGroups = [
  {
    heading: "Agenda",
    links: [
      ...dateLinks,
      { label: "Salas y espacios", href: "/lugares" },
      ...topicLinks,
    ],
  },
  {
    heading: "Guías",
    links: [
      {
        label: "Guía de teatro independiente",
        href: "/guia/teatro-independiente-buenos-aires",
      },
      {
        label: "Guía de salas de música en vivo",
        href: "/guia/salas-musica-en-vivo-buenos-aires",
      },
      {
        label: "Guía de cultura gratis",
        href: "/guia/agenda-cultural-gratis-buenos-aires",
      },
    ],
  },
  {
    heading: "BA Eventos",
    links: [
      { label: "Qué es BA Eventos", href: "/que-es-ba-eventos" },
      { label: "Conectá tu asistente de IA", href: "/mcp" },
      { label: "Privacidad", href: "/privacy" },
    ],
  },
  {
    heading: "In English",
    links: [
      { label: "Things to do today", href: "/en/things-to-do-today" },
      {
        label: "Things to do this weekend",
        href: "/en/things-to-do-this-weekend",
      },
      { label: "Things to do this week", href: "/en/this-week" },
      { label: "Free events this week", href: "/en/free-events-this-week" },
      { label: "Neighborhoods", href: "/en/neighborhoods" },
      { label: "Venues", href: "/en/venues" },
      { label: "Live music", href: "/en/live-music" },
      { label: "Jazz", href: "/en/jazz" },
      { label: "Markets & fairs", href: "/en/markets" },
      { label: "Independent theater", href: "/en/theater" },
      { label: "Art exhibitions", href: "/en/art-exhibitions" },
      ...englishBarrioLinks,
      {
        label: "Independent theater guide",
        href: "/en/guides/independent-theater-buenos-aires",
      },
      {
        label: "Live music venues guide",
        href: "/en/guides/buenos-aires-live-music-venues",
      },
      {
        label: "Free culture & a la gorra guide",
        href: "/en/guides/free-culture-buenos-aires",
      },
      { label: "About BA Eventos", href: "/en/about" },
    ],
  },
];

const englishDateLinks = [
  { label: "Today", href: "/en/things-to-do-today" },
  { label: "This weekend", href: "/en/things-to-do-this-weekend" },
  { label: "This week", href: "/en/this-week" },
  { label: "Free", href: "/en/free-events-this-week" },
  { label: "Neighborhoods", href: "/en/neighborhoods" },
];

export function dateNavigation(language: "es" | "en") {
  return language === "en"
    ? { label: "Agenda dates", links: englishDateLinks }
    : { label: "Agenda", links: dateLinks };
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
    if (path === es) return { href: en, label: "In English", language: "en" };
    if (path === en)
      return { href: es, label: "En castellano", language: "es" };
  }
  return undefined;
}
