import { describe, expect, it } from "vitest";

import type { StoredVenueProfile } from "#shared/lib/background/types.ts";

import {
  formatVenueProfileChips,
  toPublicVenueProfile,
} from "./venue-profile-card.ts";

function storedProfile(
  overrides: Partial<StoredVenueProfile> = {}
): StoredVenueProfile {
  return {
    venueId: "ven-niceto",
    status: "completed",
    summaryEs:
      "Club de música en vivo y cultura nocturna emblemático de Palermo.",
    summaryEn: "Landmark live-music and nightlife venue in Palermo.",
    spaceType: "music_venue",
    logistics: {
      seating: "standing",
      hasBarOrFood: true,
      indoorOutdoor: "indoor",
      vibeTags: ["iconic", "emblemático", "palermo", "nocturno", "elegante"],
    },
    sources: [
      {
        title: "Niceto Club",
        domain: "nicetoclub.com",
        url: "https://nicetoclub.com/",
      },
      {
        title: "Wikipedia",
        domain: "es.wikipedia.org",
        url: "https://es.wikipedia.org/wiki/Niceto_Club",
      },
      {
        title: "Duplicate",
        domain: "nicetoclub.com",
        url: "https://nicetoclub.com/agenda",
      },
    ],
    enrichmentVersion: "vp-v3",
    enrichedAt: "2026-12-09T00:00:00.000Z",
    expiresAt: "2027-03-09T00:00:00.000Z",
    updatedAt: "2026-12-09T00:00:00.000Z",
    ...overrides,
  };
}

describe("venue-profile-card presenter", () => {
  it("filters out incomplete or empty venue profiles", () => {
    expect(toPublicVenueProfile(null)).toBeNull();
    expect(
      toPublicVenueProfile(storedProfile({ status: "no_match" }))
    ).toBeNull();
    expect(
      toPublicVenueProfile(storedProfile({ summaryEs: null, summaryEn: null }))
    ).toBeNull();
  });

  it("localizes space-type/canonical vibes, deduplicates legacy synonyms, and drops unrecognized tags", () => {
    const profile = toPublicVenueProfile(storedProfile());
    expect(profile).not.toBeNull();
    expect(profile?.sources.map((s) => s.domain)).toEqual([
      "nicetoclub.com",
      "es.wikipedia.org",
    ]);
    expect(profile?.logistics.vibeTags).toEqual(["iconic", "nightlife"]);

    expect(formatVenueProfileChips(profile!, "es")).toEqual([
      "Club de música",
      "De pie",
      "Bar y comida",
      "Emblemático",
      "Nocturno",
    ]);
    expect(formatVenueProfileChips(profile!, "en")).toEqual([
      "Live music venue",
      "Standing room",
      "Bar & food",
      "Iconic",
      "Nightlife",
    ]);
  });
});
