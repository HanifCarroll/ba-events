import { load } from "cheerio";
import { render } from "svelte/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  ChatEventPayload,
  ChatMessage as ChatMessageType,
} from "#shared/lib/types.ts";

const mockState = vi.hoisted(() => ({
  locale: "es" as "es" | "en",
}));

vi.mock("$app/state", () => ({
  page: {
    state: {},
    url: new URL("https://baeventos.com/chat/conv-1"),
  },
}));

vi.mock("$app/navigation", () => ({
  goto: vi.fn(),
}));

vi.mock("#paraglide/runtime.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#paraglide/runtime.js")>();
  return {
    ...actual,
    getLocale: () => mockState.locale,
  };
});

vi.mock("#features/auth/hooks/auth-context.svelte.ts", () => ({
  useAuthContext: () => ({
    loading: false,
    user: null,
    profile: null,
    isAdmin: false,
  }),
}));

import EventCard from "#features/events/components/EventCard.svelte";

import ChatMessage from "./ChatMessage.svelte";
import DirectionsCard from "./DirectionsCard.svelte";
import RefinementSuggestions from "./RefinementSuggestions.svelte";
import VenueDetailsCard from "./VenueDetailsCard.svelte";

function makeEvent(
  overrides: Partial<ChatEventPayload & { recommendation_reason?: string }> = {}
): ChatEventPayload & { recommendation_reason?: string } {
  return {
    id: "evt-1",
    name: "Noche de Jazz en Sala Chica",
    description_es: "Descripción genérica del evento.",
    description_en: "Generic event description.",
    description_display_es: "Descripción genérica del evento.",
    description_display_en: "Generic event description.",
    description_summary_es: "Resumen genérico.",
    description_summary_en: "Generic summary.",
    starts_at: "2026-12-08T00:00:00.000Z",
    ends_at: null,
    doors_at: null,
    is_all_day: false,
    time_tba: false,
    venue_id: "v1",
    venue_name: "La Carbonera",
    venue_neighborhood: "San Telmo",
    venue_address: "Carlos Calvo 299",
    categories: ["music"],
    event_kind: "music",
    price: 10000,
    is_free: false,
    priceAdvance: true,
    payWhatYouCan: false,
    min_age: null,
    image_url: "https://example.test/poster.jpg",
    image_width: 800,
    image_height: 1000,
    link: "https://tickets.example.test/jazz",
    ticket_url: "https://tickets.example.test/jazz",
    source: "passline",
    external_id: null,
    status: "scheduled",
    location_hidden: false,
    location_tba: false,
    description_unavailable: false,
    enrichment_status: "completed",
    enrichment_error: null,
    enriched_at: null,
    facets: {
      eventType: [],
      genres: [],
      activities: [],
      vibes: [],
      audience: [],
      setting: [],
    },
    created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("chat UI improvements", () => {
  beforeEach(() => {
    mockState.locale = "es";
  });

  it("renders recommendation_reason, advance/PWYC pricing, and clickable titles on default and hero EventCards", () => {
    const event = makeEvent({
      recommendation_reason:
        "Encaja con tu búsqueda de jazz íntimo en San Telmo.",
    });

    const defaultHtml = render(EventCard, {
      props: { event, source: "chat", variant: "default" },
    }).body;
    const $default = load(defaultHtml);
    expect($default.text()).toContain(
      "Encaja con tu búsqueda de jazz íntimo en San Telmo."
    );
    expect($default.text()).toContain("Anticipada $10.000");
    expect(
      $default('h3 a[href="/chat/conv-1?event=evt-1"]').length
    ).toBeGreaterThanOrEqual(1);

    const pwycHeroHtml = render(EventCard, {
      props: {
        event: makeEvent({
          payWhatYouCan: true,
          is_free: true,
          price: 0,
          venue_neighborhood: null,
          recommendation_reason: "Ideal para ir sin entrada fija esta noche.",
        }),
        source: "chat",
        variant: "hero",
      },
    }).body;
    const $hero = load(pwycHeroHtml);
    expect($hero.text()).toContain(
      "Ideal para ir sin entrada fija esta noche."
    );
    expect($hero.text()).toContain("A la gorra");
    // Venue name appears once (not duplicated when neighborhood is null).
    expect($hero.text().match(/La Carbonera/g)).toHaveLength(1);
  });

  it("localizes DirectionsCard and VenueDetailsCard in Spanish and English", () => {
    const directions = {
      venueName: "La Carbonera",
      address: "Carlos Calvo 299",
      mapsUrl: "https://maps.google.com/?q=Carlos+Calvo+299",
      eventName: "Noche de Jazz",
    };
    const venue = {
      venueId: "v1",
      venueName: "La Carbonera",
      address: "Carlos Calvo 299",
      neighborhood: "San Telmo",
      website: "https://lacarbonera.example.test",
      instagram: "@lacarbonera",
    };

    mockState.locale = "es";
    expect(render(DirectionsCard, { props: { directions } }).body).toContain(
      "Cómo llegar al evento"
    );
    expect(render(DirectionsCard, { props: { directions } }).body).toContain(
      "Abrir en Google Maps"
    );
    expect(render(VenueDetailsCard, { props: { venue } }).body).toContain(
      "Sitio web"
    );

    mockState.locale = "en";
    expect(render(DirectionsCard, { props: { directions } }).body).toContain(
      "Directions to event"
    );
    expect(render(DirectionsCard, { props: { directions } }).body).toContain(
      "Open in Google Maps"
    );
    expect(render(VenueDetailsCard, { props: { venue } }).body).toContain(
      "Website"
    );

    const transitHtml = render(DirectionsCard, {
      props: { directions: { ...directions, origin: "Palermo" } },
    }).body;
    expect(transitHtml).toContain("From Palermo");
    expect(transitHtml).toContain("Open transit route in Google Maps");

    const venueWithListingsHtml = render(VenueDetailsCard, {
      props: { venue: { ...venue, venuePath: "/lugares/la-carbonera" } },
    }).body;
    expect(venueWithListingsHtml).toContain("See venue listings");
    expect(venueWithListingsHtml).toContain('href="/lugares/la-carbonera"');
  });

  it("renders refinement suggestions only on the latest assistant message and supports the list icon", () => {
    const suggestions = [
      {
        id: "show-alternatives",
        label: "Ver alternativas",
        prompt: "muéstrame algunas opciones alternativas",
        icon: "list",
        type: "broader" as const,
      },
    ];

    const $chips = load(
      render(RefinementSuggestions, {
        props: { suggestions, onSelect: vi.fn() },
      }).body
    );
    expect($chips("button svg").length).toBe(1);

    const message: ChatMessageType = {
      id: "m1",
      role: "assistant",
      content: "Encontré opciones.",
      suggestions,
      timestamp: new Date("2026-12-07T20:00:00.000Z"),
      isStreaming: false,
    };

    const $older = load(
      render(ChatMessage, {
        props: { message, onSuggestionSelect: vi.fn(), isLast: false },
      }).body
    );
    expect($older('button:contains("Ver alternativas")').length).toBe(0);

    const $latest = load(
      render(ChatMessage, {
        props: { message, onSuggestionSelect: vi.fn(), isLast: true },
      }).body
    );
    expect($latest('button:contains("Ver alternativas")').length).toBe(1);

    const streamingMessage: ChatMessageType = { ...message, isStreaming: true };
    const $streaming = load(
      render(ChatMessage, {
        props: {
          message: streamingMessage,
          onSuggestionSelect: vi.fn(),
          isLast: true,
        },
      }).body
    );
    expect($streaming('button:contains("Ver alternativas")').length).toBe(0);
    expect($streaming("p.tabular-nums").length).toBe(0);
  });
});
