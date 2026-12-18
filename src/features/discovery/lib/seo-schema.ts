import { venueInstagramUrl } from "#shared/lib/utils/instagram.ts";

const MARKDOWN_LINK_RE = /\[([^\]]+)\]\([^)]+\)/g;

export function stripMarkdownLinks(text: string): string {
  return text.replace(MARKDOWN_LINK_RE, "$1").trim();
}

export interface BreadcrumbItem {
  readonly name: string;
  readonly path: string;
}

export interface FaqItem {
  readonly question: string;
  readonly answer: string;
}

export interface VenueSchemaInput {
  readonly name: string;
  readonly path: string;
  readonly address?: string | undefined;
  readonly neighborhood?: string | undefined;
  readonly instagramHandle?: string | undefined;
  readonly website?: string | undefined;
}

export function buildOrganizationJsonLd(
  origin: string,
  lang: "es" | "en" = "es"
): Record<string, unknown> {
  return {
    "@type": "Organization",
    "@id": `${origin}/#organization`,
    name: "BA Eventos",
    url: origin,
    logo: `${origin}/icon-512.png`,
    sameAs: [
      "https://www.instagram.com/baeventos.app/",
      "https://t.me/BAEventosBot",
      "https://github.com/HanifCarroll/ba-events",
    ],
    founder: {
      "@type": "Person",
      name: "Hanif Carroll",
      url: "https://www.hanifcarroll.com/",
    },
    areaServed: {
      "@type": "City",
      name: "Buenos Aires",
      containedInPlace: {
        "@type": "Country",
        name: "Argentina",
      },
    },
    description:
      lang === "en"
        ? "Independent, free cultural events agenda for Buenos Aires covering live music, independent theater, film, exhibitions, poetry, and fairs across 800+ local venues. Built by Hanif Carroll; not affiliated with city government or baeventos.com.ar."
        : "Agenda cultural independiente y gratuita de la Ciudad de Buenos Aires con música en vivo, teatro independiente, cine, muestras, poesía y ferias de más de 800 salas locales. Proyecto de Hanif Carroll, sin relación con organismos públicos ni baeventos.com.ar.",
  };
}

export function buildHomeJsonLd(
  origin: string,
  locale: "es" | "en"
): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${origin}/#website`,
        name: "BA Eventos",
        url: origin,
        inLanguage: locale === "es" ? "es-AR" : "en",
        publisher: { "@id": `${origin}/#organization` },
      },
      buildOrganizationJsonLd(origin, locale),
    ],
  };
}

export function buildBreadcrumbJsonLd(
  origin: string,
  items: ReadonlyArray<BreadcrumbItem>
): Record<string, unknown> {
  return {
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: item.path === "/" ? `${origin}/` : `${origin}${item.path}`,
    })),
  };
}

export function buildFaqPageJsonLd(
  faq: ReadonlyArray<FaqItem>
): Record<string, unknown> {
  return {
    "@type": "FAQPage",
    mainEntity: faq.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: stripMarkdownLinks(item.answer),
      },
    })),
  };
}

export function buildAboutPageJsonLd(input: {
  readonly origin: string;
  readonly path: string;
  readonly lang: "es" | "en";
  readonly title: string;
  readonly heading: string;
  readonly description: string;
}): Record<string, unknown> {
  const url = `${input.origin}${input.path}`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "AboutPage",
        "@id": `${url}#webpage`,
        name: input.title,
        description: input.description,
        url,
        inLanguage: input.lang === "es" ? "es-AR" : "en",
        mainEntity: { "@id": `${input.origin}/#organization` },
      },
      buildOrganizationJsonLd(input.origin, input.lang),
      buildBreadcrumbJsonLd(input.origin, [
        { name: "BA Eventos", path: "/" },
        { name: input.heading, path: input.path },
      ]),
    ],
  };
}

export function buildVenuePlaceJsonLd(
  origin: string,
  venue: VenueSchemaInput
): Record<string, unknown> {
  const url = `${origin}${venue.path}`;
  const instagramHref = venueInstagramUrl(venue.instagramHandle);
  const sameAs = [
    ...(instagramHref ? [instagramHref] : []),
    ...(venue.website ? [venue.website] : []),
  ];
  return {
    "@type": "Place",
    "@id": `${url}#place`,
    name: venue.name,
    url,
    address: {
      "@type": "PostalAddress",
      ...(venue.address ? { streetAddress: venue.address } : {}),
      addressLocality: venue.neighborhood || "Buenos Aires",
      addressRegion: "Ciudad Autónoma de Buenos Aires",
      addressCountry: "AR",
    },
    ...(sameAs.length > 0 ? { sameAs } : {}),
  };
}

