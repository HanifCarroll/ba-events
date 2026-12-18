import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";

import { EMPTY_FACETS } from "#shared/lib/search-facets.ts";
import type { EventWithVenue } from "#shared/lib/types.ts";

import {
  MAX_REPORT_NOTE_LENGTH,
  PUBLIC_MCP_TOOL_BY_NAME,
  PUBLIC_MCP_TOOLS,
  PublicRichEventSchema,
  PublicSearchInputSchema,
  ReportEventIssueBodySchema,
  buildEventNextActions,
  buildSearchNextActions,
  toPublicRichEvent,
} from "./public-catalog.ts";
import { DisplayNameSchema } from "./user.ts";
import { createVenueSchema } from "./venue.ts";

const sampleEvent: EventWithVenue = {
  id: "evt-1",
  name: "Noche de Jazz",
  description_es: "Descripción",
  description_en: null,
  description_display_es: null,
  description_display_en: null,
  description_summary_es: null,
  description_summary_en: null,
  starts_at: "2027-01-10T23:00:00.000Z",
  ends_at: null,
  doors_at: null,
  is_all_day: false,
  time_tba: false,
  venue_id: "venue-1",
  venue_name: "Casa Privada",
  venue_neighborhood: "Palermo",
  venue_address: "Thames 1234",
  venue_instagram_handle: "casaprivada",
  categories: ["music"],
  event_kind: "music",
  price: 15000,
  is_free: false,
  min_age: null,
  image_url: "https://baeventos.com/img.jpg",
  image_width: 800,
  image_height: 800,
  link: "https://example.test/event",
  ticket_url: null,
  source: "instagram",
  external_id: "ig-secret-123",
  status: "scheduled",
  location_hidden: true,
  location_tba: false,
  description_unavailable: false,
  enrichment_status: "completed",
  enrichment_error: "internal trace",
  enriched_at: "2027-01-01T00:00:00.000Z",
  created_at: "2027-01-01T00:00:00.000Z",
  updated_at: "2027-01-01T00:00:00.000Z",
  facets: EMPTY_FACETS,
};

describe("shared public contracts", () => {
  it("strips internal columns and redacts private venue fields in toPublicRichEvent", () => {
    const projected = toPublicRichEvent(sampleEvent);
    const decoded = Schema.decodeSync(PublicRichEventSchema)(projected);

    expect(decoded.venue_id).toBeNull();
    expect(decoded.venue_name).toBeNull();
    expect(decoded.venue_neighborhood).toBeNull();
    expect(decoded.venue_address).toBeNull();
    expect(decoded.venue_instagram_handle).toBeNull();
    expect("external_id" in projected).toBe(false);
    expect("enrichment_status" in projected).toBe(false);
    expect("enrichment_error" in projected).toBe(false);
    expect("enriched_at" in projected).toBe(false);
    expect("facets" in projected).toBe(false);
  });

  it("normalizes venue Instagram handles through createVenueSchema", () => {
    const parsed = Schema.decodeSync(createVenueSchema)({
      name: "Centro Cultural",
      neighborhood: "Palermo",
      address: "Thames 1234",
      website: "",
      instagram_handle: "https://instagram.com/Centro_Cultural/",
    });
    expect(parsed.instagram_handle).toBe("centro_cultural");
    expect(parsed.website).toBeNull();
  });

  it("enforces unified 1..80 trimmed display name bounds, issue report limits, and canonical MCP tools", () => {
    expect(Schema.decodeResult(DisplayNameSchema)("A".repeat(80))._tag).toBe(
      "Success"
    );
    expect(Schema.decodeResult(DisplayNameSchema)("   ")._tag).toBe("Failure");
    expect(Schema.decodeResult(DisplayNameSchema)("  Ana  ")).toEqual(
      Schema.decodeResult(DisplayNameSchema)("Ana")
    );
    expect(Schema.decodeResult(DisplayNameSchema)("A".repeat(81))._tag).toBe(
      "Failure"
    );

    expect(
      Schema.decodeResult(ReportEventIssueBodySchema)({
        issueType: "canceled",
        note: "a".repeat(MAX_REPORT_NOTE_LENGTH),
        website: "b".repeat(200),
      })._tag
    ).toBe("Success");
    expect(
      Schema.decodeResult(ReportEventIssueBodySchema)({
        issueType: "canceled",
        note: "a".repeat(MAX_REPORT_NOTE_LENGTH + 1),
      })._tag
    ).toBe("Failure");
    expect(
      Schema.decodeResult(ReportEventIssueBodySchema)({
        issueType: "canceled",
        website: "b".repeat(201),
      })._tag
    ).toBe("Failure");

    const nextActions = [
      ...buildSearchNextActions({}, []),
      ...buildEventNextActions(null),
    ];
    for (const action of nextActions) {
      if (action.tool === "search_events") {
        expect(
          Schema.decodeUnknownResult(PublicSearchInputSchema)(action.arguments)
            ._tag
        ).toBe("Success");
      }
    }

    expect(PUBLIC_MCP_TOOL_BY_NAME.search_events).toBe(PUBLIC_MCP_TOOLS[0]);
    expect(PUBLIC_MCP_TOOL_BY_NAME.get_event).toBe(PUBLIC_MCP_TOOLS[1]);
    expect(PUBLIC_MCP_TOOL_BY_NAME.send_feedback).toBe(PUBLIC_MCP_TOOLS[2]);
  });
});
