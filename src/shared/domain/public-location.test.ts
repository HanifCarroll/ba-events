import { describe, expect, it } from "vitest";

import { getEventUrl, resolveSiteUrl } from "#shared/lib/utils/url.ts";

import {
  isPublicLocation,
  projectPublicVenue,
  redactEventLocation,
} from "./public-location.ts";

describe("public-location", () => {
  const sample = {
    id: "evt-1",
    location_hidden: false,
    location_tba: false,
    venue_id: "venue-1",
    venue_name: "Casa Privada",
    venue_neighborhood: "Palermo",
    venue_address: "Thames 1234",
    venue_instagram_handle: "casaprivada",
  };

  it("treats only non-hidden, non-TBA locations as public", () => {
    expect(isPublicLocation(sample)).toBe(true);
    expect(isPublicLocation({ ...sample, location_hidden: true })).toBe(false);
    expect(isPublicLocation({ ...sample, location_tba: true })).toBe(false);
    expect(
      isPublicLocation({ location_hidden: true, location_tba: true })
    ).toBe(false);
  });

  it("redacts every venue field on hidden or TBA events", () => {
    expect(redactEventLocation(sample)).toBe(sample);
    for (const flags of [
      { location_hidden: true, location_tba: false },
      { location_hidden: false, location_tba: true },
    ]) {
      expect(redactEventLocation({ ...sample, ...flags })).toEqual({
        ...sample,
        ...flags,
        venue_id: null,
        venue_name: null,
        venue_neighborhood: null,
        venue_address: null,
        venue_instagram_handle: null,
      });
    }
  });

  it("projects public venues with address and omits address + nulls name/neighborhood when private", () => {
    expect(projectPublicVenue(sample)).toEqual({
      name: "Casa Privada",
      neighborhood: "Palermo",
      address: "Thames 1234",
    });
    expect(projectPublicVenue({ ...sample, location_hidden: true })).toEqual({
      name: null,
      neighborhood: null,
    });
    expect(projectPublicVenue({ ...sample, location_tba: true })).toEqual({
      name: null,
      neighborhood: null,
    });
  });

  it("encodes event URLs and preserves scheme URLs with digits", () => {
    expect(getEventUrl("abc/123?x=1")).toBe(
      "https://baeventos.com/events/abc%2F123%3Fx%3D1"
    );
    expect(resolveSiteUrl("https://cdn.example/img.webp")).toBe(
      "https://cdn.example/img.webp"
    );
    expect(resolveSiteUrl("h2c://example/path")).toBe("h2c://example/path");
    expect(resolveSiteUrl("/og-image-2026.jpg")).toBe(
      "https://baeventos.com/og-image-2026.jpg"
    );
  });
});
