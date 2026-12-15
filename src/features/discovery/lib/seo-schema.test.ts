import { describe, expect, it } from "vitest";

import {
  buildAboutPageJsonLd,
  buildBarrioIndexJsonLd,
  buildDiscoveryGraphJsonLd,
  buildGuidePageJsonLd,
  buildHomeJsonLd,
  buildMcpPageJsonLd,
  stripMarkdownLinks,
} from "./seo-schema.ts";

describe("seo-schema builders", () => {
  it("strips markdown links for clean FAQ structured data answers", () => {
    expect(
      stripMarkdownLinks(
        "Ver [hoy](/agenda/hoy) o [esta semana](/agenda/esta-semana)."
      )
    ).toBe("Ver hoy o esta semana.");
  });

  it("builds WebSite and Organization graph for home", () => {
    const graph = buildHomeJsonLd("https://baeventos.com", "es")[
      "@graph"
    ] as Array<Record<string, unknown>>;
    expect(graph.map((node) => node["@type"])).toEqual([
      "WebSite",
      "Organization",
    ]);
    expect(graph[0]?.inLanguage).toBe("es-AR");
    expect(graph[1]?.sameAs).toContain(
      "https://www.instagram.com/baeventos.app/"
    );
  });

  it("builds discovery graph with CollectionPage, ItemList, BreadcrumbList, Place, and FAQPage", () => {
    const doc = buildDiscoveryGraphJsonLd({
      origin: "https://baeventos.com",
      path: "/lugares/niceto-club",
      lang: "es",
      title: "Niceto Club — eventos | BA Eventos",
      heading: "Niceto Club",
      description: "Próximos recitales en Niceto Club.",
      itemListElement: [{ "@type": "ListItem", position: 1, item: {} }],
      faq: [
        {
          question: "¿Dónde queda?",
          answer: "En [Palermo](/agenda/barrio/palermo).",
        },
      ],
      venue: {
        name: "Niceto Club",
        path: "/lugares/niceto-club",
        address: "Av. Cnel. Niceto Vega 5510",
        neighborhood: "Palermo",
        instagramHandle: "nicetoclub",
        website: "https://nicetoclub.com/",
      },
    });
    const graph = doc["@graph"] as Array<Record<string, unknown>>;
    expect(graph.map((node) => node["@type"])).toEqual([
      "CollectionPage",
      "ItemList",
      "BreadcrumbList",
      "Place",
      "FAQPage",
    ]);
    const place = graph.find((node) => node["@type"] === "Place");
    expect(place?.sameAs).toEqual([
      "https://www.instagram.com/nicetoclub/",
      "https://nicetoclub.com/",
    ]);
    const faq = graph.find((node) => node["@type"] === "FAQPage");
    const faqEntities = faq?.mainEntity as
      | Array<Record<string, Record<string, unknown>>>
      | undefined;
    expect(faqEntities?.[0]?.acceptedAnswer?.text).toBe("En Palermo.");
  });

  it("builds AboutPage, BarrioIndex, and MCP graphs", () => {
    const aboutGraph = buildAboutPageJsonLd({
      origin: "https://baeventos.com",
      path: "/en/about",
      lang: "en",
      title: "About BA Eventos",
      heading: "About BA Eventos",
      description: "Independent Buenos Aires culture listings.",
    })["@graph"] as Array<Record<string, unknown>>;
    expect(aboutGraph.map((node) => node["@type"])).toEqual([
      "AboutPage",
      "Organization",
      "BreadcrumbList",
    ]);

    const barriosGraph = buildBarrioIndexJsonLd({
      origin: "https://baeventos.com",
      path: "/agenda/barrios",
      lang: "es",
      title: "Agenda por barrio",
      heading: "Agenda por barrio",
      description: "48 barrios",
      barrios: [
        { name: "Almagro", href: "/agenda/barrio/almagro" },
        { name: "Palermo", href: "/agenda/barrio/palermo" },
      ],
    })["@graph"] as Array<Record<string, unknown>>;
    expect(barriosGraph.map((node) => node["@type"])).toEqual([
      "CollectionPage",
      "ItemList",
      "BreadcrumbList",
    ]);

    const mcpGraph = buildMcpPageJsonLd(
      "https://baeventos.com",
      "es",
      "Conector MCP",
      "Conectá BA Eventos a Claude o ChatGPT."
    )["@graph"] as Array<Record<string, unknown>>;
    expect(mcpGraph.map((node) => node["@type"])).toEqual([
      "WebAPI",
      "Organization",
      "BreadcrumbList",
    ]);

    const guideGraph = buildGuidePageJsonLd({
      origin: "https://baeventos.com",
      path: "/guia/teatro-independiente-buenos-aires",
      lang: "es",
      title: "Cómo funciona el teatro independiente en BA | BA Eventos",
      heading: "Cómo funciona el teatro independiente en Buenos Aires",
      description: "Guía práctica del circuito off porteño.",
      publishedAt: "2026-12-15",
      updatedAt: "2026-12-15",
      image: "https://baeventos.com/og-image-2026.jpg",
      parentHub: { label: "Teatro", href: "/agenda/teatro" },
      faq: [
        {
          question: "¿Qué diferencia al teatro independiente?",
          answer: "Salas pequeñas gestionadas por cooperativas y artistas.",
        },
      ],
    })["@graph"] as Array<Record<string, unknown>>;
    expect(guideGraph.map((node) => node["@type"])).toEqual([
      "WebPage",
      "Article",
      "Organization",
      "BreadcrumbList",
      "FAQPage",
    ]);
  });
});
