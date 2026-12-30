import { afterEach, describe, expect, it, vi } from "vitest";

import {
  INTERNAL_BROWSER_KEY,
  isPostHogEnabled,
  sanitizePostHogEvent,
  setCurrentPageStatus,
  toOriginOnly,
  track,
  trackAgendaCardClick,
  trackEventAgendaClick,
} from "./analytics.ts";

const { capture } = vi.hoisted(() => ({ capture: vi.fn() }));
vi.mock("posthog-js", () => ({ default: { capture } }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function browserAt(
  hostname = "baeventos.com",
  privacy: Record<string, unknown> = {},
  storage: Record<string, string | undefined> = {}
) {
  vi.stubGlobal("window", {
    location: { hostname },
    localStorage: {
      getItem: (k: string) => storage[k] ?? null,
      setItem: (k: string, v: string) => {
        storage[k] = v;
      },
    },
  });
  vi.stubGlobal("navigator", privacy);
}

describe("domain-only referrer scrubbing", () => {
  it("strips referrer paths and query strings down to origin", () => {
    expect(toOriginOnly("https://www.google.com/search?q=teatro+hoy")).toBe(
      "https://www.google.com/"
    );
    expect(toOriginOnly("$direct")).toBe("$direct");
    const scrubbed = sanitizePostHogEvent({
      uuid: "1",
      event: "$pageview",
      properties: {
        $referrer: "https://chatgpt.com/c/private-thread",
        $referring_domain: "chatgpt.com",
      },
    } as never);
    expect(scrubbed?.properties?.$referrer).toBe("https://chatgpt.com/");
    expect(scrubbed?.properties?.$referring_domain).toBe("chatgpt.com");
  });
});

describe("agenda actions", () => {
  it("reports only the existing ID, surface, link kind, and locale to PostHog", async () => {
    browserAt();
    trackEventAgendaClick("finished", "barrio");
    trackAgendaCardClick("another", "discovery", "event_detail");
    trackAgendaCardClick("another", "home", "source");
    trackEventAgendaClick("unlocated", "city");
    await vi.waitFor(() =>
      expect(capture.mock.calls).toEqual([
        [
          "event:agenda_clicked",
          {
            event_id: "finished",
            surface: "event_detail",
            link_kind: "barrio",
            locale: "es",
          },
        ],
        [
          "agenda:card_clicked",
          {
            event_id: "another",
            surface: "discovery",
            link_kind: "event_detail",
            locale: "es",
          },
        ],
        [
          "event:link_clicked",
          {
            event_id: "another",
            link_type: "source",
            surface: "home",
            locale: "es",
          },
        ],
        [
          "event:agenda_clicked",
          {
            event_id: "unlocated",
            surface: "event_detail",
            link_kind: "city",
            locale: "es",
          },
        ],
      ])
    );
  });

  it("keeps the existing detail action and optional chat response ID intact", async () => {
    browserAt();
    track("event:link_clicked", {
      event_id: "fixture",
      link_type: "ticket",
      response_id: "opaque-response",
    });
    await vi.waitFor(() =>
      expect(capture).toHaveBeenCalledExactlyOnceWith("event:link_clicked", {
        event_id: "fixture",
        link_type: "ticket",
        response_id: "opaque-response",
        locale: "es",
      })
    );
  });

  it("tracks share, maps, venue outbound, and newsletter signup events with locale", async () => {
    browserAt();
    track("event:shared", {
      event_id: "fixture",
      method: "clipboard",
      surface: "event_detail",
    });
    track("event:link_clicked", {
      event_id: "fixture",
      link_type: "maps",
      surface: "event_detail",
    });
    track("event:link_clicked", {
      venue_slug: "bebop-club",
      link_type: "venue_website",
      surface: "venue_page",
    });
    track("newsletter:signup_submitted", {
      signup_path: "/agenda/gratis",
    });
    track("newsletter:confirmed");
    await vi.waitFor(() =>
      expect(capture.mock.calls).toEqual([
        [
          "event:shared",
          {
            event_id: "fixture",
            method: "clipboard",
            surface: "event_detail",
            locale: "es",
          },
        ],
        [
          "event:link_clicked",
          {
            event_id: "fixture",
            link_type: "maps",
            surface: "event_detail",
            locale: "es",
          },
        ],
        [
          "event:link_clicked",
          {
            venue_slug: "bebop-club",
            link_type: "venue_website",
            surface: "venue_page",
            locale: "es",
          },
        ],
        [
          "newsletter:signup_submitted",
          {
            signup_path: "/agenda/gratis",
            locale: "es",
          },
        ],
        [
          "newsletter:confirmed",
          {
            locale: "es",
          },
        ],
      ])
    );
  });

  it.each([
    { hostname: "preview.example.test", privacy: {}, storage: {} },
    { hostname: "baeventos.com", privacy: { doNotTrack: "1" }, storage: {} },
    {
      hostname: "www.baeventos.com",
      privacy: { globalPrivacyControl: true },
      storage: {},
    },
    { hostname: "baeventos.com", privacy: { webdriver: true }, storage: {} },
    {
      hostname: "baeventos.com",
      privacy: {},
      storage: { [INTERNAL_BROWSER_KEY]: "1" },
    },
  ])(
    "does not collect when restricted at $hostname with $privacy",
    async ({ hostname, privacy, storage }) => {
      browserAt(hostname, privacy, storage);
      expect(isPostHogEnabled()).toBe(false);
      trackEventAgendaClick("example", "city");
      trackAgendaCardClick("example", "discovery", "event_detail");
      await Promise.resolve();
      expect(capture).not.toHaveBeenCalled();
    }
  );

  it("drops events and disables capture when current page status is >= 400 and restores on 200", () => {
    vi.stubGlobal("window", {
      location: { hostname: "baeventos.com" },
      localStorage: { getItem: () => null, setItem: () => {} },
    });
    vi.stubGlobal("navigator", {
      doNotTrack: "0",
      globalPrivacyControl: false,
      webdriver: false,
    });
    setCurrentPageStatus(200);
    expect(isPostHogEnabled()).toBe(true);
    expect(
      sanitizePostHogEvent({
        uuid: "1",
        event: "$pageview",
        properties: {},
      } as never)
    ).not.toBeNull();

    setCurrentPageStatus(404);
    expect(isPostHogEnabled()).toBe(false);
    expect(
      sanitizePostHogEvent({
        uuid: "2",
        event: "$pageview",
        properties: {},
      } as never)
    ).toBeNull();

    setCurrentPageStatus(200);
    expect(isPostHogEnabled()).toBe(true);
    expect(
      sanitizePostHogEvent({
        uuid: "3",
        event: "$pageview",
        properties: {},
      } as never)
    ).not.toBeNull();
  });
});
