import { describe, expect, it } from "vitest";

import { bindTestRequestBindings } from "#shared/lib/db/request-bindings.server.ts";
import type { EventWithVenue } from "#shared/lib/types.ts";

import { freshD1 } from "../../../../../tests/support/d1.ts";
import { createGetDirectionsTool } from "./get-directions.ts";
import { createGetVenueDetailsTool } from "./get-venue-details.ts";
import {
  ensureChatEventPayload,
  formatEventForClaude,
  formatEventDetailsForClaude,
  formatSavedEventsForClaude,
} from "./utils.ts";

const event = {
  id: "event",
  name: "Source event",
  status: "scheduled",
  venue_id: "venue",
  venue_name: "Source venue",
  venue_neighborhood: "Palermo",
  venue_address: "Private street 123",
  location_hidden: false,
  location_tba: false,
  starts_at: "2026-10-14T01:00:00.000Z",
  ends_at: null,
  time_tba: false,
  price: null,
  is_free: false,
  embedding: [1],
  description_es: null,
  description_en: null,
} as unknown as EventWithVenue;
const context = {
  userContext: { userId: null, isAuthenticated: false },
  locale: "en" as const,
};

describe("concierge source presentation", () => {
  it("preserves known prices and missing source facts without inventing descriptions or links", () => {
    for (const [price, is_free, expected] of [
      [null, false, "TBA"],
      [0, false, "Free"],
      [1500, false, "$1500 ARS"],
      [null, true, "Free"],
    ] as const) {
      const source = {
        ...event,
        price,
        is_free,
        link: null,
        ticket_url: null,
        categories: ["music"],
        description_unavailable: true,
        description_display_en: null,
        description_display_es: null,
        description_summary_en: null,
        description_summary_es: null,
      };
      expect(formatEventForClaude(source)).toMatchObject({
        price: expected,
        description: null,
        ticketUrl: null,
      });
      expect(formatEventDetailsForClaude(source)).toMatchObject({
        price: expected,
        description: null,
        ticketUrl: null,
        link: null,
      });
      expect(formatSavedEventsForClaude([source])[0].price).toBe(expected);
      expect(ensureChatEventPayload(source)).toMatchObject({
        price,
        is_free,
        link: null,
        ticket_url: null,
      });
    }
  });

  it("tells the model when doors open without turning that time into the start", () => {
    const source = {
      ...event,
      time_tba: true,
      doors_at: "2026-10-14T01:00:00.000Z",
    };
    const expected = {
      dateTime: "Doors open Tuesday, Oct 13 at 10:00 PM",
      timeTba: true,
    };
    expect(formatEventForClaude(source)).toMatchObject(expected);
    expect(formatEventDetailsForClaude(source)).toMatchObject(expected);
    expect(formatSavedEventsForClaude([source])[0]).toMatchObject(expected);
    expect(formatEventForClaude({ ...source, doors_at: null }).dateTime).toBe(
      "Time TBA"
    );
    expect(formatEventForClaude({ ...source, time_tba: false }).dateTime).toBe(
      "Tuesday, Oct 13 at 10:00 PM"
    );
  });

  for (const flag of ["location_hidden", "location_tba"] as const) {
    it(`omits the address and rejects event directions for ${flag}`, async () => {
      const source = {
        ...event,
        venue_instagram_handle: "secretvenue",
        [flag]: true,
      };
      expect(ensureChatEventPayload(source)).toMatchObject({
        venue_id: null,
        venue_name: null,
        venue_neighborhood: null,
        venue_address: null,
        venue_instagram_handle: null,
      });
      expect(ensureChatEventPayload(source)).not.toHaveProperty("embedding");
      expect(formatEventForClaude(source)).toMatchObject({
        venue: null,
        venueAddress: null,
        neighborhood: null,
      });
      expect(formatEventDetailsForClaude(source)).toMatchObject({
        venue: null,
        venueAddress: null,
        neighborhood: null,
      });
      expect(formatSavedEventsForClaude([source])[0]).toMatchObject({
        venue: null,
        neighborhood: null,
      });
      let venueReads = 0;
      const tool = createGetDirectionsTool({
        getEventWithVenue: async () => source,
        getVenueById: async () => {
          venueReads++;
          throw new Error("Unexpected venue fallback");
        },
      });
      const result = await tool.execute(
        { eventId: source.id, venueId: source.venue_id! },
        context
      );
      expect(result).toMatchObject({
        success: false,
        error: "location_unavailable",
      });
      expect(result).not.toHaveProperty("directions");
      expect(JSON.stringify(result)).not.toContain(source.venue_address);
      expect(venueReads).toBe(0);
    });
  }

  it("keeps verified public addresses and source-based directions", async () => {
    const tool = createGetDirectionsTool({
      getEventWithVenue: async () => event,
      getVenueById: async () => {
        throw new Error("Unexpected venue fallback");
      },
    });
    expect(ensureChatEventPayload(event).venue_address).toBe(
      event.venue_address
    );
    const result = await tool.execute({ eventId: event.id }, context);
    expect(result).toMatchObject({
      success: true,
      directions: {
        address: "Private street 123, Palermo",
        eventId: event.id,
        venueId: event.venue_id,
        mapsUrl:
          "https://www.google.com/maps/dir/?api=1&destination=Source%20venue%2C%20Private%20street%20123%2C%20Palermo%2C%20Buenos%20Aires%2C%20Argentina",
      },
    });

    const transitResult = await tool.execute(
      { eventId: event.id, origin: "Estación Retiro" },
      context
    );
    expect(transitResult).toMatchObject({
      success: true,
      directions: {
        origin: "Estación Retiro",
        mapsUrl:
          "https://www.google.com/maps/dir/?api=1&origin=Estaci%C3%B3n%20Retiro%2C%20Buenos%20Aires%2C%20Argentina&destination=Source%20venue%2C%20Private%20street%20123%2C%20Palermo%2C%20Buenos%20Aires%2C%20Argentina&travelmode=transit",
      },
    });
  });

  it("attaches the internal /lugares/{slug} venuePath on get_venue_details", async () => {
    const venueTool = createGetVenueDetailsTool({
      getVenueById: async () => ({
        id: "venue-1",
        name: "El Camarín de las Musas",
        neighborhood: "Almagro",
        address: "Mario Bravo 960",
        website: "https://elcamarin.example.test",
        instagram_handle: "@elcamarin",
        parent_id: null,
        enrichment_status: "completed",
        enrichment_error: null,
        enriched_at: null,
        address_check_status: "confirmed_venue",
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      }),
      searchVenuesByName: async () => [],
    });
    const result = await venueTool.execute({ venueId: "venue-1" }, context);
    expect(result).toMatchObject({
      success: true,
      venue: {
        venueName: "El Camarín de las Musas",
        venuePath: "/lugares/el-camarin-de-las-musas",
      },
    });
  });

  it("disambiguates colliding normalized venue names against D1 and omits venuePath on lookup errors", async () => {
    const { db, dispose } = await freshD1();
    const olderId = "11111111-1111-4111-8111-111111111111";
    const newerId = "22222222-2222-4222-8222-222222222222";
    try {
      await db.batch([
        db
          .prepare(
            "INSERT INTO venues (id, name, created_at) VALUES (?, 'La Tangente', '2026-01-01T00:00:00.000Z')"
          )
          .bind(olderId),
        db
          .prepare(
            "INSERT INTO venues (id, name, created_at) VALUES (?, 'La Tángente!', '2026-02-01T00:00:00.000Z')"
          )
          .bind(newerId),
      ]);
      bindTestRequestBindings({ DB: db });
      const byId = new Map([
        [
          olderId,
          {
            id: olderId,
            name: "La Tangente",
            neighborhood: "Palermo" as const,
            address: "Honduras 5317",
            website: null,
            instagram_handle: null,
            parent_id: null,
            enrichment_status: "completed" as const,
            enrichment_error: null,
            enriched_at: null,
            address_check_status: "confirmed_venue" as const,
            created_at: "2026-01-01T00:00:00.000Z",
            updated_at: "2026-01-01T00:00:00.000Z",
          },
        ],
        [
          newerId,
          {
            id: newerId,
            name: "La Tángente!",
            neighborhood: "Almagro" as const,
            address: "Otra 123",
            website: null,
            instagram_handle: null,
            parent_id: null,
            enrichment_status: "completed" as const,
            enrichment_error: null,
            enriched_at: null,
            address_check_status: "confirmed_venue" as const,
            created_at: "2026-02-01T00:00:00.000Z",
            updated_at: "2026-02-01T00:00:00.000Z",
          },
        ],
      ]);
      const venueTool = createGetVenueDetailsTool({
        getVenueById: async (id) => {
          const found = byId.get(id);
          if (!found) throw new Error(`Missing venue ${id}`);
          return found;
        },
        searchVenuesByName: async () => [],
      });
      const olderRes = await venueTool.execute({ venueId: olderId }, context);
      const newerRes = await venueTool.execute({ venueId: newerId }, context);
      expect(olderRes).toMatchObject({
        venue: { venuePath: "/lugares/la-tangente" },
      });
      expect(newerRes).toMatchObject({
        venue: { venuePath: `/lugares/la-tangente--${newerId}` },
      });

      bindTestRequestBindings({
        DB: {
          prepare: () => ({
            all: () => Promise.reject(new Error("D1 down")),
            bind: () => ({ first: () => Promise.resolve(null) }),
          }),
          batch: () => Promise.resolve([]),
        } as unknown as typeof db,
      });
      const failedRes = await venueTool.execute({ venueId: newerId }, context);
      expect(failedRes).toMatchObject({
        venue: { venuePath: null },
      });
    } finally {
      bindTestRequestBindings(undefined);
      await dispose();
    }
  }, 60_000);
});
