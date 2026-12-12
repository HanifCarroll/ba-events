import { addDays } from "date-fns";
import { describe, expect, it } from "vitest";

import {
  HOME_FEED_HEADERS,
  homeWindow,
  pageHomeView,
  parseHomeFilter,
  selectHomeCollage,
  selectHomeView,
} from "#features/events/lib/home-feed.ts";

import { agendaEvent } from "../../tests/support/home-agenda.ts";

const events = [
  agendaEvent("event-1", addDays(new Date(), 2).toISOString(), {
    music: true,
    payWhatYouCan: true,
  }),
];

const cachePlatform = (cached = events) => ({
  caches: {
    default: {
      match: async () =>
        Response.json({ events: cached, storedAt: Date.now() }),
      put: async () => {},
    },
  },
});

describe("homepage event discovery", () => {
  it("returns only the requested cards plus the unchanged collage, and keeps each filter independent", () => {
    const window = homeWindow(new Date());
    const { day, tomorrow } = window;
    const cached = Array.from({ length: 53 }, (_, index) =>
      agendaEvent(
        `card-${index}`,
        new Date(Date.parse(tomorrow) + (index + 12) * 3600_000).toISOString(),
        { is_free: index < 31 }
      )
    );
    const loadView = (
      filter: string | null,
      requestedCount?: string | null
    ) => {
      const parsedFilter = parseHomeFilter(filter);
      const view = pageHomeView(
        selectHomeView(
          { window, events: cached, asOf: Date.now() },
          parsedFilter
        ),
        requestedCount ?? null
      );
      return {
        day,
        flyers: selectHomeCollage({ window, events: cached, asOf: Date.now() }),
        view,
      };
    };

    const first = loadView(null);
    expect(first.view).toMatchObject({
      events: cached.slice(0, 24),
      total: 53,
      empty: null,
    });
    expect(first.flyers).toHaveLength(4);
    expect(loadView(null, "48").view).toMatchObject({
      events: cached.slice(0, 48),
      total: 53,
    });
    const free = loadView("gratis", "48");
    expect(free.view).toMatchObject({ events: cached.slice(0, 31), total: 31 });
    expect(free.flyers).toEqual(first.flyers);
  });

  it("keeps the public endpoint compact, with explicit browser and CDN freshness", async () => {
    const { GET } =
      await import("../server/routes/api/events/happening-soon/+server.ts");
    const response = await GET({
      platform: cachePlatform(),
    } as unknown as Parameters<typeof GET>[0]);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      data: [
        {
          id: "event-1",
          name: "event-1",
          starts_at: events[0].starts_at,
          time_tba: false,
          image_url: events[0].image_url,
          image_width: null,
          image_height: null,
          venue_name: "Sala sintética",
          venue_neighborhood: "Almagro",
          price: null,
          is_free: false,
        },
      ],
      meta: { total: 1 },
    });
    for (const [key, value] of Object.entries(HOME_FEED_HEADERS)) {
      expect(response.headers.get(key)).toBe(value);
    }
  });
});
