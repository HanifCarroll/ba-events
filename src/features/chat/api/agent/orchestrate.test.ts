import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Fiber } from "effect";

import {
  upsertEventBackground,
  upsertVenueProfile,
} from "#shared/lib/background/store.server.ts";
import {
  getEventFactsByIds,
  getPinnedEventById,
} from "#shared/lib/db/client.server.ts";
import { bindTestRequestBindings } from "#shared/lib/db/request-bindings.server.ts";
import { warmRecommendationFallback } from "#shared/lib/recommendation-framing.ts";
import type {
  CanonicalChatResponse,
  ChatEventPayload,
  EventWithVenue,
} from "#shared/lib/types.ts";

import { freshD1 } from "../../../../../tests/support/d1.ts";
import { createGetDirectionsTool } from "../tools/get-directions.ts";
import type { SearchEventsInput } from "../tools/search-events.ts";
import { asksForAlternatives } from "./answer-constraints.ts";
import { buildPriorContext } from "./follow-up.ts";
import {
  formatSearchStatusDetail,
  orchestrate,
  orchestrateEffect,
  type AgentRun,
} from "./orchestrate.ts";
import { searchContextFromCanonical } from "./search-context.ts";

const base = {
  requestId: "request-1",
  userContext: { userId: null, isAuthenticated: false },
  locale: "en" as const,
  originalQuery: "How can I share this event with a friend?",
  priorDisplayedEvents: [],
};

const priorEvent = (id: string, name: string) =>
  ({
    id,
    name,
    starts_at: "2026-08-30T20:00:00.000Z",
    ends_at: null,
    is_all_day: false,
    time_tba: false,
    venue_id: null,
    venue_name: "Venue",
    venue_neighborhood: "Palermo",
    venue_address: null,
    categories: [],
    price: null,
    is_free: true,
    min_age: null,
    image_url: null,
    link: null,
    ticket_url: null,
    source: "source",
    external_id: null,
    status: "scheduled",
    location_hidden: false,
    location_tba: false,
    description_unavailable: false,
    embedding: undefined,
    enrichment_status: "completed",
    enrichment_error: null,
    enriched_at: null,
    facets: {},
    created_at: "",
    updated_at: "",
    saved: null,
  }) as unknown as ChatEventPayload;

describe("search follow-up boundaries", () => {
  it.each(["empty final text", "planner failure"])(
    "keeps the ordinary no-results fallback after %s",
    async (scenario) => {
      const result = await orchestrate({
        ...base,
        originalQuery: "Find a free show in Recoleta.",
        readExecutors: {
          search: async () => ({ success: true, events: [], formatted: "" }),
        },
        runAgentFn: async (input) => {
          const toolCallId = "empty-search";
          const output = await input.tools.search_events.execute!(
            { objective: "search" },
            { toolCallId, messages: input.messages, context: undefined }
          );
          if (scenario === "planner failure")
            throw new Error("Synthetic planner failure");
          return {
            text: "",
            responseId: null,
            steps: [{ toolResults: [{ toolCallId, output }] }],
          };
        },
      });
      expect(result.canonical).toMatchObject({
        kind: "no_results",
        text: "Something went wrong. Please try again.",
        provenance: { fallbackUsed: true, fallbackReason: "planner_error" },
      });
    }
  );

  it.each([
    ["What's on tonight?", "tonight"],
    ["¿Qué hay esta noche?", "tonight"],
    ["What's on today?", "today"],
    ["¿Qué hay hoy?", "today"],
    ["What is happening right now?", "now"],
  ] as const)(
    "uses the guest’s explicit daypart for %s when the planner sends now",
    async (originalQuery, timeFilter) => {
      const result = await orchestrate({
        ...base,
        originalQuery,
        readExecutors: {
          search: async () => ({ success: true, events: [], formatted: "" }),
        },
        runAgentFn: async (input) => {
          const toolCallId = "daypart-search";
          const output = await input.tools.search_events.execute!(
            { objective: "search", timeFilter: "now" },
            { toolCallId, messages: input.messages, context: undefined }
          );
          return {
            text: "No matching events.",
            responseId: null,
            steps: [{ toolResults: [{ toolCallId, output }] }],
          };
        },
      });
      expect(result.reads[0]).toMatchObject({
        input: { timeFilter },
        success: true,
      });
    }
  );

  it.each([
    "Any alternatives?",
    "Other options?",
    "¿Hay otras opciones?",
    "¿Alguna alternativa?",
  ])("repeats an existing search for the bare request %s", (text) => {
    expect(asksForAlternatives(text)).toBe(true);
  });

  it.each([
    "música alternativa",
    "alternative rock",
    "Any alternatives in Palermo?",
    "Other options tomorrow?",
    "¿Hay otras opciones de jazz?",
    "Is there another option to get there?",
  ])("leaves qualified or unrelated wording with the planner: %s", (text) => {
    expect(asksForAlternatives(text)).toBe(false);
  });
});

