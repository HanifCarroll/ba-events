import { Router } from "@effect/ui";
import { TestHost } from "@effect/ui/testing";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";

import type { ResponseFeedbackContext } from "#features/chat/lib/response-feedback.ts";
import type {
  ClarificationQuestion,
  EventWithVenue,
} from "#shared/lib/types.ts";

import type { UiChatMessage } from "../components/chat/ChatMessage.ts";
import type { RichEventCardItem } from "../components/chat/EventCard.ts";
import { AppRoute } from "../routes.ts";
import { CatalogFeed, SAMPLE_HOME_AGENDA } from "../services/CatalogFeed.ts";

export function makeStoryEvent(
  overrides: Partial<RichEventCardItem> = {}
): RichEventCardItem {
  const base: EventWithVenue = {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Jazz en San Telmo",
    description_es: "Una noche de jazz en vivo con un trío local.",
    description_en: "An evening of live jazz with a local trio.",
    description_display_es: "Una noche de jazz en vivo con un trío local.",
    description_display_en: "An evening of live jazz with a local trio.",
    description_summary_es: "Jazz en vivo en un espacio íntimo de San Telmo.",
    description_summary_en: "Live jazz in an intimate San Telmo venue.",
    starts_at: "2026-11-14T00:00:00Z",
    ends_at: "2026-11-14T03:00:00Z",
    is_all_day: false,
    time_tba: false,
    venue_id: "00000000-0000-4000-8000-000000000010",
    venue_name: "Club del Sur",
    venue_neighborhood: "San Telmo",
    venue_address: "Defensa 1000",
    categories: ["music"],
    price: 12000,
    is_free: false,
    min_age: null,
    image_url: "/fixtures/poster-portrait.svg",
    image_width: 480,
    image_height: 720,
    link: "https://example.com/events/jazz",
    ticket_url: "https://example.com/tickets/jazz",
    source: "eventbrite",
    external_id: "storybook-jazz",
    status: "scheduled",
    location_hidden: false,
    location_tba: false,
    description_unavailable: false,
    enrichment_status: "completed",
    enrichment_error: null,
    enriched_at: "2026-10-13T15:00:00Z",
    facets: {
      eventType: ["concert"],
      genres: ["jazz"],
      activities: ["live-music"],
      vibes: ["intimate"],
      audience: [],
      setting: ["indoor"],
    },
    created_at: "2026-10-13T15:00:00Z",
    updated_at: "2026-10-13T15:00:00Z",
  };
  return { ...base, ...overrides };
}

export const clarificationFixture: ClarificationQuestion = {
  key: "which_day",
  label: "¿Para qué noche estás buscando?",
};

export function makeStoryChatMessage(
  overrides: Partial<UiChatMessage> = {}
): UiChatMessage {
  const feedback: ResponseFeedbackContext | null =
    overrides.responseFeedback !== undefined
      ? overrides.responseFeedback
      : null;
  return {
    id: "msg-story-1",
    role: "assistant",
    content:
      "Estas opciones pueden servirte:\n\n- Jazz en vivo\n- Entrada general",
    timestamp: new Date("2026-10-13T20:30:00Z"),
    isStreaming: false,
    ...overrides,
    responseFeedback: feedback,
  };
}

export function makeStoryLayer(
  options: {
    readonly locale?: "es" | "en";
    readonly signedIn?: boolean;
    readonly initialSaved?: boolean;
    readonly onSavedChange?: (saved: boolean) => void;
  } = {}
) {
  const locale = options.locale ?? "es";
  const signedIn = options.signedIn ?? false;
  let saved = options.initialSaved ?? false;

  return Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: "/chat" }),
    TestHost.layer(),
    TestClock.layer(),
    Layer.succeed(
      CatalogFeed,
      CatalogFeed.of({
        happeningSoon: Effect.succeed([]),
        getHomeAgenda: () => Effect.succeed(SAMPLE_HOME_AGENDA),
        getDiscoveryAgenda: () => Effect.die("unused"),
        getBarrioIndex: () => Effect.die("unused"),
        getVenueIndex: () => Effect.die("unused"),
        getAboutPage: () => Effect.die("unused"),
        getEventDetail: () => Effect.die("unused"),
        getSession: Effect.succeed(
          signedIn
            ? {
                id: "story-user-1",
                name: "Lucía",
                email: "lucia@example.com",
                image: null,
                locale,
                isAdmin: false,
              }
            : null
        ),
        getLocale: Effect.succeed(locale),
        isEventSaved: () => Effect.succeed(saved),
        setEventSaved: ({ saved: next }) =>
          Effect.sync(() => {
            saved = next;
            options.onSavedChange?.(next);
            return saved;
          }),
        reportEventIssue: () => Effect.void,
        submitFeedback: () => Effect.void,
        signOut: Effect.void,
        updateLocalePreference: () => Effect.void,
      })
    )
  );
}