const ENGLISH_BARRIO_PATHS = new Set([
  "/en/palermo",
  "/en/recoleta",
  "/en/san-telmo",
  "/en/villa-crespo",
  "/en/la-boca",
  "/en/puerto-madero",
]);

export function buildDiscoveryBreadcrumbs(input: {
  readonly path: string;
  readonly lang: "es" | "en";
  readonly heading: string;
  readonly venueName?: string | undefined;
}): ReadonlyArray<BreadcrumbItem> {
  const home: BreadcrumbItem = { name: "BA Eventos", path: "/" };
  if (input.path.startsWith("/agenda/barrio/")) {
    return [
      home,
      { name: "Barrios", path: "/agenda/barrios" },
      { name: input.heading, path: input.path },
    ];
  }
  if (input.path.startsWith("/lugares/")) {
    return [
      home,
      { name: "Salas y espacios", path: "/lugares" },
      { name: input.venueName ?? input.heading, path: input.path },
    ];
  }
  if (input.lang === "en" && ENGLISH_BARRIO_PATHS.has(input.path)) {
    return [
      home,
      { name: "Neighborhoods", path: "/en/neighborhoods" },
      { name: input.heading, path: input.path },
    ];
  }
  return [home, { name: input.heading, path: input.path }];
}

export function buildDiscoveryGraphJsonLd(input: {
  readonly origin: string;
  readonly path: string;
  readonly lang: "es" | "en";
  readonly title: string;
  readonly heading: string;
  readonly description: string;
  readonly itemListElement: ReadonlyArray<Record<string, unknown>>;
  readonly faq: ReadonlyArray<FaqItem>;
  readonly venue?: VenueSchemaInput | undefined;
}): Record<string, unknown> {
  const url = `${input.origin}${input.path}`;
  const itemListId = `${url}#events`;
  const graph: Array<Record<string, unknown>> = [
    {
      "@type": "CollectionPage",
      "@id": `${url}#webpage`,
      name: input.title,
      description: input.description,
      url,
      inLanguage: input.lang === "es" ? "es-AR" : "en",
      mainEntity: { "@id": itemListId },
      ...(input.venue ? { about: { "@id": `${url}#place` } } : {}),
    },
    {
      "@type": "ItemList",
      "@id": itemListId,
      itemListElement: input.itemListElement,
    },
    buildBreadcrumbJsonLd(
      input.origin,
      buildDiscoveryBreadcrumbs({
        path: input.path,
        lang: input.lang,
        heading: input.heading,
        venueName: input.venue?.name,
      })
    ),
  ];

  if (input.venue) {
    graph.push(buildVenuePlaceJsonLd(input.origin, input.venue));
  }

  if (input.faq.length > 0) {
    graph.push(buildFaqPageJsonLd(input.faq));
  }

  return {
    "@context": "https://schema.org",
    "@graph": graph,
  };
}

export function buildBarrioIndexJsonLd(input: {
  readonly origin: string;
  readonly path: string;
  readonly lang: "es" | "en";
  readonly title: string;
  readonly heading: string;
  readonly description: string;
  readonly barrios: ReadonlyArray<{
    readonly name: string;
    readonly href: string;
  }>;
}): Record<string, unknown> {
  const url = `${input.origin}${input.path}`;
  const itemListId = `${url}#barrios`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage",
        "@id": `${url}#webpage`,
        name: input.title,
        description: input.description,
        url,
        inLanguage: input.lang === "es" ? "es-AR" : "en",
        mainEntity: { "@id": itemListId },
      },
      {
        "@type": "ItemList",
        "@id": itemListId,
        numberOfItems: input.barrios.length,
        itemListElement: input.barrios.map((barrio, index) => ({
          "@type": "ListItem",
          position: index + 1,
          name: barrio.name,
          url: `${input.origin}${barrio.href}`,
        })),
      },
      buildBreadcrumbJsonLd(input.origin, [
        { name: "BA Eventos", path: "/" },
        { name: input.heading, path: input.path },
      ]),
    ],
  };
}