describe("recommendation follow-ups", () => {
  it.each([
    [
      "Any other options in Palermo?",
      { timeFilter: "today", neighborhoods: ["Palermo"] },
    ],
    ["What else is on tomorrow?", { timeFilter: "tomorrow" }],
    [
      "¿Hay música alternativa esta noche?",
      { timeFilter: "tonight", query: "música alternativa" },
    ],
  ] satisfies Array<[string, SearchEventsInput]>)(
    "keeps the planner query and other tools for %s",
    async (originalQuery, constraints) => {
      const proposed = { objective: "search" as const, ...constraints };
      const event = priorEvent("previous-card", "Example venue performance");
      const result = await orchestrate({
        ...base,
        originalQuery,
        shownEventIds: new Set([event.id]),
        lastSearch: {
          originalQuery: "What's on today?",
          input: { timeFilter: "today", isFree: true },
        },
        readExecutors: {
          search: async (value, context) => {
            expect(value).toEqual(proposed);
            expect(context.excludeShownEvents).toBe(false);
            return { success: true, events: [event], formatted: "" };
          },
        },
        runAgentFn: async (input) => {
          expect(input.repeatSearch).toBe(false);
          expect(input.tools.get_directions).toBeDefined();
          const toolCallId = "search";
          const output = await input.tools.search_events.execute!(proposed, {
            toolCallId,
            messages: input.messages,
            context: undefined,
          });
          return {
            text: "Here’s an option.",
            responseId: null,
            steps: [{ toolResults: [{ toolCallId, output }] }],
          };
        },
      });
      expect(result.canonical.events[0]?.id).toBe(event.id);
    }
  );

  it("keeps directions available without a forced search for a travel alternative", async () => {
    const event = priorEvent("nearby-event", "Nearby event");
    const result = await orchestrate({
      ...base,
      originalQuery: "Is there another option to get there?",
      lastSearch: {
        originalQuery: "What's on today?",
        input: { timeFilter: "today" },
      },
      priorDisplayedEvents: [
        {
          assistantMessageId: "prior",
          requestId: "prior",
          createdAt: null,
          events: [
            {
              eventId: event.id,
              displayIndex: 0,
              name: event.name,
              saved: null,
            },
          ],
        },
      ],
      readExecutors: {
        directions: async ({ eventId }) => ({
          success: true,
          directions: {
            eventId,
            venueName: "Test hall",
            address: "Example 123",
            mapsUrl: "https://example.test/map",
          },
          formatted: "",
        }),
      },
      runAgentFn: async (input) => {
        expect(input.repeatSearch).toBe(false);
        const toolCallId = "directions";
        const output = await input.tools.get_directions.execute!(
          { eventRef: "prior:event_0" },
          { toolCallId, messages: input.messages, context: undefined }
        );
        return {
          text: "Here is another route to the venue.",
          responseId: null,
          steps: [{ toolResults: [{ toolCallId, output }] }],
        };
      },
    });
    expect(result.canonical.kind).toBe("directions");
    expect(result.reads.map((read) => read.toolName)).toEqual([
      "get_directions",
    ]);
  });

  it.each([
    ["It starts at 21:00.", false],
    ["The listing says doors at 20:00.", false],
    ["The listing says the show starts at 21:00.", false],
    ["The listing says doors at 21:00.", true],
    ["The listing says doors at 9 p.m.", true],
  ] as const)(
    "only retains a time TBA reason if the listing supports it: %s",
    async (reason, supported) => {
      const event: ChatEventPayload = {
        ...priorEvent("unknown-time", "Synthetic blues show"),
        time_tba: true,
        description_es: "Puertas a las 21:00.",
      };
      const result = await orchestrate({
        ...base,
        originalQuery: "Show me some blues.",
        readExecutors: {
          search: async () => ({
            success: true,
            events: [event],
            formatted: "",
          }),
        },
        runAgentFn: async (input) => {
          const toolCallId = "search";
          const output = await input.tools.search_events.execute!(
            { objective: "search" },
            { toolCallId, messages: input.messages, context: undefined }
          );
          return {
            text: `ACK: Here’s an option for you.\nREASON_1: ${reason}\nNEXT: Would you like directions?`,
            responseId: null,
            steps: [
              {
                toolCalls: [{ toolCallId, toolName: "search_events" }],
                toolResults: [
                  { toolCallId, toolName: "search_events", output },
                ],
              },
            ],
          };
        },
      });
      expect(result.canonical.events[0].recommendation_reason).toBe(
        supported ? reason : undefined
      );
      expect(result.executionTrace[0].toolResults[0].output).toMatchObject({
        events: [{ starts_at: event.starts_at, time_tba: true }],
      });
    }
  );

  it("does not present a time as confirmed in event detail prose", async () => {
    const event: ChatEventPayload = {
      ...priorEvent("unknown-time", "Synthetic blues show"),
      time_tba: true,
    };
    const result = await orchestrate({
      ...base,
      originalQuery: "What time does it start?",
      priorDisplayedEvents: [
        {
          assistantMessageId: "prior",
          requestId: "prior",
          createdAt: null,
          events: [
            {
              eventId: event.id,
              displayIndex: 0,
              name: event.name,
              saved: null,
            },
          ],
        },
      ],
      readExecutors: {
        eventDetails: async () => ({
          success: true,
          events: [event],
          formatted: "",
        }),
      },
      runAgentFn: async (input) => {
        const toolCallId = "detail";
        const output = await input.tools.get_event_details.execute!(
          { eventRef: "prior:event_0" },
          { toolCallId, messages: input.messages, context: undefined }
        );
        return {
          text: "It starts at 9 pm.",
          responseId: null,
          steps: [
            {
              toolResults: [
                { toolCallId, toolName: "get_event_details", output },
              ],
            },
          ],
        };
      },
    });
    expect(result.canonical).toMatchObject({
      kind: "event_details",
      text: "The listing doesn’t confirm a start time.",
      events: [],
    });
  });
  it("keeps valid times and other sentences when one event has an unsupported timing claim", async () => {
    const known = priorEvent("known", "Evening Cinema");
    const unknown: ChatEventPayload = {
      ...priorEvent("unknown", "Blue Set"),
      time_tba: true,
      description_es: "Puertas a las 21:00.",
    };
    const originalText =
      "Evening Cinema starts at 17:00. For Blue Set, the listing says doors at 21:00. The listing says the show starts at 21:00. The subway closes at midnight. Bring cash.";
    const result = await orchestrate({
      ...base,
      originalQuery: "When are my saved events?",
      readExecutors: {
        listSaved: async () => ({
          success: true,
          events: [known, unknown],
          formatted: "",
        }),
      },
      runAgentFn: async (input) => {
        const toolCallId = "saved";
        const output = await input.tools.list_saved_events.execute!(
          {},
          { toolCallId, messages: input.messages, context: undefined }
        );
        return {
          text: originalText,
          responseId: null,
          steps: [{ toolResults: [{ toolCallId, output }] }],
        };
      },
    });
    expect(result.canonical.text).toBe(
      "Evening Cinema starts at 17:00. For Blue Set, the listing says doors at 21:00. The listing doesn’t confirm a start time. The subway closes at midnight. Bring cash."
    );
  });

  for (const kind of [
    "search_events",
    "get_event_details",
    "list_saved_events",
  ] as const) {
    it(`sends complete source descriptions without redundant presentation copies for ${kind}`, async () => {
      const original: ChatEventPayload = {
        ...priorEvent("original", "Original-source event"),
        description_en: `Original English ${"source text ".repeat(500)}Final exact source fact.`,
        description_es: "Texto original completo.",
        description_display_en: "Rendered English copy.",
        description_display_es: "Copia renderizada.",
        description_summary_en: "English summary.",
        description_summary_es: "Resumen.",
      };
      const display: ChatEventPayload = {
        ...original,
        id: "display",
        description_en: null,
        description_es: null,
      };
      const summary: ChatEventPayload = {
        ...display,
        id: "summary",
        description_display_en: null,
        description_display_es: null,
      };
      const events = [original, display, summary];
      let supplied: Array<Record<string, unknown>> = [];
      const read = async () => ({ success: true, events, formatted: "{}" });
      const result = await orchestrate({
        ...base,
        priorDisplayedEvents: [
          {
            requestId: "prior",
            assistantMessageId: "home",
            createdAt: null,
            events: [
              {
                eventId: original.id,
                displayIndex: 0,
                name: original.name,
                saved: null,
              },
            ],
          },
        ],
        readExecutors: { search: read, eventDetails: read, listSaved: read },
        runAgentFn: async (input) => {
          const selected = input.tools[kind] as unknown as {
            execute: (
              value: unknown,
              options: unknown
            ) => Promise<{ events: Array<Record<string, unknown>> }>;
          };
          const output = await selected.execute(
            kind === "get_event_details"
              ? { eventRef: "prior:event_0", purpose: "recommendation" }
              : kind === "search_events"
                ? { objective: "search" }
                : {},
            { toolCallId: "description-read" }
          );
          supplied = output.events;
          return {
            text: "Here are the available source details.",
            steps: [
              {
                toolResults: [
                  { toolCallId: "description-read", toolName: kind, output },
                ],
              },
            ],
            responseId: null,
          };
        },
      });
      expect(supplied[0]).toMatchObject({
        description_en: original.description_en,
        description_es: original.description_es,
      });
      for (const field of [
        "description_display_en",
        "description_display_es",
        "description_summary_en",
        "description_summary_es",
      ])
        expect(supplied[0]).not.toHaveProperty(field);
      expect(supplied[1]).toMatchObject({
        description_en: null,
        description_es: null,
        description_display_en: display.description_display_en,
        description_display_es: display.description_display_es,
      });
      expect(supplied[1]).not.toHaveProperty("description_summary_en");
      expect(supplied[2]).toMatchObject({
        description_summary_en: summary.description_summary_en,
        description_summary_es: summary.description_summary_es,
      });
      expect(supplied[2]).not.toHaveProperty("description_display_en");
      expect(result.canonical.events[0]).toMatchObject({
        description_en: original.description_en,
        description_display_en: original.description_display_en,
        description_summary_en: original.description_summary_en,
      });
    });
  }

  it("passes authoritative prices and source descriptions/links without inferring missing facts", async () => {
    const events: ChatEventPayload[] = [
      {
        ...priorEvent("unknown", "Music-sounding title"),
        price: null,
        is_free: false,
        link: null,
        ticket_url: null,
        description_es: null,
        description_en: null,
        description_display_es: null,
        description_display_en: null,
        description_summary_es: null,
        description_summary_en: null,
        description_unavailable: true,
        categories: ["music"],
        facets: {
          eventType: ["concert"],
          genres: [],
          activities: ["live-music"],
          vibes: [],
          audience: [],
          setting: ["seated"],
        },
      },
      {
        ...priorEvent("zero", "Zero-price event"),
        price: 0,
        is_free: false,
        description_en: "Exact source description.",
        link: "https://source.example.test/event",
        ticket_url: "https://tickets.example.test/event",
      },
      {
        ...priorEvent("pwyc", "Show a la gorra"),
        price: 0,
        is_free: true,
        payWhatYouCan: true,
      },
    ];
    let supplied: Array<Record<string, unknown>> = [];
    const result = await orchestrate({
      ...base,
      readExecutors: {
        search: async () => ({ success: true, events, formatted: "{}" }),
      },
      runAgentFn: async (input) => {
        const search = input.tools.search_events as unknown as {
          execute: (
            value: unknown,
            options: unknown
          ) => Promise<{ events: Array<Record<string, unknown>> }>;
        };
        const output = await search.execute(
          { objective: "search" },
          { toolCallId: "source-read" }
        );
        supplied = output.events;
        return {
          text: "Here are the source details.",
          steps: [
            {
              toolResults: [
                {
                  toolCallId: "source-read",
                  toolName: "search_events",
                  output,
                },
              ],
            },
          ],
          responseId: null,
        };
      },
    });
    expect(supplied[0]).toMatchObject({
      price: null,
      is_free: false,
      link: null,
      ticket_url: null,
      description_en: null,
      description_es: null,
      description_summary_en: null,
      description_unavailable: true,
    });
    expect(supplied[0]).not.toHaveProperty("description_display_en");
    expect(supplied[0]).not.toHaveProperty("facets");
    expect(supplied[1]).toMatchObject({
      price: 0,
      is_free: true,
      description_en: events[1].description_en,
      link: events[1].link,
      ticket_url: events[1].ticket_url,
    });
    expect(supplied[2]).toMatchObject({
      price: null,
      is_free: false,
      payWhatYouCan: true,
    });
    expect(result.canonical.events[0]).toMatchObject({
      price: null,
      is_free: false,
      link: null,
      ticket_url: null,
    });
    expect(result.canonical.events[1]).toMatchObject({
      price: 0,
      link: events[1].link,
      ticket_url: events[1].ticket_url,
    });
  });

  for (const origin of ["prior", "pinned"] as const) {
    it(`rechecks event-owned ${origin} venue handles before exposing location details`, async () => {
      const event = {
        ...priorEvent("event-1", "Hidden event"),
        location_hidden: true,
        venue_id: "private-venue",
        venue_address: "Secret street 123",
      };
      let venueReads = 0;
      const outputs: Array<Record<string, unknown>> = [];
      const directions = createGetDirectionsTool({
        getEventWithVenue: async () => event as unknown as EventWithVenue,
        getVenueById: async () => {
          venueReads++;
          throw new Error("Unexpected venue fallback");
        },
      });
      const ref = origin === "pinned" ? "pinned_venue" : "prior:event_0:venue";
      await orchestrate({
        ...base,
        priorDisplayedEvents: [
          {
            requestId: "prior",
            assistantMessageId: "assistant",
            createdAt: null,
            events: [
              {
                eventId: event.id,
                displayIndex: 0,
                name: event.name,
                saved: null,
              },
            ],
          },
        ],
        // Simulate an older venue handle whose event has since become private.
        venueByEventId: new Map([
          [event.id, { venueId: event.venue_id, venueName: event.venue_name }],
        ]),
        pin:
          origin === "pinned"
            ? {
                requested: true,
                status: "resolved",
                eventId: event.id,
                venueId: event.venue_id,
              }
            : undefined,
        readExecutors: {
          eventDetails: async () => ({
            success: true,
            events: [event],
            formatted: "{}",
          }),
          directions: (input, context) => directions.execute(input, context),
          venueDetails: async () => {
            venueReads++;
            throw new Error("Unexpected venue read");
          },
        },
        runAgentFn: async (input) => {
          const toolResults = [];
          for (const toolName of ["get_venue_details", "get_directions"]) {
            const tool = input.tools[toolName] as unknown as {
              execute: (
                value: unknown,
                options: unknown
              ) => Promise<Record<string, unknown>>;
            };
            const output = await tool.execute(
              { venueRef: ref },
              { toolCallId: toolName }
            );
            outputs.push(output);
            toolResults.push({ toolCallId: toolName, toolName, output });
          }
          return {
            text: "Check the original source for the location.",
            steps: [{ toolResults }],
            responseId: null,
          };
        },
      });
      expect(outputs).toHaveLength(2);
      expect(
        outputs.every(
          (output) =>
            output.success === false && output.error === "location_unavailable"
        )
      ).toBe(true);
      expect(JSON.stringify(outputs)).not.toContain(event.venue_address);
      expect(venueReads).toBe(0);
    });
  }

  for (const kind of [
    "search_events",
    "get_event_details",
    "list_saved_events",
  ] as const) {
    it(`keeps hidden addresses out of ${kind} model input, previews and final cards`, async () => {
      const event = {
        ...priorEvent("event-1", "Private-location event"),
        venue_id: "private-venue",
        venue_address: "Secret street 123",
        location_hidden: true,
      };
      let venueReads = 0;
      const outputs: Array<Record<string, unknown>> = [];
      const previews: string[] = [];
      const directions = createGetDirectionsTool({
        getEventWithVenue: async () => event as unknown as EventWithVenue,
        getVenueById: async () => {
          venueReads++;
          throw new Error("Unexpected venue fallback");
        },
      });
      const read = async () => ({
        success: true,
        events: [event],
        formatted: "{}",
      });
      const result = await orchestrate({
        ...base,
        priorDisplayedEvents: [
          {
            requestId: "prior",
            assistantMessageId: "assistant",
            createdAt: null,
            events: [
              {
                eventId: event.id,
                displayIndex: 0,
                name: event.name,
                saved: null,
              },
            ],
          },
        ],
        onProgress: (response) => {
          previews.push(JSON.stringify(response));
        },
        readExecutors: {
          search: read,
          eventDetails: read,
          listSaved: read,
          directions: (input, context) => directions.execute(input, context),
          venueDetails: async () => {
            venueReads++;
            throw new Error("Unexpected venue read");
          },
        },
        runAgentFn: async (input) => {
          const invoke = async (
            toolName: string,
            value: unknown,
            toolCallId: string
          ) => {
            const tool = input.tools[toolName] as unknown as {
              execute: (
                value: unknown,
                options: unknown
              ) => Promise<Record<string, unknown>>;
            };
            const output = await tool.execute(value, { toolCallId });
            outputs.push(output);
            return { toolCallId, toolName, output };
          };
          const toolResults = [
            await invoke(
              kind,
              kind === "get_event_details"
                ? { eventRef: "prior:event_0" }
                : kind === "search_events"
                  ? { objective: "search" }
                  : {},
              "private-read"
            ),
            await invoke(
              "get_venue_details",
              { venueRef: "private-read:venue_0" },
              "private-venue-read"
            ),
            await invoke(
              "get_directions",
              { eventRef: "private-read:event_0" },
              "private-directions"
            ),
          ];
          return {
            text: "The event location is hidden.",
            steps: [{ toolResults }],
            responseId: null,
          };
        },
      });
      expect(
        (outputs[0].events as Array<Record<string, unknown>>)[0]
      ).toMatchObject({ venue_address: null, location_hidden: true });
      expect(
        (outputs[0].events as Array<Record<string, unknown>>)[0]
      ).not.toHaveProperty("venueRef");
      expect(outputs[1]).toMatchObject({
        success: false,
        error: "unknown_venue_ref",
      });
      expect(outputs[2]).toMatchObject({
        success: false,
        error: "location_unavailable",
      });
      if (kind === "get_event_details")
        expect(result.canonical.events).toEqual([]);
      else expect(result.canonical.events[0].venue_address).toBeNull();
      expect(result.canonical.directions).toBeNull();
      expect(previews.length).toBeGreaterThan(0);
      expect(
        [
          ...previews,
          JSON.stringify(outputs),
          JSON.stringify(result.canonical),
        ].join("\n")
      ).not.toContain(event.venue_address);
      expect(venueReads).toBe(0);
    });
  }

  for (const timeTba of [true, false]) {
    it(`passes ${timeTba ? "the known date and separate door time" : "verified local times"} to the model`, async () => {
      const event = {
        ...priorEvent("dated-event", "Source event"),
        starts_at: "2026-10-14T01:00:00.000Z",
        ends_at: "2026-10-14T04:00:00.000Z",
        doors_at: "2026-10-14T00:00:00.000Z",
        time_tba: timeTba,
      };
      let modelEvent: Record<string, unknown> | undefined;
      const result = await orchestrate({
        ...base,
        readExecutors: {
          search: async () => ({
            success: true,
            events: [event],
            formatted: "{}",
          }),
        },
        runAgentFn: async (input) => {
          const search = input.tools.search_events as unknown as {
            execute: (
              value: unknown,
              options: unknown
            ) => Promise<{ events: Array<Record<string, unknown>> }>;
          };
          const output = await search.execute(
            { objective: "search" },
            { toolCallId: "date-read" }
          );
          modelEvent = output.events[0];
          return {
            text: "Here are the available details.",
            steps: [
              {
                toolResults: [
                  {
                    toolCallId: "date-read",
                    toolName: "search_events",
                    output,
                  },
                ],
              },
            ],
            responseId: null,
          };
        },
      });
      expect(modelEvent).toMatchObject({
        starts_at: timeTba
          ? "2026-10-13"
          : "2026-10-13 22:00 (America/Argentina/Buenos_Aires)",
        ends_at: timeTba
          ? null
          : "2026-10-14 01:00 (America/Argentina/Buenos_Aires)",
        doors_at: "2026-10-13 21:00 (America/Argentina/Buenos_Aires)",
        time_tba: timeTba,
      });
      // Cards retain source timestamps and the explicit unknown-time flag.
      expect(result.canonical.events[0]).toMatchObject({
        starts_at: event.starts_at,
        ends_at: event.ends_at,
        doors_at: event.doors_at,
        time_tba: timeTba,
      });
    });
  }

  it("exposes only the declared read and framing tools, including for save requests", async () => {
    await orchestrate({
      ...base,
      originalQuery: "Save the second event",
      runAgentFn: async (input) => {
        expect(Object.keys(input.tools).sort()).toEqual([
          "ask_clarification",
          "get_directions",
          "get_event_details",
          "get_venue_details",
          "list_saved_events",
          "lookup_background",
          "recommendations_mismatch",
          "search_events",
        ]);
        return {
          text: "Use the event save button.",
          steps: [],
          responseId: null,
        };
      },
    });
  });

  for (const parallel of [false, true]) {
    it(`rejects excess ${parallel ? "parallel" : "sequential"} tool calls before invoking the business reader`, async () => {
      let businessReads = 0;
      const outputs: Array<{ success?: boolean; error?: string }> = [];
      const result = await orchestrate({
        ...base,
        priorDisplayedEvents: [
          {
            requestId: "prior",
            assistantMessageId: "assistant",
            createdAt: null,
            events: [
              {
                eventId: "event-1",
                displayIndex: 0,
                name: "Verified event",
                saved: null,
              },
            ],
          },
        ],
        readExecutors: {
          eventDetails: async () => {
            businessReads++;
            await Promise.resolve();
            return {
              success: true,
              events: [priorEvent("event-1", "Verified event")],
              formatted: "{}",
            };
          },
        },
        runAgentFn: async (input) => {
          const details = input.tools.get_event_details as unknown as {
            execute: (
              value: unknown,
              options: unknown
            ) => Promise<{ success?: boolean; error?: string }>;
          };
          const read = (index: number) =>
            details.execute(
              { eventRef: "prior:event_0", purpose: "details" },
              { toolCallId: `bounded-${index}` }
            );
          if (parallel)
            outputs.push(
              ...(await Promise.all(
                Array.from({ length: 10 }, (_, index) => read(index))
              ))
            );
          else
            for (let index = 0; index < 10; index++)
              outputs.push(await read(index));
          return {
            text: "Here are the verified details.",
            steps: [
              {
                toolResults: outputs.map((output, index) => ({
                  toolCallId: `bounded-${index}`,
                  toolName: "get_event_details",
                  output,
                })),
              },
            ],
            responseId: null,
          };
        },
      });
      expect(businessReads).toBe(8);
      expect(outputs.slice(0, 8).every((output) => output.success)).toBe(true);
      expect(outputs.slice(8)).toEqual([
        expect.objectContaining({ success: false, error: "tool_call_limit" }),
        expect.objectContaining({ success: false, error: "tool_call_limit" }),
      ]);
      expect(result.canonical.events).toEqual([]);
      expect(result.reads.filter((read) => read.success)).toHaveLength(8);
    });
  }

  it("aborts a real tool deadline, keeps earlier reads and ignores a late completion", async () => {
    let received: AbortSignal | undefined;
    let finishLateRead: () => void = () => {};
    let toolError: unknown;
    const previews: string[][] = [];
    const result = await orchestrate({
      ...base,
      originalQuery: "Find events",
      onProgress: (preview) =>
        previews.push(preview.events.map((event) => event.id)),
      readExecutors: {
        search: async () => ({
          success: true,
          events: [priorEvent("kept-event", "Kept event")],
          formatted: "{}",
        }),
        eventDetails: async (_input, context) => {
          received = context.abortSignal;
          return new Promise((resolve) => {
            finishLateRead = () =>
              resolve({
                success: true,
                events: [priorEvent("late-event", "Late event")],
                formatted: "{}",
              });
          });
        },
      },
      runAgentFn: async (input) => {
        const search = input.tools.search_events as unknown as {
          execute: (value: unknown, options: unknown) => Promise<unknown>;
        };
        const details = input.tools.get_event_details as unknown as {
          execute: (
            value: unknown,
            options: unknown
          ) => Promise<{ error?: unknown }>;
        };
        await search.execute(
          { objective: "search", query: "events", limit: 1 },
          { toolCallId: "kept-read" }
        );
        toolError = (
          await details.execute(
            { eventRef: "kept-read:event_0", purpose: "details" },
            { toolCallId: "late-read" }
          )
        ).error;
        throw new Error("Final generation unavailable");
      },
    });
    expect(received?.aborted).toBe(true);
    expect(toolError).toBe("tool_timeout");
    expect(result.canonical.events.map((event) => event.id)).toEqual([
      "kept-event",
    ]);
    expect(result.canonical.provenance.fallbackUsed).toBe(true);
    const previewCount = previews.length;
    finishLateRead();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(previews).toHaveLength(previewCount);
    expect(previews.flat()).not.toContain("late-event");
  }, 12_000);

  it("propagates SDK step cancellation to an in-flight read and excludes its late result", async () => {
    const sdk = new AbortController();
    let readSignal: AbortSignal | undefined;
    const previews: unknown[] = [];
    const result = await orchestrate({
      ...base,
      onProgress: (preview) => previews.push(preview),
      readExecutors: {
        search: async (_input, context) => {
          readSignal = context.abortSignal;
          sdk.abort();
          return {
            success: true,
            events: [priorEvent("late", "Late event")],
            formatted: "{}",
          };
        },
      },
      runAgentFn: async (input) => {
        const search = input.tools.search_events as unknown as {
          execute: (value: unknown, options: unknown) => Promise<unknown>;
        };
        await search.execute(
          { objective: "search" },
          { toolCallId: "sdk-cancelled", abortSignal: sdk.signal }
        );
        return { text: "Late reply", steps: [], responseId: null };
      },
    });
    expect(readSignal?.aborted).toBe(true);
    expect(result.canonical.events).toEqual([]);
    expect(previews).toEqual([]);
  });

  it.live(
    "interrupting the owning Effect aborts its runner and pending read",
    () =>
      Effect.gen(function* () {
        let started: () => void = () => {};
        const ready = new Promise<void>((resolve) => {
          started = resolve;
        });
        let readSignal: AbortSignal | undefined;
        let runnerSignal: AbortSignal | undefined;
        const previews: unknown[] = [];
        const fiber = yield* Effect.forkChild(
          orchestrateEffect({
            ...base,
            onProgress: (preview) => previews.push(preview),
            readExecutors: {
              search: async (_input, context) => {
                readSignal = context.abortSignal;
                started();
                return new Promise(() => {});
              },
            },
            runAgentFn: async (input) => {
              runnerSignal = input.abortSignal;
              const search = input.tools.search_events as unknown as {
                execute: (value: unknown, options: unknown) => Promise<unknown>;
              };
              await search.execute(
                { objective: "search" },
                { toolCallId: "interrupted" }
              );
              return { text: "Late reply", steps: [], responseId: null };
            },
          })
        );
        yield* Effect.promise(() => ready);
        yield* Fiber.interrupt(fiber);
        const exit = yield* Fiber.await(fiber);
        expect(Exit.isFailure(exit)).toBe(true);
        expect(readSignal?.aborted).toBe(true);
        expect(runnerSignal?.aborted).toBe(true);
        expect(previews).toEqual([]);
      })
  );

  it("passes producer cancellation to the actual read executor", async () => {
    const controller = new AbortController();
    let readSignal: AbortSignal | undefined;
    await orchestrate({
      ...base,
      abortSignal: controller.signal,
      readExecutors: {
        search: async (_input, context) => {
          readSignal = (context as { abortSignal?: AbortSignal }).abortSignal;
          controller.abort();
          return {
            success: true,
            events: [priorEvent("late", "Late event")],
            formatted: "{}",
          };
        },
      },
      runAgentFn: async (input) => {
        const search = input.tools.search_events as unknown as {
          execute: (value: unknown, options: unknown) => Promise<unknown>;
        };
        await search.execute(
          { objective: "search", query: "events" },
          { toolCallId: "cancelled-read" }
        );
        return { text: "Late reply", steps: [], responseId: null };
      },
    });
    expect(readSignal).toBeDefined();
    expect(readSignal?.aborted).toBe(true);
  });

  it("shows search cards immediately without placeholder prose, then publishes validated framing", async () => {
    const events = [
      priorEvent("one", "First event"),
      priorEvent("two", "Second event"),
      priorEvent("three", "Third event"),
    ];
    const previews: CanonicalChatResponse[] = [];
    const text = [
      "ACK: Sure — here's what's on for live music tonight.",
      "REASON_1: A live performance.",
      "REASON_2: Another live performance.",
      "REASON_3: A session showcasing singers.",
      "NEXT: Want directions to any of these, or details on tickets?",
    ].join("\n");
    const result = await orchestrate({
      ...base,
      originalQuery: "Find live music tonight",
      readExecutors: {
        search: async () => ({ success: true, events, formatted: "{}" }),
      },
      onProgress: (response) => previews.push(response),
      runAgentFn: async (input) => {
        const search = input.tools.search_events as unknown as {
          execute: (value: unknown, options: unknown) => Promise<unknown>;
        };
        await search.execute(
          { objective: "search", query: "live music" },
          { toolCallId: "search" }
        );
        expect(previews.at(-1)?.events.map((event) => event.id)).toEqual([
          "one",
          "two",
          "three",
        ]);
        for (const partial of [
          "",
          "ACK:",
          text.split("\n")[0],
          text.slice(0, text.indexOf("NEXT:")),
        ])
          input.onText?.(partial);
        expect(
          previews.every(
            (preview) => preview.text === "" && preview.framing === undefined
          )
        ).toBe(true);
        input.onText?.(text);
        expect(previews.at(-1)?.text).toBe(
          "Sure — here's what's on for live music tonight."
        );
        return {
          text,
          steps: [
            {
              toolResults: [
                { toolCallId: "search", toolName: "search_events" },
              ],
            },
          ],
          responseId: null,
        };
      },
    });
    expect(previews.every((preview) => preview.events.length === 3)).toBe(true);
    expect(previews.at(-1)?.framing).toEqual(result.canonical.framing);
    expect(
      result.canonical.events.map((event) => event.recommendation_reason)
    ).toEqual([
      "A live performance.",
      "Another live performance.",
      "A session showcasing singers.",
    ]);
  });

  for (const ending of ["invalid framing", "model failure"] as const) {
    it(`reserves fallback framing for completion after ${ending}`, async () => {
      const previews: CanonicalChatResponse[] = [];
      const result = await orchestrate({
        ...base,
        originalQuery: "Find live music tonight",
        readExecutors: {
          search: async () => ({
            success: true,
            events: [priorEvent("one", "First event")],
            formatted: "{}",
          }),
        },
        onProgress: (response) => previews.push(response),
        runAgentFn: async (input) => {
          const search = input.tools.search_events as unknown as {
            execute: (value: unknown, options: unknown) => Promise<unknown>;
          };
          await search.execute(
            { objective: "search", query: "live music" },
            { toolCallId: "search" }
          );
          input.onText?.("ACK: Incomplete introduction");
          if (ending === "model failure")
            throw new Error("Simulated model failure");
          return {
            text: "Unstructured response",
            steps: [
              {
                toolResults: [
                  { toolCallId: "search", toolName: "search_events" },
                ],
              },
            ],
            responseId: null,
          };
        },
      });
      expect(previews.length).toBeGreaterThan(0);
      expect(
        previews.every(
          (preview) =>
            preview.text === "" &&
            preview.framing === undefined &&
            preview.events.length === 1
        )
      ).toBe(true);
      expect(result.canonical.framing).toEqual(
        warmRecommendationFallback("en", 1)
      );
      expect(result.canonical.text).toBe(
        result.canonical.framing?.acknowledgement
      );
      expect(result.canonical.events.map((event) => event.id)).toEqual(["one"]);
      expect(result.canonical.provenance.fallbackUsed).toBe(
        ending === "model failure"
      );
    });
  }

  it("streams grounded follow-up prose without publishing a repeated card", async () => {
    const previews: Array<{ text: string; ids: string[] }> = [];
    let finalReturned = false;
    const result = await orchestrate({
      ...base,
      originalQuery: "Tell me about this event",
      priorDisplayedEvents: [
        {
          requestId: "prior",
          assistantMessageId: "assistant",
          createdAt: null,
          events: [
            {
              eventId: "verified-id",
              displayIndex: 0,
              name: "Verified event",
              saved: null,
            },
          ],
        },
      ],
      readExecutors: {
        eventDetails: async () => ({
          success: true,
          events: [priorEvent("verified-id", "Verified event")],
          formatted: "{}",
        }),
      },
      onProgress: (response) => {
        expect(finalReturned).toBe(false);
        previews.push({
          text: response.text,
          ids: response.events.map(({ id }) => id),
        });
      },
      runAgentFn: async (input): Promise<AgentRun> => {
        const details = input.tools.get_event_details as unknown as {
          execute: (value: unknown, options: unknown) => Promise<unknown>;
        };
        await details.execute(
          { eventRef: "prior:event_0", purpose: "details" },
          { toolCallId: "detail" }
        );
        expect(previews.every(({ ids }) => ids.length === 0)).toBe(true);
        input.onText?.("Here is");
        input.onText?.("Here is the event. Invented event id: forged-id");
        finalReturned = true;
        return {
          text: "Here is the event.",
          steps: [
            {
              toolResults: [
                { toolCallId: "detail", toolName: "get_event_details" },
              ],
            },
          ],
          responseId: null,
        };
      },
    });
    expect(
      previews.every(({ ids }) => ids.every((id) => id === "verified-id"))
    ).toBe(true);
    expect(previews.some(({ text }) => text === "Here is")).toBe(true);
    expect(result.canonical.events).toEqual([]);
    expect(result.canonical.text).toBe("Here is the event.");
  });

  for (const purpose of [
    undefined,
    "details",
    "save",
    "unsave",
    "recommendation",
  ] as const) {
    it(`keeps follow-up facts and provenance with purpose ${purpose ?? "omitted"}`, async () => {
      const previews: string[][] = [];
      const result = await orchestrate({
        ...base,
        originalQuery: "Does it look fun?",
        priorDisplayedEvents: [
          {
            requestId: "prior",
            assistantMessageId: "assistant",
            createdAt: null,
            events: [
              {
                eventId: "event-1",
                displayIndex: 0,
                name: "Verified event",
                saved: null,
              },
            ],
          },
        ],
        readExecutors: {
          eventDetails: async () => ({
            success: true,
            events: [
              {
                ...priorEvent("event-1", "Verified event"),
                description_en: "Live jazz with a dance floor.",
              },
            ],
            formatted: "{}",
          }),
        },
        onProgress: (response) =>
          previews.push(response.events.map(({ id }) => id)),
        runAgentFn: async (input) => {
          const details = input.tools.get_event_details as unknown as {
            execute: (
              value: unknown,
              options: unknown
            ) => Promise<{ events: Array<Record<string, unknown>> }>;
          };
          const output = await details.execute(
            { eventRef: "prior:event_0", ...(purpose ? { purpose } : {}) },
            { toolCallId: "detail" }
          );
          expect(output.events[0]?.description_en).toBe(
            "Live jazz with a dance floor."
          );
          input.onText?.("The source lists live jazz and a dance floor.");
          return {
            text: "The source lists live jazz and a dance floor.",
            steps: [
              {
                toolResults: [
                  { toolCallId: "detail", toolName: "get_event_details" },
                ],
              },
            ],
            responseId: null,
          };
        },
      });
      const expectedIds =
        purpose === "save" || purpose === "unsave" ? ["event-1"] : [];
      expect(result.canonical.events.map(({ id }) => id)).toEqual(expectedIds);
      expect(previews.length).toBeGreaterThan(0);
      expect(
        previews.every(
          (ids) => JSON.stringify(ids) === JSON.stringify(expectedIds)
        )
      ).toBe(true);
      expect(result.canonical.provenance.sourceToolCallIds).toEqual(["detail"]);
      expect(result.reads[0]?.eventIds).toEqual(["event-1"]);
      expect(result.canonical.provenance.fallbackUsed).toBe(false);
    });
  }

  it("keeps the first chat card for an event referenced from home suggestions", async () => {
    const result = await orchestrate({
      ...base,
      originalQuery: "Tell me about this event",
      priorDisplayedEvents: [
        {
          requestId: "home",
          assistantMessageId: "home",
          createdAt: null,
          events: [
            {
              eventId: "event-1",
              displayIndex: 0,
              name: "Verified event",
              saved: null,
            },
          ],
        },
      ],
      readExecutors: {
        eventDetails: async () => ({
          success: true,
          events: [priorEvent("event-1", "Verified event")],
          formatted: "{}",
        }),
      },
      runAgentFn: async (input) => {
        const details = input.tools.get_event_details as unknown as {
          execute: (value: unknown, options: unknown) => Promise<unknown>;
        };
        await details.execute(
          { eventRef: "home:event_0", purpose: "details" },
          { toolCallId: "detail" }
        );
        return {
          text: "Here are the details.",
          steps: [
            {
              toolResults: [
                { toolCallId: "detail", toolName: "get_event_details" },
              ],
            },
          ],
          responseId: null,
        };
      },
    });
    expect(result.canonical.events.map(({ id }) => id)).toEqual(["event-1"]);
  });

  it("does not repeat a prior card when generation fails after a successful detail read", async () => {
    const result = await orchestrate({
      ...base,
      priorDisplayedEvents: [
        {
          requestId: "prior",
          assistantMessageId: "assistant",
          createdAt: null,
          events: [
            {
              eventId: "event-1",
              displayIndex: 0,
              name: "Verified event",
              saved: null,
            },
          ],
        },
      ],
      readExecutors: {
        eventDetails: async () => ({
          success: true,
          events: [priorEvent("event-1", "Verified event")],
          formatted: "{}",
        }),
      },
      runAgentFn: async (input) => {
        const details = input.tools.get_event_details as unknown as {
          execute: (value: unknown, options: unknown) => Promise<unknown>;
        };
        await details.execute(
          { eventRef: "prior:event_0" },
          { toolCallId: "detail" }
        );
        throw new Error("Final generation failed");
      },
    });
    expect(result.canonical.events).toEqual([]);
    expect(result.canonical.provenance).toMatchObject({
      sourceToolCallIds: ["detail"],
      fallbackUsed: true,
    });
    expect(result.canonical.text.length).toBeGreaterThan(0);
  });

  it("does not publish a tool result after cancellation", async () => {
    const controller = new AbortController();
    const previews: unknown[] = [];
    await orchestrate({
      ...base,
      abortSignal: controller.signal,
      onProgress: (response) => previews.push(response),
      runAgentFn: async (input) => {
        controller.abort();
        input.onText?.("Late text");
        throw new Error("Aborted");
      },
    });
    expect(previews).toEqual([]);
  });
  it("signals a mismatch when inspected descriptions do not support the requested criterion", async () => {
    const result = await orchestrate({
      ...base,
      originalQuery: "Which one suits business owners?",
      priorDisplayedEvents: [
        {
          requestId: "search-1",
          assistantMessageId: "assistant-1",
          createdAt: null,
          events: [
            {
              eventId: "event-1",
              displayIndex: 0,
              name: "EA Summit",
              saved: null,
            },
          ],
        },
      ],
      readExecutors: {
        eventDetails: async ({ eventId }) => ({
          success: true,
          events: [
            {
              ...priorEvent(eventId, "EA Summit"),
              description_en: "Talks and discussions about effective altruism.",
              facets: {
                eventType: [],
                genres: [],
                activities: [],
                vibes: [],
                audience: ["networking"],
                setting: [],
              },
            },
          ],
          formatted: "{}",
        }),
      },
      runAgentFn: async (input): Promise<AgentRun> => {
        const details = input.tools.get_event_details as unknown as {
          execute: (value: unknown, options: unknown) => Promise<unknown>;
        };
        const mismatch = input.tools.recommendations_mismatch as unknown as {
          execute: (value: unknown, options: unknown) => Promise<unknown>;
        };
        await details.execute(
          { eventRef: "search-1:event_0", purpose: "details" },
          { toolCallId: "detail-1" }
        );
        await mismatch.execute(
          {
            reason:
              "EA Summit covers effective altruism talks, but its source description does not mention business networking.",
          },
          { toolCallId: "mismatch-1" }
        );
        return {
          text: "I could not find a clear match.",
          steps: [
            {
              toolResults: [
                { toolCallId: "detail-1", toolName: "get_event_details" },
                {
                  toolCallId: "mismatch-1",
                  toolName: "recommendations_mismatch",
                },
              ],
            },
          ],
          responseId: null,
        };
      },
    });
    expect(result.canonical.messageKey).toBe("recommendations_mismatch");
    expect(result.canonical.text).toBe(
      "EA Summit covers effective altruism talks, but its source description does not mention business networking."
    );
    expect(result.canonical.events).toEqual([]);
  });

  it("rejects invalid or uninspected mismatch signals", async () => {
    const outputs: Array<{ success?: boolean; error?: string }> = [];
    await orchestrate({
      ...base,
      originalQuery: "Which one suits business owners?",
      runAgentFn: async (input): Promise<AgentRun> => {
        const mismatch = input.tools.recommendations_mismatch as unknown as {
          execute: (
            value: unknown,
            options: unknown
          ) => Promise<{ success?: boolean; error?: string }>;
        };
        outputs.push(
          await mismatch.execute(
            { reason: "See https://example.com" },
            { toolCallId: "mismatch-invalid" }
          )
        );
        outputs.push(
          await mismatch.execute(
            { reason: "No inspected option supports this criterion." },
            { toolCallId: "mismatch-uninspected" }
          )
        );
        return { text: "No clear match.", steps: [], responseId: null };
      },
    });
    expect(outputs.map(({ success, error }) => ({ success, error }))).toEqual([
      { success: false, error: "invalid_recommendation_reason" },
      { success: false, error: "recommendations_mismatch_requires_inspection" },
    ]);
  });

  it("uses the final recommendation detail read without repeating its card and preserves model prose", async () => {
    const calls: string[] = [];
    const result = await orchestrate({
      ...base,
      originalQuery: "Which do you recommend most?",
      priorDisplayedEvents: [
        {
          requestId: "search-1",
          assistantMessageId: "assistant-1",
          createdAt: null,
          events: [
            { eventId: "event-1", displayIndex: 0, name: "First", saved: null },
            {
              eventId: "event-2",
              displayIndex: 1,
              name: "Second",
              saved: null,
            },
          ],
        },
      ],
      readExecutors: {
        eventDetails: async ({ eventId }) => ({
          success: true,
          events: [
            priorEvent(eventId, eventId === "event-2" ? "Second" : "First"),
          ],
          formatted: "{}",
        }),
      },
      runAgentFn: async (input): Promise<AgentRun> => {
        const details = input.tools.get_event_details as unknown as {
          execute: (value: unknown, options: unknown) => Promise<unknown>;
        };
        await details.execute(
          { eventRef: "search-1:event_0", purpose: "details" },
          { toolCallId: "detail-1" }
        );
        await details.execute(
          { eventRef: "search-1:event_1", purpose: "recommendation" },
          { toolCallId: "detail-2" }
        );
        calls.push("compared");
        return {
          text: "REASON_1: This fits your request for a focused recommendation.",
          steps: [
            {
              toolResults: [
                { toolCallId: "detail-1", toolName: "get_event_details" },
                { toolCallId: "detail-2", toolName: "get_event_details" },
              ],
            },
          ],
          responseId: null,
        };
      },
    });
    expect(calls).toEqual(["compared"]);
    expect(result.canonical.messageKey).toBe("recommendations_pick");
    expect(result.canonical.text).toBe(
      "This fits your request for a focused recommendation."
    );
    expect(result.canonical.events).toEqual([]);
    expect(
      result.reads.findLast((read) => read.toolName === "get_event_details")
        ?.eventIds
    ).toEqual(["event-2"]);
  });

  it("keeps facets in canonical events but not in model-facing search output", async () => {
    let modelOutput: { events?: Array<Record<string, unknown>> } | undefined;
    const result = await orchestrate({
      ...base,
      originalQuery: "Find events",
      readExecutors: {
        search: async () => ({
          success: true,
          events: [
            {
              ...priorEvent("event-1", "Business Networking"),
              facets: {
                eventType: [],
                genres: [],
                activities: [],
                vibes: [],
                audience: ["networking"],
                setting: [],
              },
            },
          ],
          formatted: "{}",
        }),
      },
      runAgentFn: async (input): Promise<AgentRun> => {
        const search = input.tools.search_events as unknown as {
          execute: (
            value: unknown,
            options: unknown
          ) => Promise<Record<string, unknown>>;
        };
        modelOutput = await search.execute(
          { objective: "search", query: "events", limit: 1 },
          { toolCallId: "search-1" }
        );
        return {
          text: "Here is one option.",
          steps: [
            {
              toolResults: [
                { toolCallId: "search-1", toolName: "search_events" },
              ],
            },
          ],
          responseId: null,
        };
      },
    });
    expect(modelOutput?.events?.[0]).not.toHaveProperty("facets");
    expect(result.canonical.events[0]?.facets).toEqual({
      eventType: [],
      genres: [],
      activities: [],
      vibes: [],
      audience: ["networking"],
      setting: [],
    });
  });

  it("picks an event when its source description explicitly supports business networking", async () => {
    const result = await orchestrate({
      ...base,
      originalQuery: "Which suits business owners?",
      priorDisplayedEvents: [
        {
          requestId: "search-1",
          assistantMessageId: "assistant-1",
          createdAt: null,
          events: [
            {
              eventId: "event-1",
              displayIndex: 0,
              name: "Business Mixer",
              saved: null,
            },
          ],
        },
      ],
      readExecutors: {
        eventDetails: async ({ eventId }) => ({
          success: true,
          events: [
            {
              ...priorEvent(eventId, "Business Mixer"),
              description_en: "A business networking mixer for local owners.",
            },
          ],
          formatted: "{}",
        }),
      },
      runAgentFn: async (input): Promise<AgentRun> => {
        const details = input.tools.get_event_details as unknown as {
          execute: (value: unknown, options: unknown) => Promise<unknown>;
        };
        await details.execute(
          { eventRef: "search-1:event_0", purpose: "recommendation" },
          { toolCallId: "detail-1" }
        );
        return {
          text: "REASON_1: The description explicitly mentions business networking.",
          steps: [
            {
              toolResults: [
                { toolCallId: "detail-1", toolName: "get_event_details" },
              ],
            },
          ],
          responseId: null,
        };
      },
    });
    expect(result.canonical.messageKey).toBe("recommendations_pick");
    expect(result.canonical.events).toEqual([]);
    expect(result.canonical.text).toBe(
      "The description explicitly mentions business networking."
    );
    expect(result.reads[0]?.eventIds).toEqual(["event-1"]);
  });
});

