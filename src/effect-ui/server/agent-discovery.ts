/* oxlint-disable effecttsgo/unstable-api-usage -- allowlisted effect/http-api OpenApi boundary (see docs/effect-4.md) */
import { OpenApi } from "effect/http-api";

import {
  PUBLIC_APP_URL,
  PUBLIC_MCP_SERVER_NAME,
  PUBLIC_MCP_SERVER_VERSION,
  PUBLIC_MCP_TOOLS,
  PUBLIC_MCP_URL,
} from "#shared/contracts/public-catalog.ts";

import { BaEventosApi } from "../api/BaEventosApi.ts";

let cachedOpenApiJson: string | undefined;

export function buildOpenApiJson(): string {
  if (!cachedOpenApiJson) {
    const spec = OpenApi.fromApi(BaEventosApi);
    cachedOpenApiJson = JSON.stringify(spec, null, 2);
  }
  return cachedOpenApiJson;
}

export function buildMcpDiscoveryDocument(appOrigin = PUBLIC_APP_URL) {
  const origin = appOrigin.replace(/\/+$/, "");
  return {
    name: PUBLIC_MCP_SERVER_NAME,
    version: PUBLIC_MCP_SERVER_VERSION,
    description:
      "Public MCP server for searching Buenos Aires cultural events, inspecting event details, and reporting catalog feedback.",
    endpoint: PUBLIC_MCP_URL,
    transport: "streamable-http",
    authentication: {
      required: false,
      type: "none",
    },
    tools: PUBLIC_MCP_TOOLS.map((tool) => ({
      name: tool.name,
      title: tool.title,
      description: tool.description,
    })),
    documentation: {
      llmsTxt: `${origin}/llms.txt`,
      openApi: `${origin}/openapi.json`,
      website: origin,
    },
  };
}

export function buildLlmsTxt(appOrigin = PUBLIC_APP_URL): string {
  const origin = appOrigin.replace(/\/+$/, "");
  const toolLines = PUBLIC_MCP_TOOLS.map(
    (tool) => `- \`${tool.name}\`: ${tool.description}`
  ).join("\n");

  return [
    "# BA Eventos",
    "",
    "> Live cultural agenda for Buenos Aires (concerts, theater, cinema, exhibitions, festivals, and free events in Spanish and English).",
    "",
    "## Machine-Readable Discovery",
    "",
    `- [OpenAPI Specification](${origin}/openapi.json): Live-generated OpenAPI 3.1 contract for the HTTP API.`,
    `- [MCP Server Discovery](${origin}/.well-known/mcp.json): Streamable HTTP Model Context Protocol endpoint and tool catalog.`,
    `- [XML Sitemap](${origin}/sitemap.xml): Canonical index of all public agenda, neighborhood, venue, and event URLs.`,
    "",
    "## MCP Endpoint",
    "",
    `- URL: ${PUBLIC_MCP_URL}`,
    "- Transport: `streamable-http` (unauthenticated, rate-limited)",
    "",
    "### Tools",
    "",
    toolLines,
    "",
    "## Key Public HTTP Endpoints",
    "",
    `- \`GET ${origin}/api/events/happening-soon\`: Upcoming Buenos Aires events.`,
    `- \`GET ${origin}/api/events?q=&neighborhood=&category=&limit=\`: Filtered compact event listing.`,
    `- \`GET ${origin}/api/events/:id\`: Structured public event detail by UUID.`,
    `- \`GET ${origin}/api/discovery/barrios?lang=es|en\`: Neighborhood directory and event counts.`,
    `- \`GET ${origin}/api/discovery/venues?lang=es|en\`: Cultural venues directory.`,
    `- \`POST ${origin}/api/feedback\`: Submit product or catalog feedback.`,
    "",
    "## Public Web Pages",
    "",
    `- [Agenda de hoy](${origin}/agenda/hoy)`,
    `- [Agenda del finde](${origin}/agenda/finde)`,
    `- [Eventos gratis](${origin}/agenda/gratis)`,
    `- [Barrios](${origin}/agenda/barrios) / [Neighborhoods (EN)](${origin}/en/neighborhoods)`,
    `- [Lugares](${origin}/lugares) / [Venues (EN)](${origin}/en/venues)`,
    "",
  ].join("\n");
}