export function buildVenueIndexJsonLd(input: {
  readonly origin: string;
  readonly path: string;
  readonly lang: "es" | "en";
  readonly title: string;
  readonly heading: string;
  readonly description: string;
  readonly venues: ReadonlyArray<{
    readonly name: string;
    readonly href: string;
  }>;
}): Record<string, unknown> {
  const url = `${input.origin}${input.path}`;
  const itemListId = `${url}#venues`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage",
        "@id": `${url}#webpage`,
        name: input.title,
        description: input.description,
        url,
        inLanguage: input.lang === "es" ? "es-AR" : "en",
        mainEntity: { "@id": itemListId },
      },
      {
        "@type": "ItemList",
        "@id": itemListId,
        numberOfItems: input.venues.length,
        itemListElement: input.venues.map((venue, index) => ({
          "@type": "ListItem",
          position: index + 1,
          name: venue.name,
          url: `${input.origin}${venue.href}`,
        })),
      },
      buildBreadcrumbJsonLd(input.origin, [
        { name: "BA Eventos", path: "/" },
        { name: input.heading, path: input.path },
      ]),
    ],
  };
}

export function buildMcpPageJsonLd(
  origin: string,
  locale: "es" | "en",
  title: string,
  description: string
): Record<string, unknown> {
  const url = `${origin}/mcp`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebAPI",
        "@id": `${url}#api`,
        name: "BA Eventos MCP",
        description,
        url,
        documentation: url,
        inLanguage: locale === "es" ? "es-AR" : "en",
        isAccessibleForFree: true,
        provider: { "@id": `${origin}/#organization` },
      },
      buildOrganizationJsonLd(origin, locale),
      buildBreadcrumbJsonLd(origin, [
        { name: "BA Eventos", path: "/" },
        { name: title, path: "/mcp" },
      ]),
    ],
  };
}

export function buildGuidePageJsonLd(input: {
  readonly origin: string;
  readonly path: string;
  readonly lang: "es" | "en";
  readonly title: string;
  readonly heading: string;
  readonly description: string;
  readonly publishedAt: string;
  readonly updatedAt: string;
  readonly image: string;
  readonly parentHub: {
    readonly label: string;
    readonly href: string;
  };
  readonly faq: ReadonlyArray<{
    readonly question: string;
    readonly answer: string;
  }>;
}): Record<string, unknown> {
  const url = `${input.origin}${input.path}`;
  const inLanguage = input.lang === "es" ? "es-AR" : "en";
  const graph: Array<Record<string, unknown>> = [
    {
      "@type": "WebPage",
      "@id": `${url}#webpage`,
      url,
      name: input.title,
      description: input.description,
      inLanguage,
      isPartOf: { "@id": `${input.origin}/#website` },
      mainEntity: { "@id": `${url}#article` },
    },
    {
      "@type": "Article",
      "@id": `${url}#article`,
      headline: input.heading,
      name: input.title,
      description: input.description,
      url,
      mainEntityOfPage: { "@id": `${url}#webpage` },
      inLanguage,
      datePublished: `${input.publishedAt}T00:00:00-03:00`,
      dateModified: `${input.updatedAt}T00:00:00-03:00`,
      image: input.image,
      author: { "@id": `${input.origin}/#organization` },
      publisher: { "@id": `${input.origin}/#organization` },
      isPartOf: { "@id": `${input.origin}${input.parentHub.href}#webpage` },
    },
    buildOrganizationJsonLd(input.origin, input.lang),
    buildBreadcrumbJsonLd(input.origin, [
      {
        name: "BA Eventos",
        path: input.lang === "en" ? "/en/this-week" : "/",
      },
      { name: input.parentHub.label, path: input.parentHub.href },
      { name: input.heading, path: input.path },
    ]),
  ];
  if (input.faq.length > 0) {
    graph.push({
      "@type": "FAQPage",
      "@id": `${url}#faq`,
      inLanguage,
      mainEntity: input.faq.map((item) => ({
        "@type": "Question",
        name: item.question,
        acceptedAnswer: {
          "@type": "Answer",
          text: item.answer,
        },
      })),
    });
  }
  return {
    "@context": "https://schema.org",
    "@graph": graph,
  };
}