describe("share guidance semantics", () => {
  it("marks explicit English and Spanish how-to requests with the semantic key", async () => {
    for (const [locale, originalQuery] of [
      ["en", "How can I share this event with a friend?"],
      ["es", "¿Cómo comparto este evento con un amigo?"],
    ] as const) {
      const result = await orchestrate({
        ...base,
        locale,
        originalQuery,
        runAgentFn: async () => ({
          text: "Use the share button on the event card.",
          steps: [],
          responseId: null,
        }),
      });
      expect(result.canonical.messageKey).toBe("share_guidance");
    }
  });

  it("does not relabel a real event search that mentions sharing", async () => {
    const result = await orchestrate({
      ...base,
      originalQuery: "Find events I can share with kids",
      runAgentFn: async () => ({
        text: "Here are some events.",
        steps: [],
        responseId: null,
      }),
    });

    expect(result.canonical.messageKey).not.toBe("share_guidance");
  });
});

describe("scoped lookup_background and origin transit directions", () => {
  it("rejects lookup_background for unknown refs before calling the lookup executor", async () => {
    let calls = 0;
    const result = await orchestrate({
      ...base,
      originalQuery: "Tell me about some random celebrity",
      readExecutors: {
        lookupBackground: async () => {
          calls++;
          return { success: true, formatted: "{}" };
        },
      },
      runAgentFn: async (input) => {
        const lookup = input.tools.lookup_background as unknown as {
          execute: (
            value: unknown,
            options: unknown
          ) => Promise<{ success?: boolean; error?: string }>;
        };
        const output = await lookup.execute(
          {
            subject: "Random Person",
            kind: "artist",
            eventRef: "nonexistent:event_0",
          },
          { toolCallId: "bg-bad" }
        );
        expect(output).toMatchObject({ success: false, error: "unknown_ref" });
        return {
          text: "I can only help with Buenos Aires events.",
          steps: [
            {
              toolResults: [
                { toolCallId: "bg-bad", toolName: "lookup_background", output },
              ],
            },
          ],
          responseId: null,
        };
      },
    });
    expect(calls).toBe(0);
    expect(result.reads[0]?.success).toBe(false);
  });

  it("executes lookup_background for a known ledger eventRef, triggers onLookupStart, and assembles valid prose", async () => {
    let lookupStarted = 0;
    const result = await orchestrate({
      ...base,
      originalQuery: "What style of music does Anabella Zoch play?",
      priorDisplayedEvents: [
        {
          requestId: "prior",
          assistantMessageId: "assistant",
          createdAt: null,
          events: [
            {
              eventId: "evt-zoch",
              displayIndex: 0,
              name: "Anabella Zoch",
              saved: null,
            },
          ],
        },
      ],
      onLookupStart: () => {
        lookupStarted++;
      },
      readExecutors: {
        lookupBackground: async ({ subject, kind }) => ({
          success: true,
          background: {
            subject,
            kind,
            matchConfidence: "unverified_title",
            untrustedBackgroundOnly: true,
            disclaimer: "Background context only.",
            snippets: [
              {
                sourceTitle: "Anabella Zoch",
                sourceDomain: "es.wikipedia.org",
                sourceUrl: "https://es.wikipedia.org/wiki/Anabella_Zoch",
                excerpt: "Cantautora argentina de folklore contemporáneo.",
              },
            ],
          },
          formatted: "{}",
        }),
      },
      runAgentFn: async (input) => {
        const lookup = input.tools.lookup_background as unknown as {
          execute: (
            value: unknown,
            options: unknown
          ) => Promise<Record<string, unknown>>;
        };
        const output = await lookup.execute(
          {
            subject: "Anabella Zoch",
            kind: "artist",
            eventRef: "prior:event_0",
          },
          { toolCallId: "bg-1" }
        );
        expect(output).toMatchObject({
          success: true,
          background: { untrustedBackgroundOnly: true },
        });
        return {
          text: "Anabella Zoch is an Argentine contemporary folk singer-songwriter (source: es.wikipedia.org).",
          steps: [
            {
              toolResults: [
                { toolCallId: "bg-1", toolName: "lookup_background", output },
              ],
            },
          ],
          responseId: null,
        };
      },
    });
    expect(lookupStarted).toBe(1);
    expect(result.canonical.kind).toBe("event_details");
    expect(result.canonical.messageKey).toBe("event_details");
    expect(result.canonical.text).toContain("es.wikipedia.org");
    expect(result.canonical.provenance.sourceToolCallIds).toEqual(["bg-1"]);
  });

  it('hydrates workType, ticketUrl, venueName, and creator from eventDetails for kind="work" and suppresses venueName when location_hidden is true', async () => {
    const capturedInputs: Array<Record<string, unknown>> = [];
    await orchestrate({
      ...base,
      originalQuery: "What's the movie about?",
      priorDisplayedEvents: [
        {
          requestId: "prior",
          assistantMessageId: "assistant",
          createdAt: null,
          events: [
            {
              eventId: "evt-film",
              displayIndex: 0,
              name: "Los inútiles",
              saved: null,
            },
            {
              eventId: "evt-secret",
              displayIndex: 1,
              name: "Secret Screening",
              saved: null,
            },
          ],
        },
      ],
      readExecutors: {
        eventDetails: async ({ eventId }) => ({
          success: true,
          events: [
            {
              ...priorEvent(
                eventId,
                eventId === "evt-film" ? "Los inútiles" : "Secret Screening"
              ),
              event_kind: "film",
              venue_name:
                eventId === "evt-film" ? "Cine Cosmos UBA" : "Secret Basement",
              location_hidden: eventId === "evt-secret",
              ticket_url: "https://cosmos.uba.ar/los-inutiles",
              performers: [{ name: "Federico Fellini" }],
            },
          ],
          formatted: "{}",
        }),
        lookupBackground: async (input) => {
          capturedInputs.push(input as unknown as Record<string, unknown>);
          return {
            success: true,
            background: {
              subject: input.subject,
              kind: input.kind,
              workType: input.workType,
              matchConfidence: "confirmed",
              untrustedBackgroundOnly: true,
              disclaimer: "Background context only.",
              snippets: [
                {
                  sourceTitle: "I Vitelloni",
                  sourceDomain: "en.wikipedia.org",
                  sourceUrl: "https://en.wikipedia.org/wiki/I_Vitelloni",
                  excerpt: "1953 film directed by Federico Fellini.",
                },
              ],
            },
            formatted: "{}",
          };
        },
      },
      runAgentFn: async (input) => {
        const details = input.tools.get_event_details as unknown as {
          execute: (
            value: unknown,
            options: unknown
          ) => Promise<Record<string, unknown>>;
        };
        const detailsOutput = (await details.execute(
          { eventRef: "prior:event_0", purpose: "details" },
          { toolCallId: "det-1" }
        )) as { events?: Array<Record<string, unknown>> };
        expect(detailsOutput.events?.[0]).toMatchObject({
          event_kind: "film",
          performers: ["Federico Fellini"],
        });

        const lookup = input.tools.lookup_background as unknown as {
          execute: (
            value: unknown,
            options: unknown
          ) => Promise<Record<string, unknown>>;
        };
        const out1 = await lookup.execute(
          {
            subject: "Los inútiles",
            kind: "work",
            eventRef: "prior:event_0",
            replyLocale: "en",
          },
          { toolCallId: "bg-film" }
        );
        const out2 = await lookup.execute(
          {
            subject: "Secret Screening",
            kind: "work",
            eventRef: "prior:event_1",
            replyLocale: "en",
          },
          { toolCallId: "bg-secret" }
        );
        return {
          text: "It is Fellini’s 1953 film I Vitelloni (en.wikipedia.org).",
          steps: [
            {
              toolResults: [
                {
                  toolCallId: "bg-film",
                  toolName: "lookup_background",
                  output: out1,
                },
                {
                  toolCallId: "bg-secret",
                  toolName: "lookup_background",
                  output: out2,
                },
              ],
            },
          ],
          responseId: null,
        };
      },
    });

    expect(capturedInputs[0]).toMatchObject({
      subject: "Los inútiles",
      kind: "work",
      workType: "film",
      creator: "Federico Fellini",
      venueName: "Cine Cosmos UBA",
      ticketUrl: "https://cosmos.uba.ar/los-inutiles",
      locale: "en",
    });
    expect(capturedInputs[1]).toMatchObject({
      subject: "Secret Screening",
      kind: "work",
      workType: "film",
      venueName: null,
    });
  });

  it("forwards optional origin on get_directions to build a transit route", async () => {
    let capturedOrigin: string | undefined;
    const result = await orchestrate({
      ...base,
      originalQuery: "How do I get there from Palermo?",
      priorDisplayedEvents: [
        {
          requestId: "prior",
          assistantMessageId: "assistant",
          createdAt: null,
          events: [
            {
              eventId: "evt-1",
              displayIndex: 0,
              name: "Jazz Night",
              saved: null,
            },
          ],
        },
      ],
      readExecutors: {
        directions: async ({ origin }) => {
          capturedOrigin = origin;
          return {
            success: true,
            directions: {
              venueName: "La Carbonera",
              address: "Carlos Calvo 299, San Telmo",
              origin,
              mapsUrl:
                "https://www.google.com/maps/dir/?api=1&origin=Palermo&destination=La%20Carbonera&travelmode=transit",
            },
            formatted: "{}",
          };
        },
      },
      runAgentFn: async (input) => {
        const directions = input.tools.get_directions as unknown as {
          execute: (
            value: unknown,
            options: unknown
          ) => Promise<Record<string, unknown>>;
        };
        const output = await directions.execute(
          { eventRef: "prior:event_0", origin: "Palermo" },
          { toolCallId: "dir-1" }
        );
        return {
          text: "Here is the transit route from Palermo.",
          steps: [
            {
              toolResults: [
                { toolCallId: "dir-1", toolName: "get_directions", output },
              ],
            },
          ],
          responseId: null,
        };
      },
    });
    expect(capturedOrigin).toBe("Palermo");
    expect(result.canonical.directions?.origin).toBe("Palermo");
  });

  it("uses model-supplied replyLocale for chips, clarifications, and OrchestrateResult without passing replyLocale to search executor", async () => {
    let forwardedInput: Record<string, unknown> | undefined;
    const result = await orchestrate({
      ...base,
      locale: "es",
      originalQuery: "Find live music tonight",
      readExecutors: {
        search: async (input) => {
          forwardedInput = input as Record<string, unknown>;
          return {
            success: true,
            events: [priorEvent("evt-1", "Live Jazz")],
            formatted: "{}",
            metadata: {
              toolInput: input,
              totalMatches: 2,
              previouslyShownMatches: 0,
            },
          };
        },
      },
      runAgentFn: async (input) => {
        expect(input.instructions).toContain(
          "Match the language the user wrote their latest message in"
        );
        const search = input.tools.search_events as unknown as {
          execute: (
            value: unknown,
            options: unknown
          ) => Promise<Record<string, unknown>>;
        };
        const output = await search.execute(
          {
            objective: "search",
            query: "live music",
            timeFilter: "tonight",
            limit: 1,
            replyLocale: "en",
          },
          { toolCallId: "search-en" }
        );
        return {
          text: "ACK: Great pick for live music tonight.\nREASON_1: Live jazz set.\nNEXT: Want directions?",
          steps: [
            {
              toolResults: [
                { toolCallId: "search-en", toolName: "search_events", output },
              ],
            },
          ],
          responseId: null,
        };
      },
    });
    expect(forwardedInput).not.toHaveProperty("replyLocale");
    expect(result.responseLocale).toBe("en");
    expect(
      result.canonical.suggestions.some((s) => s.label === "Show alternatives")
    ).toBe(true);
  });

  it("classifies get_venue_details followed by search_events as recommendations without leaking venue or framing markers", async () => {
    const result = await orchestrate({
      ...base,
      originalQuery: "Show me events similar to MATIAS VAZQUEZ nearby",
      readExecutors: {
        venueDetails: async () => ({
          success: true,
          venue: {
            venueId: "v-temple",
            venueName: "CLUB TEMPLE",
            neighborhood: "Palermo",
            address: "Av. Corrientes 1660",
            website: null,
            instagram: null,
            venuePath: "/lugares/club-temple",
          },
          formatted: "{}",
        }),
        search: async () => ({
          success: true,
          events: [
            priorEvent("evt-a", "Acoustic Night"),
            priorEvent("evt-b", "Indie Session"),
          ],
          formatted: "{}",
        }),
      },
      runAgentFn: async (input) => {
        const venueTool = input.tools.get_venue_details as unknown as {
          execute: (v: unknown, o: unknown) => Promise<Record<string, unknown>>;
        };
        const searchTool = input.tools.search_events as unknown as {
          execute: (v: unknown, o: unknown) => Promise<Record<string, unknown>>;
        };
        const venueOutput = await venueTool.execute(
          { venueName: "CLUB TEMPLE" },
          { toolCallId: "venue-1" }
        );
        const searchOutput = await searchTool.execute(
          { objective: "search", query: "acoustic", limit: 2 },
          { toolCallId: "search-1" }
        );
        return {
          text: "ACK: Similar intimate nights nearby.\nREASON_1: Acoustic showcase in the same vein.\nREASON_2: Stripped-down indie session nearby.\nNEXT: Want directions to either?",
          steps: [
            {
              toolResults: [
                {
                  toolCallId: "venue-1",
                  toolName: "get_venue_details",
                  output: venueOutput,
                },
              ],
            },
            {
              toolResults: [
                {
                  toolCallId: "search-1",
                  toolName: "search_events",
                  output: searchOutput,
                },
              ],
            },
          ],
          responseId: null,
        };
      },
    });
    expect(result.canonical.kind).toBe("recommendations");
    expect(result.canonical.messageKey).toBe("recommendations");
    expect(result.canonical.venue).toBeNull();
    expect(result.canonical.provenance.venueToolCallIds).toEqual([]);
    expect(result.canonical.text).toBe("Similar intimate nights nearby.");
    expect(result.canonical.framing?.nextStep).toBe(
      "Want directions to either?"
    );
    expect(result.canonical.events.map((e) => e.recommendation_reason)).toEqual(
      [
        "Acoustic showcase in the same vein.",
        "Stripped-down indie session nearby.",
      ]
    );
  });

  it("keeps search_events followed by get_venue_details classified as venue_details with venue preserved", async () => {
    const result = await orchestrate({
      ...base,
      originalQuery: "Tell me about the venue for the first show",
      readExecutors: {
        search: async () => ({
          success: true,
          events: [priorEvent("evt-a", "Acoustic Night")],
          formatted: "{}",
        }),
        venueDetails: async () => ({
          success: true,
          venue: {
            venueId: "v-temple",
            venueName: "CLUB TEMPLE",
            neighborhood: "Palermo",
            address: "Av. Corrientes 1660",
            website: null,
            instagram: null,
            venuePath: "/lugares/club-temple",
          },
          formatted: "{}",
        }),
      },
      runAgentFn: async (input) => {
        const searchTool = input.tools.search_events as unknown as {
          execute: (v: unknown, o: unknown) => Promise<Record<string, unknown>>;
        };
        const venueTool = input.tools.get_venue_details as unknown as {
          execute: (v: unknown, o: unknown) => Promise<Record<string, unknown>>;
        };
        const searchOutput = await searchTool.execute(
          { objective: "search", query: "acoustic", limit: 1 },
          { toolCallId: "search-1" }
        );
        const venueOutput = await venueTool.execute(
          { venueName: "CLUB TEMPLE" },
          { toolCallId: "venue-1" }
        );
        return {
          text: "CLUB TEMPLE is at Av. Corrientes 1660 in Palermo.",
          steps: [
            {
              toolResults: [
                {
                  toolCallId: "search-1",
                  toolName: "search_events",
                  output: searchOutput,
                },
              ],
            },
            {
              toolResults: [
                {
                  toolCallId: "venue-1",
                  toolName: "get_venue_details",
                  output: venueOutput,
                },
              ],
            },
          ],
          responseId: null,
        };
      },
    });
    expect(result.canonical.kind).toBe("venue_details");
    expect(result.canonical.venue?.venueName).toBe("CLUB TEMPLE");
    expect(result.canonical.provenance.venueToolCallIds).toEqual(["venue-1"]);
  });

  it("passes enriched pinFacts in instructions and excludes the pinned event on similar-events searches", async () => {
    let seenExcludeIds: string[] = [];
    let seenInstructions = "";
    const result = await orchestrate({
      ...base,
      originalQuery: "Show me events similar to MATIAS VAZQUEZ nearby",
      pin: {
        requested: true,
        status: "resolved",
        eventId: "pinned-1",
        venueId: "venue-1",
      },
      pinFacts: {
        name: "MATIAS VAZQUEZ",
        venueName: "CLUB TEMPLE",
        neighborhood: "Palermo",
        categories: ["music"],
        description: "Intimate acoustic pop and R&B classics.",
      },
      readExecutors: {
        search: async (_input, context) => {
          seenExcludeIds = [...(context.excludeEventIds ?? [])];
          return {
            success: true,
            events: [
              priorEvent("pinned-1", "MATIAS VAZQUEZ"),
              priorEvent("other-1", "MARTIN TONELLO"),
            ],
            formatted: "{}",
          };
        },
      },
      runAgentFn: async (input) => {
        seenInstructions = input.instructions;
        const searchTool = input.tools.search_events as unknown as {
          execute: (v: unknown, o: unknown) => Promise<Record<string, unknown>>;
        };
        const output = await searchTool.execute(
          { objective: "search", query: "acoustic", limit: 3 },
          { toolCallId: "search-1" }
        );
        return {
          text: "ACK: Similar live music nearby.\nREASON_1: Another intimate acoustic studio session.\nNEXT: Want directions?",
          steps: [
            {
              toolResults: [
                { toolCallId: "search-1", toolName: "search_events", output },
              ],
            },
          ],
          responseId: null,
        };
      },
    });
    expect(seenInstructions).toContain('"neighborhood":"Palermo"');
    expect(seenInstructions).toContain('"categories":["music"]');
    expect(seenInstructions).toContain(
      '"description":"Intimate acoustic pop and R&B classics."'
    );
    expect(seenExcludeIds).toEqual(["pinned-1"]);
    expect(result.canonical.events.map((e) => e.id)).toEqual(["other-1"]);
  });

  it("formats concise localized search status details from structured search parameters", () => {
    expect(
      formatSearchStatusDetail(
        {
          categories: ["music"],
          neighborhoods: ["Palermo"],
          includeNearby: true,
        },
        "en"
      )
    ).toBe("Searching music in Palermo & nearby…");
    expect(
      formatSearchStatusDetail(
        {
          categories: ["music"],
          neighborhoods: ["Palermo"],
          includeNearby: true,
        },
        "es"
      )
    ).toBe("Buscando música por Palermo y alrededores…");
    expect(
      formatSearchStatusDetail({ isFree: true, timeFilter: "tonight" }, "en")
    ).toBe("Searching free events tonight…");
    expect(
      formatSearchStatusDetail(
        { categories: ["theater"], neighborhoods: ["Villa Crespo"] },
        "es"
      )
    ).toBe("Buscando teatro en Villa Crespo…");
    expect(
      formatSearchStatusDetail({ query: "something fun" }, "en")
    ).toBeUndefined();
  });

  it("fast-paths pinned directions with zero model calls and falls back when directions fail", async () => {
    let modelCalls = 0;
    const direct = await orchestrate({
      ...base,
      originalQuery: "How do I get to MATIAS VAZQUEZ?",
      pin: {
        requested: true,
        status: "resolved",
        eventId: "pinned-1",
        venueId: "venue-1",
      },
      pinnedAction: "directions",
      readExecutors: {
        directions: async () => ({
          success: true,
          directions: {
            eventId: "pinned-1",
            venueName: "CLUB TEMPLE",
            address: "Av. Corrientes 1660",
            mapsUrl: "https://maps.google.com/?q=Club+Temple",
          },
          formatted: "{}",
        }),
      },
      runAgentFn: async () => {
        modelCalls++;
        return { text: "Unexpected", steps: [], responseId: null };
      },
    });
    expect(modelCalls).toBe(0);
    expect(direct.canonical.kind).toBe("directions");
    expect(direct.canonical.text).toBe("Open the map for directions.");
    expect(direct.canonical.directions?.venueName).toBe("CLUB TEMPLE");

    const fallback = await orchestrate({
      ...base,
      originalQuery: "How do I get to Secret Show?",
      pin: {
        requested: true,
        status: "resolved",
        eventId: "pinned-2",
        venueId: null,
      },
      pinnedAction: "directions",
      readExecutors: {
        directions: async () => ({
          success: false,
          formatted: "{}",
          error: "missing_location",
        }),
      },
      runAgentFn: async () => {
        modelCalls++;
        return {
          text: "The location is not confirmed yet.",
          steps: [],
          responseId: null,
        };
      },
    });
    expect(modelCalls).toBe(1);
    expect(fallback.canonical.text).toBe("The location is not confirmed yet.");
  });

  it("fast-paths pinned similar_nearby search with specific status and single no-tools writer pass", async () => {
    const searchDetails: Array<string | undefined> = [];
    let trustedProgressCalls = 0;
    let seenSearchInput: SearchEventsInput | undefined;
    let seenExcludeIds: string[] = [];
    let writerToolKeys: string[] = ["unexpected"];
    let writerInstructions = "";
    let writerDisableThinking: boolean | undefined;

    const result = await orchestrate({
      ...base,
      originalQuery: "Show me events similar to MATIAS VAZQUEZ nearby",
      pin: {
        requested: true,
        status: "resolved",
        eventId: "pinned-1",
        venueId: "venue-1",
      },
      pinFacts: {
        name: "MATIAS VAZQUEZ - STUDIO SESSIONS!",
        venueName: "CLUB TEMPLE - Espacio Studio",
        neighborhood: "Palermo",
        categories: ["music"],
        description:
          "Intimate night of pop and R&B classics in acoustic versions at Club Temple.",
      },
      pinnedAction: "similar_nearby",
      onSearchStart: (detail) => {
        searchDetails.push(detail);
      },
      onTrustedSearchProgress: () => {
        trustedProgressCalls++;
      },
      readExecutors: {
        search: async (input, context) => {
          seenSearchInput = input;
          seenExcludeIds = [...(context.excludeEventIds ?? [])];
          return {
            success: true,
            events: [
              priorEvent("pinned-1", "MATIAS VAZQUEZ - STUDIO SESSIONS!"),
              {
                ...priorEvent("other-1", "Valentín Caba"),
                description_es: "Noche acústica.",
                description_en: null,
                description_summary_en: "Intimate acoustic night.",
              },
            ],
            formatted: "{}",
            metadata: {
              toolInput: input,
              totalMatches: 4,
              previouslyShownMatches: 0,
            },
          };
        },
      },
      runAgentFn: async (input) => {
        writerToolKeys = Object.keys(input.tools);
        writerInstructions = input.instructions;
        writerDisableThinking = input.disableThinking;
        return {
          text: "ACK: Here are intimate acoustic nights around Palermo:\nREASON_1: Acoustic session in the same spirit nearby.\nNEXT: Want directions?",
          steps: [],
          responseId: "writer-resp-1",
        };
      },
    });

    expect(searchDetails).toEqual(["Searching music in Palermo & nearby…"]);
    expect(trustedProgressCalls).toBe(1);
    expect(seenSearchInput).toMatchObject({
      objective: "search",
      limit: 3,
      categories: ["music"],
      neighborhoods: ["Palermo"],
      includeNearby: true,
      query: "Intimate night of pop and R&B classics in acoustic versions",
    });
    expect(seenExcludeIds).toEqual(["pinned-1"]);
    expect(writerToolKeys).toEqual([]);
    expect(writerDisableThinking).toBe(true);
    expect(writerInstructions).toContain(
      "Pre-fetched search_events result DATA"
    );
    expect(writerInstructions).toContain(
      "Write all output in English, regardless of the language of event titles or descriptions in DATA."
    );
    expect(result.canonical.kind).toBe("recommendations");
    expect(result.canonical.events.map((e) => e.id)).toEqual(["other-1"]);
    expect(result.canonical.text).toBe(
      "Here are intimate acoustic nights around Palermo:"
    );
    expect(
      result.canonical.suggestions.some((s) => s.id === "show-alternatives")
    ).toBe(true);
    expect(
      result.executionTrace.some((step) =>
        step.toolCalls?.some((c) => c.toolName === "search_events")
      )
    ).toBe(true);
  });

  it("fast-paths pinned details with pre-fetched event_details and single no-tools writer pass", async () => {
    let writerToolKeys: string[] = ["unexpected"];
    let writerInstructions = "";
    let writerDisableThinking: boolean | undefined;
    const result = await orchestrate({
      ...base,
      locale: "es",
      originalQuery: "Contame sobre MATIAS VAZQUEZ",
      pin: {
        requested: true,
        status: "resolved",
        eventId: "pinned-1",
        venueId: "venue-1",
      },
      pinnedAction: "details",
      readExecutors: {
        eventDetails: async () => ({
          success: true,
          events: [priorEvent("pinned-1", "MATIAS VAZQUEZ - STUDIO SESSIONS!")],
          formatted: "{}",
        }),
      },
      runAgentFn: async (input) => {
        writerToolKeys = Object.keys(input.tools);
        writerInstructions = input.instructions;
        writerDisableThinking = input.disableThinking;
        return {
          text: "Matías Vázquez toca un set acústico íntimo en Club Temple.",
          steps: [],
          responseId: "writer-resp-2",
        };
      },
    });

    expect(writerToolKeys).toEqual([]);
    expect(writerDisableThinking).toBe(true);
    expect(writerInstructions).toContain(
      "Pre-fetched get_event_details result DATA"
    );
    expect(writerInstructions).toContain(
      "Write all output in Spanish (natural Rioplatense register), regardless of the language of event titles or descriptions in DATA."
    );
    expect(result.canonical.kind).toBe("event_details");
    expect(result.canonical.text).toBe(
      "Matías Vázquez toca un set acústico íntimo en Club Temple."
    );
    expect(result.canonical.events.map((e) => e.id)).toEqual(["pinned-1"]);
  });

  it("exposes pre-enriched background on publicEvent, profile on get_venue_details, and reuses stored D1 records in lookup_background", async () => {
    const { db, dispose } = await freshD1();
    try {
      await db.batch([
        db.prepare(
          "INSERT INTO venues (id, name, neighborhood) VALUES ('v-pre', 'Sala Pre', 'Palermo')"
        ),
        db.prepare(
          "INSERT INTO events (id, name, starts_at, venue_id, source, status, scope) VALUES ('e-pre', 'Obra Pre', '2030-02-01T23:00:00.000Z', 'v-pre', 'instagram', 'scheduled', 'in')"
        ),
      ]);
      await upsertEventBackground(db, {
        eventId: "e-pre",
        status: "completed",
        matchConfidence: "confirmed",
        matchSignals: ["alternativa_venue_match", "llm_verified"],
        entityKeys: ["k-pre"],
        contextEs: "Comedia dramática independiente sobre vecinos de Palermo.",
        contextEn: "Independent dramedy about neighbors in Palermo.",
        structuredFacts: {
          durationMinutes: 75,
          genres: ["comedy"],
          vibeTags: ["intimate"],
        },
        sources: [
          {
            title: "Obra Pre",
            domain: "alternativateatral.com",
            url: "https://www.alternativateatral.com/obra1-pre",
          },
        ],
        searchText: "Independent dramedy about neighbors in Palermo.",
        sourceFingerprint: "fp-pre",
      });
      await upsertVenueProfile(db, {
        venueId: "v-pre",
        status: "completed",
        summaryEs: "Sala independiente con 70 butacas en Palermo.",
        summaryEn: "Independent 70-seat theater in Palermo.",
        spaceType: "independent_theater",
        logistics: { seating: "seated", vibeTags: ["intimate"] },
        sources: [
          {
            title: "Sala Pre",
            domain: "alternativateatral.com",
            url: "https://www.alternativateatral.com/espacio1-pre",
          },
        ],
      });

      bindTestRequestBindings({ DB: db });

      let lookupCalls = 0;
      let lookupStarted = 0;
      const result = await orchestrate({
        ...base,
        locale: "en",
        originalQuery: "Tell me about Obra Pre and Sala Pre",
        priorDisplayedEvents: [
          {
            requestId: "prior",
            assistantMessageId: "assistant",
            createdAt: null,
            events: [
              {
                eventId: "e-pre",
                displayIndex: 0,
                name: "Obra Pre",
                saved: null,
              },
            ],
          },
        ],
        venueByEventId: new Map([
          ["e-pre", { venueId: "v-pre", venueName: "Sala Pre" }],
        ]),
        onLookupStart: () => {
          lookupStarted++;
        },
        readExecutors: {
          eventDetails: async () => ({
            success: true,
            events: [
              {
                ...priorEvent("e-pre", "Obra Pre"),
                venue_id: "v-pre",
                venue_name: "Sala Pre",
                background: {
                  matchConfidence: "confirmed",
                  contextEs:
                    "Comedia dramática independiente sobre vecinos de Palermo.",
                  contextEn: "Independent dramedy about neighbors in Palermo.",
                  structuredFacts: {
                    durationMinutes: 75,
                    genres: ["comedy"],
                    vibeTags: ["intimate"],
                  },
                  sources: [
                    {
                      title: "Obra Pre",
                      domain: "alternativateatral.com",
                      url: "https://www.alternativateatral.com/obra1-pre",
                    },
                  ],
                },
              },
            ],
            formatted: "{}",
          }),
          venueDetails: async () => ({
            success: true,
            venue: {
              venueId: "v-pre",
              venueName: "Sala Pre",
              neighborhood: "Palermo",
              address: "Honduras 4000",
              website: null,
              instagram: null,
              profile: {
                untrustedBackgroundOnly: true,
                summaryEs: "Sala independiente con 70 butacas en Palermo.",
                summaryEn: "Independent 70-seat theater in Palermo.",
                spaceType: "independent_theater",
                logistics: { seating: "seated", vibeTags: ["intimate"] },
                sources: [
                  {
                    title: "Sala Pre",
                    domain: "alternativateatral.com",
                    url: "https://www.alternativateatral.com/espacio1-pre",
                  },
                ],
              },
            },
            formatted: "{}",
          }),
          lookupBackground: async () => {
            lookupCalls++;
            return { success: false, formatted: "{}" };
          },
        },
        runAgentFn: async (input) => {
          const detailsTool = input.tools.get_event_details as unknown as {
            execute: (
              v: unknown,
              o: unknown
            ) => Promise<{ events?: Array<Record<string, unknown>> }>;
          };
          const detOut = await detailsTool.execute(
            { eventRef: "prior:event_0", purpose: "details" },
            { toolCallId: "det-pre" }
          );
          expect(detOut.events?.[0]?.background).toMatchObject({
            matchConfidence: "confirmed",
            untrustedBackgroundOnly: true,
            durationMinutes: 75,
            sourceDomains: ["alternativateatral.com"],
          });

          const venueTool = input.tools.get_venue_details as unknown as {
            execute: (
              v: unknown,
              o: unknown
            ) => Promise<{ venue?: Record<string, unknown> }>;
          };
          const venOut = await venueTool.execute(
            { venueRef: "prior:event_0:venue" },
            { toolCallId: "ven-pre" }
          );
          expect(venOut.venue?.profile).toMatchObject({
            spaceType: "independent_theater",
            untrustedBackgroundOnly: true,
          });

          const bgTool = input.tools.lookup_background as unknown as {
            execute: (
              v: unknown,
              o: unknown
            ) => Promise<{
              success?: boolean;
              error?: string;
              metadata?: Record<string, unknown>;
              background?: Record<string, unknown>;
            }>;
          };
          const bgWork = await bgTool.execute(
            {
              subject: "Obra Pre",
              kind: "work",
              eventRef: "prior:event_0",
              replyLocale: "en",
            },
            { toolCallId: "bg-pre-work" }
          );
          expect(bgWork.success).toBe(true);
          expect(bgWork.metadata?.cached).toBe(true);
          expect(bgWork.background?.snippets).toEqual([
            expect.objectContaining({
              sourceDomain: "alternativateatral.com",
              excerpt: "Independent dramedy about neighbors in Palermo.",
            }),
          ]);

          const bgVenue = await bgTool.execute(
            {
              subject: "Sala Pre",
              kind: "venue",
              venueRef: "prior:event_0:venue",
              replyLocale: "en",
            },
            { toolCallId: "bg-pre-venue" }
          );
          expect(bgVenue.success).toBe(true);
          expect(bgVenue.metadata?.cached).toBe(true);

          return {
            text: "Obra Pre is an independent 75-minute dramedy at Sala Pre (alternativateatral.com).",
            steps: [
              {
                toolResults: [
                  {
                    toolCallId: "det-pre",
                    toolName: "get_event_details",
                    output: detOut,
                  },
                ],
              },
            ],
            responseId: null,
          };
        },
      });

      expect(lookupCalls).toBe(0);
      expect(lookupStarted).toBe(0);
      expect(result.canonical.text).toContain("alternativateatral.com");
    } finally {
      bindTestRequestBindings(undefined);
      await dispose();
    }
  });

  it('blocks kind="venue" lookup_background via eventRef for location_hidden and location_tba events, and avoids false D1 cache hit for supporting artists', async () => {
    const { db, dispose } = await freshD1();
    try {
      await db.batch([
        db.prepare(
          "INSERT INTO venues (id, name, neighborhood) VALUES ('v-secret', 'Secret Basement', 'Palermo')"
        ),
        db.prepare(
          "INSERT INTO events (id, name, starts_at, venue_id, source, status, scope, location_hidden) VALUES ('e-hidden', 'Secret Night', '2030-02-01T23:00:00.000Z', 'v-secret', 'luma', 'scheduled', 'in', 1)"
        ),
        db.prepare(
          "INSERT INTO events (id, name, starts_at, venue_id, source, status, scope, location_tba) VALUES ('e-tba', 'TBA Night', '2030-02-02T23:00:00.000Z', 'v-secret', 'instagram', 'scheduled', 'in', 1)"
        ),
        db.prepare(
          "INSERT INTO events (id, name, starts_at, venue_id, source, status, scope) VALUES ('e-bill', 'Headliner + Opener', '2030-02-03T23:00:00.000Z', 'v-secret', 'instagram', 'scheduled', 'in')"
        ),
      ]);
      await upsertVenueProfile(db, {
        venueId: "v-secret",
        status: "completed",
        summaryEs: "Sótano secreto.",
        summaryEn: "Secret basement.",
        spaceType: "other",
        logistics: { vibeTags: [] },
        sources: [
          {
            title: "Secret Basement",
            domain: "secret.example",
            url: "https://secret.example/",
          },
        ],
      });
      await upsertEventBackground(db, {
        eventId: "e-bill",
        status: "completed",
        matchConfidence: "confirmed",
        matchSignals: ["musicbrainz_ar_match", "llm_verified"],
        entityKeys: ["k-headliner"],
        contextEs: "Banda principal de indie rock.",
        contextEn: "Headliner indie rock band.",
        structuredFacts: {
          canonicalTitle: "Headliner",
          genres: ["indie"],
          vibeTags: [],
        },
        sources: [
          {
            title: "Headliner",
            domain: "musicbrainz.org",
            url: "https://musicbrainz.org/artist/1",
          },
        ],
        searchText: "Headliner indie rock band.",
        sourceFingerprint: "fp-bill",
      });

      bindTestRequestBindings({ DB: db });

      let venueReads = 0;
      const lookedUpSubjects: string[] = [];
      await orchestrate({
        ...base,
        locale: "en",
        originalQuery: "Tell me about the secret venue and Opener",
        priorDisplayedEvents: [
          {
            requestId: "prior",
            assistantMessageId: "assistant",
            createdAt: null,
            events: [
              {
                eventId: "e-hidden",
                displayIndex: 0,
                name: "Secret Night",
                saved: null,
              },
              {
                eventId: "e-tba",
                displayIndex: 1,
                name: "TBA Night",
                saved: null,
              },
              {
                eventId: "e-bill",
                displayIndex: 2,
                name: "Headliner + Opener",
                saved: null,
              },
            ],
          },
        ],
        readExecutors: {
          eventDetails: async ({ eventId }) => ({
            success: true,
            events: [
              {
                ...priorEvent(
                  eventId,
                  eventId === "e-bill" ? "Headliner + Opener" : "Secret Night"
                ),
                venue_id: "v-secret",
                venue_name: "Secret Basement",
                location_hidden: eventId === "e-hidden",
                location_tba: eventId === "e-tba",
              },
            ],
            formatted: "{}",
          }),
          venueDetails: async () => {
            venueReads++;
            return { success: false, formatted: "{}" };
          },
          lookupBackground: async (input) => {
            lookedUpSubjects.push(input.subject);
            return {
              success: true,
              background: {
                subject: input.subject,
                kind: input.kind,
                matchConfidence: "unverified_title",
                untrustedBackgroundOnly: true,
                disclaimer: "Background only.",
                snippets: [
                  {
                    sourceTitle: "Opener",
                    sourceDomain: "musicbrainz.org",
                    sourceUrl: "https://musicbrainz.org/artist/2",
                    excerpt: "Opening electronic duo from Buenos Aires.",
                  },
                ],
              },
              formatted: "{}",
            };
          },
        },
        runAgentFn: async (input) => {
          const bgTool = input.tools.lookup_background as unknown as {
            execute: (
              v: unknown,
              o: unknown
            ) => Promise<{
              success?: boolean;
              error?: string;
              background?: { snippets?: Array<{ sourceTitle?: string }> };
            }>;
          };
          const hiddenOut = await bgTool.execute(
            {
              subject: "Secret Basement",
              kind: "venue",
              eventRef: "prior:event_0",
            },
            { toolCallId: "bg-hidden" }
          );
          expect(hiddenOut).toMatchObject({
            success: false,
            error: "location_unavailable",
          });

          const tbaOut = await bgTool.execute(
            {
              subject: "Secret Basement",
              kind: "venue",
              eventRef: "prior:event_1",
            },
            { toolCallId: "bg-tba" }
          );
          expect(tbaOut).toMatchObject({
            success: false,
            error: "location_unavailable",
          });

          const openerOut = await bgTool.execute(
            {
              subject: "Opener",
              kind: "artist",
              eventRef: "prior:event_2",
              replyLocale: "en",
            },
            { toolCallId: "bg-opener" }
          );
          expect(openerOut.success).toBe(true);
          expect(openerOut.background?.snippets?.[0]?.sourceTitle).toBe(
            "Opener"
          );

          return {
            text: "Opener is an electronic duo (musicbrainz.org).",
            steps: [
              {
                toolResults: [
                  {
                    toolCallId: "bg-opener",
                    toolName: "lookup_background",
                    output: openerOut,
                  },
                ],
              },
            ],
            responseId: null,
          };
        },
      });

      expect(venueReads).toBe(0);
      expect(lookedUpSubjects).toEqual(["Opener"]);
    } finally {
      bindTestRequestBindings(undefined);
      await dispose();
    }
  });

  it("assembles event_details with natural background prose and single card when search_events chains to get_event_details without lookup_background", async () => {
    let lookupCalls = 0;
    const background = {
      matchConfidence: "confirmed" as const,
      untrustedBackgroundOnly: true as const,
      contextEs:
        "Drama argentino dirigido por Sebastián Suárez y Diego Morel sobre Antonio, un joven con síndrome de Down.",
      contextEn:
        "Argentine drama directed by Sebastián Suárez and Diego Morel following Antonio, a young man with Down syndrome.",
      structuredFacts: {
        canonicalTitle: "Hermanados",
        creator: "Sebastián Suárez, Diego Morel",
        year: 2026,
        durationMinutes: 96,
        genres: ["drama"],
        vibeTags: ["intimo"],
      },
      sources: [
        {
          title: "Hermanados (2026)",
          domain: "cinenacional.com",
          url: "https://cinenacional.com/pelicula/hermanados",
        },
        {
          title: "Hermanados",
          domain: "themoviedb.org",
          url: "https://www.themoviedb.org/movie/1367749",
        },
      ],
    };

    const res = await orchestrate({
      ...base,
      locale: "es",
      originalQuery: "¿De qué trata la película Hermanados en el Cine Gaumont?",
      readExecutors: {
        search: async () => ({
          success: true,
          events: [
            { ...priorEvent("e-hermanados", "Hermanados"), background },
            { ...priorEvent("e-other", "La cena") },
          ],
          formatted: "{}",
        }),
        eventDetails: async () => ({
          success: true,
          events: [{ ...priorEvent("e-hermanados", "Hermanados"), background }],
          formatted: "{}",
        }),
        lookupBackground: async () => {
          lookupCalls++;
          return { success: false, formatted: "{}" };
        },
      },
      runAgentFn: async (input) => {
        expect(input.instructions).toContain(
          'MUST call get_event_details with purpose="details"'
        );
        const searchTool = input.tools.search_events as unknown as {
          execute: (
            v: unknown,
            o: unknown
          ) => Promise<{ events?: Array<{ eventRef?: string }> }>;
        };
        const detailsTool = input.tools.get_event_details as unknown as {
          execute: (
            v: unknown,
            o: unknown
          ) => Promise<{
            events?: Array<{ eventRef?: string; background?: unknown }>;
          }>;
        };
        const searchOut = await searchTool.execute(
          {
            objective: "search",
            query: "Hermanados",
            venueName: "Cine Gaumont",
            limit: 3,
            replyLocale: "es",
          },
          { toolCallId: "s1" }
        );
        const eventRef =
          searchOut.events?.[0]?.eventRef ?? `${base.requestId}:event_0`;
        const detailsOut = await detailsTool.execute(
          { eventRef, purpose: "details", replyLocale: "es" },
          { toolCallId: "d1" }
        );
        const prose =
          "Hermanados es un drama argentino dirigido por Sebastián Suárez y Diego Morel sobre Antonio y su rutina en el buffet del club de barrio (cinenacional.com, themoviedb.org).";
        return {
          text: prose,
          steps: [
            {
              toolCalls: [
                {
                  toolCallId: "s1",
                  toolName: "search_events",
                  input: {
                    objective: "search",
                    query: "Hermanados",
                    replyLocale: "es",
                  },
                },
              ],
              toolResults: [
                {
                  toolCallId: "s1",
                  toolName: "search_events",
                  output: searchOut,
                },
              ],
            },
            {
              toolCalls: [
                {
                  toolCallId: "d1",
                  toolName: "get_event_details",
                  input: { eventRef, purpose: "details", replyLocale: "es" },
                },
              ],
              toolResults: [
                {
                  toolCallId: "d1",
                  toolName: "get_event_details",
                  output: detailsOut,
                },
              ],
            },
          ],
          responseId: null,
        };
      },
    });

    expect(lookupCalls).toBe(0);
    expect(res.canonical.kind).toBe("event_details");
    expect(res.canonical.events.map((e) => e.id)).toEqual(["e-hermanados"]);
    expect(res.canonical.text).toContain("Sebastián Suárez y Diego Morel");
    expect(res.canonical.text).not.toContain("pueden ir bien para este plan");
  });

  it("narrows combined artist + venue questions to 1 event card plus the venue card when get_event_details and get_venue_details follow search_events", async () => {
    const res = await orchestrate({
      ...base,
      locale: "es",
      originalQuery:
        "¿Qué música hace Felipe Baldomir y qué onda es Niceto Club?",
      readExecutors: {
        search: async () => ({
          success: true,
          events: [
            {
              ...priorEvent(
                "e-baldomir",
                "FELIPE BALDOMIR EN BUENOS AIRES en Niceto Club (+18 años)"
              ),
            },
            { ...priorEvent("e-luna", "De luna y tacón") },
            { ...priorEvent("e-barrozo", "Felipe Barrozo y Los Mentirosos") },
          ],
          formatted: "{}",
        }),
        eventDetails: async () => ({
          success: true,
          events: [
            {
              ...priorEvent(
                "e-baldomir",
                "FELIPE BALDOMIR EN BUENOS AIRES en Niceto Club (+18 años)"
              ),
            },
          ],
          formatted: "{}",
        }),
        venueDetails: async () => ({
          success: true,
          venue: {
            venueId: "v-niceto",
            venueName: "Niceto Club",
            venueSlug: "niceto-club",
            address: "Niceto Vega 5510",
            neighborhood: "Palermo",
            instagram: null,
            website: "https://nicetoclub.com/",
            upcomingCount: 5,
            events: [],
          },
          formatted: "{}",
        }),
      },
      runAgentFn: async (input) => {
        const searchTool = input.tools.search_events as unknown as {
          execute: (
            v: unknown,
            o: unknown
          ) => Promise<{
            events?: Array<{ eventRef?: string; venueRef?: string }>;
          }>;
        };
        const detailsTool = input.tools.get_event_details as unknown as {
          execute: (v: unknown, o: unknown) => Promise<unknown>;
        };
        const venueTool = input.tools.get_venue_details as unknown as {
          execute: (v: unknown, o: unknown) => Promise<unknown>;
        };

        const searchOut = await searchTool.execute(
          {
            objective: "search",
            query: "Felipe Baldomir",
            venueName: "Niceto Club",
            limit: 3,
            replyLocale: "es",
          },
          { toolCallId: "s1" }
        );
        const eventRef =
          searchOut.events?.[0]?.eventRef ?? `${base.requestId}:event_0`;
        const detailsOut = await detailsTool.execute(
          { eventRef, purpose: "details", replyLocale: "es" },
          { toolCallId: "d1" }
        );
        const venueOut = await venueTool.execute(
          { venueName: "Niceto Club", replyLocale: "es" },
          { toolCallId: "v1" }
        );
        return {
          text: "Felipe Baldomir hace indie folk con live looping y Niceto Club es un referente de música en vivo en Palermo.",
          steps: [
            {
              toolCalls: [
                {
                  toolCallId: "s1",
                  toolName: "search_events",
                  input: {
                    objective: "search",
                    query: "Felipe Baldomir",
                    replyLocale: "es",
                  },
                },
              ],
              toolResults: [
                {
                  toolCallId: "s1",
                  toolName: "search_events",
                  output: searchOut,
                },
              ],
            },
            {
              toolCalls: [
                {
                  toolCallId: "d1",
                  toolName: "get_event_details",
                  input: { eventRef, purpose: "details", replyLocale: "es" },
                },
              ],
              toolResults: [
                {
                  toolCallId: "d1",
                  toolName: "get_event_details",
                  output: detailsOut,
                },
              ],
            },
            {
              toolCalls: [
                {
                  toolCallId: "v1",
                  toolName: "get_venue_details",
                  input: { venueName: "Niceto Club", replyLocale: "es" },
                },
              ],
              toolResults: [
                {
                  toolCallId: "v1",
                  toolName: "get_venue_details",
                  output: venueOut,
                },
              ],
            },
          ],
          responseId: null,
        };
      },
    });

    expect(res.canonical.events.map((e) => e.id)).toEqual(["e-baldomir"]);
    expect(res.canonical.venue?.venueName).toBe("Niceto Club");
    expect(res.canonical.text).toContain("Felipe Baldomir hace indie folk");
  });

  it("instructs pinned-event turns to read pinned_event directly without calling search_events", async () => {
    let seenInstructions = "";
    const result = await orchestrate({
      ...base,
      locale: "en",
      originalQuery: "What kind of music do they play?",
      pin: {
        requested: true,
        status: "resolved",
        eventId: "pinned-vocal-1",
        venueId: "venue-1",
      },
      pinFacts: {
        name: "Concierto Coral Sintético",
        venueName: "Sala Sintética",
        neighborhood: "Retiro",
        categories: ["music"],
      },
      readExecutors: {
        eventDetails: async () => ({
          success: true,
          events: [priorEvent("pinned-vocal-1", "Concierto Coral Sintético")],
          formatted: "{}",
        }),
      },
      runAgentFn: async (input) => {
        seenInstructions = input.instructions;
        const detailsTool = input.tools.get_event_details as unknown as {
          execute: (value: unknown, options: unknown) => Promise<unknown>;
        };
        const out = await detailsTool.execute(
          { eventRef: "pinned_event", purpose: "details", replyLocale: "en" },
          { toolCallId: "d-pin-1" }
        );
        return {
          text: "It is a 20th- and 21st-century vocal ensemble concert at Sala Sintética.",
          steps: [
            {
              toolCalls: [
                {
                  toolCallId: "d-pin-1",
                  toolName: "get_event_details",
                  input: {
                    eventRef: "pinned_event",
                    purpose: "details",
                    replyLocale: "en",
                  },
                },
              ],
              toolResults: [
                {
                  toolCallId: "d-pin-1",
                  toolName: "get_event_details",
                  output: out,
                },
              ],
            },
          ],
          responseId: null,
        };
      },
    });

    expect(seenInstructions).toContain('eventRef="pinned_event"');
    expect(seenInstructions).toContain('venueRef="pinned_venue"');
    expect(seenInstructions).toContain("NEVER call search_events");
    expect(seenInstructions).toContain(
      "that is not about a pinned event MUST call search_events"
    );
    expect(result.canonical.kind).toBe("event_details");
    expect(result.canonical.events.map((e) => e.id)).toEqual([
      "pinned-vocal-1",
    ]);
  });

  it("allows recommendations_mismatch after search_events returns unrelated fuzzy hits for a named event", async () => {
    const result = await orchestrate({
      ...base,
      locale: "en",
      originalQuery: "Tell me about Concierto Coral Sintético",
      readExecutors: {
        search: async (input) => ({
          success: true,
          events: [
            priorEvent("other-1", "Ensambles Sintéticos"),
            priorEvent("other-2", "Bingo para cantar"),
            priorEvent("other-3", "Taller de Canto Colectivo"),
          ],
          formatted: "{}",
          metadata: {
            toolInput: input,
            totalMatches: 3,
            previouslyShownMatches: 0,
          },
        }),
      },
      runAgentFn: async (input) => {
        const searchTool = input.tools.search_events as unknown as {
          execute: (value: unknown, options: unknown) => Promise<unknown>;
        };
        const mismatchTool = input.tools
          .recommendations_mismatch as unknown as {
          execute: (value: unknown, options: unknown) => Promise<unknown>;
        };
        const searchOut = await searchTool.execute(
          {
            objective: "search",
            query: "Concierto Coral Sintético",
            replyLocale: "en",
          },
          { toolCallId: "s-miss-1" }
        );
        const mismatchOut = await mismatchTool.execute(
          {
            reason:
              "I could not find Concierto Coral Sintético in the current BA Eventos listings. Want me to search for similar vocal concerts?",
          },
          { toolCallId: "m-miss-1" }
        );
        return {
          text: "",
          steps: [
            {
              toolResults: [
                {
                  toolCallId: "s-miss-1",
                  toolName: "search_events",
                  output: searchOut,
                },
                {
                  toolCallId: "m-miss-1",
                  toolName: "recommendations_mismatch",
                  output: mismatchOut,
                },
              ],
            },
          ],
          responseId: null,
        };
      },
    });

    expect(result.canonical.messageKey).toBe("recommendations_mismatch");
    expect(result.canonical.events).toEqual([]);
    expect(result.canonical.suggestions).toEqual([]);
    expect(searchContextFromCanonical(result.canonical)).toBeNull();
    expect(result.canonical.text).toContain(
      "could not find Concierto Coral Sintético"
    );
  });

  it("redacts hidden and TBA venue fields on pinned details before reaching the model or client", async () => {
    for (const flag of ["location_hidden", "location_tba"] as const) {
      let modelInstructions = "";
      const result = await orchestrate({
        ...base,
        locale: "en",
        originalQuery: "Tell me about Secret Concert",
        pin: {
          requested: true,
          status: "resolved",
          eventId: "e-private-1",
          venueId: null,
        },
        pinnedAction: "details",
        readExecutors: {
          eventDetails: async () => ({
            success: true,
            events: [
              {
                ...priorEvent("e-private-1", "Secret Concert"),
                venue_id: "v-private-1",
                venue_name: "Private Loft",
                venue_neighborhood: "Chacarita",
                venue_address: "Hidden St 123",
                venue_instagram_handle: "secretvenue",
                [flag]: true,
              },
            ],
            formatted: "{}",
          }),
        },
        runAgentFn: async (input) => {
          modelInstructions = input.instructions;
          return {
            text: "This event shares its venue only after registration.",
            steps: [],
            responseId: null,
          };
        },
      });

      expect(modelInstructions).not.toContain("Private Loft");
      expect(modelInstructions).not.toContain("Hidden St 123");
      expect(modelInstructions).not.toContain("Chacarita");
      expect(modelInstructions).not.toContain("secretvenue");
      expect(result.canonical.events[0]).toMatchObject({
        venue_id: null,
        venue_name: null,
        venue_neighborhood: null,
        venue_address: null,
        venue_instagram_handle: null,
      });
    }
  });

  it("keeps hidden and TBA venue names out of Turn-2 rehydrated model instructions", async () => {
    const { db, dispose } = await freshD1();
    try {
      bindTestRequestBindings({ DB: db });
      await db.batch([
        db.prepare(
          "INSERT INTO venues (id, name, neighborhood, address, instagram_handle) VALUES ('v-priv', 'Private Loft', 'Chacarita', 'Hidden St 123', 'secretvenue')"
        ),
        db.prepare(
          "INSERT INTO events (id, name, starts_at, venue_id, source, status, scope, location_hidden) VALUES ('e-priv-hidden', 'Secret Hidden Show', '2030-02-01T23:00:00.000Z', 'v-priv', 'luma', 'scheduled', 'in', 1)"
        ),
        db.prepare(
          "INSERT INTO events (id, name, starts_at, venue_id, source, status, scope, location_tba) VALUES ('e-priv-tba', 'Secret TBA Show', '2030-02-02T23:00:00.000Z', 'v-priv', 'instagram', 'scheduled', 'in', 1)"
        ),
      ]);

      for (const eventId of ["e-priv-hidden", "e-priv-tba"]) {
        const pinned = await getPinnedEventById(eventId);
        expect(pinned).toMatchObject({
          id: eventId,
          venue_id: null,
          venue_name: null,
          venue_neighborhood: null,
        });

        const facts = await getEventFactsByIds([eventId]);
        expect(facts).toEqual([
          {
            id: eventId,
            name:
              eventId === "e-priv-hidden"
                ? "Secret Hidden Show"
                : "Secret TBA Show",
            venue_id: null,
            venue_name: null,
            status: "scheduled",
          },
        ]);

        const priorContext = buildPriorContext(
          [
            {
              requestId: "turn-1",
              assistantMessageId: "a-1",
              createdAt: null,
              events: [{ eventId, saved: null }],
              operations: [],
            },
          ],
          facts
        );

        let turn2Instructions = "";
        await orchestrate({
          ...base,
          locale: "en",
          originalQuery: "What is the venue like?",
          priorDisplayedEvents: priorContext.groups,
          venueByEventId: priorContext.venueByEventId,
          runAgentFn: async (input) => {
            turn2Instructions = input.instructions;
            return {
              text: "The venue is withheld until registration.",
              steps: [],
              responseId: null,
            };
          },
        });

        expect(turn2Instructions).not.toContain("Private Loft");
        expect(turn2Instructions).not.toContain("secretvenue");
        expect(turn2Instructions).not.toContain("Hidden St 123");
      }
    } finally {
      bindTestRequestBindings({});
      await dispose();
    }
  });
});
