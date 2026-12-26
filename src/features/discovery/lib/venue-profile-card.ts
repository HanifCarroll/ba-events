/**
 * Public presenter & sanitizer for reusable venue profiles rendered on `/lugares/[slug]`.
 */

import { getSurfaceCopy } from "#shared/copy/index.ts";
import { normalizeForMatch } from "#shared/lib/background/http.ts";
import {
  localizeVibeTag,
  normalizeVibeTags,
  sanitizePublicSources,
  type PublicBackgroundSource,
} from "#shared/lib/background/tag-labels.ts";
import type {
  StoredVenueProfile,
  VenueSpaceType,
} from "#shared/lib/background/types.ts";

export interface PublicVenueProfile {
  summaryEs: string | null;
  summaryEn: string | null;
  spaceType: VenueSpaceType | null;
  logistics: {
    seating?: "seated" | "standing" | "mixed";
    hasBarOrFood?: boolean;
    indoorOutdoor?: "indoor" | "outdoor" | "both";
    vibeTags: string[];
  };
  sources: PublicBackgroundSource[];
}

const EXCLUDED_PUBLIC_VENUE_SOURCE_DOMAINS = [
  "instagram.com",
  "facebook.com",
  "tiktok.com",
  "x.com",
  "twitter.com",
  "google.com",
  "google.com.ar",
] as const;

export function toPublicVenueProfile(
  profile: StoredVenueProfile | null
): PublicVenueProfile | null {
  if (!profile || profile.status !== "completed") return null;
  const summaryEs = profile.summaryEs?.trim() || null;
  const summaryEn = profile.summaryEn?.trim() || null;
  if (!summaryEs && !summaryEn) return null;

  const cleanTags = normalizeVibeTags(profile.logistics.vibeTags, 4);

  return {
    summaryEs,
    summaryEn,
    spaceType: profile.spaceType,
    logistics: {
      ...(profile.logistics.seating
        ? { seating: profile.logistics.seating }
        : {}),
      ...(typeof profile.logistics.hasBarOrFood === "boolean"
        ? { hasBarOrFood: profile.logistics.hasBarOrFood }
        : {}),
      ...(profile.logistics.indoorOutdoor
        ? { indoorOutdoor: profile.logistics.indoorOutdoor }
        : {}),
      vibeTags: cleanTags,
    },
    sources: sanitizePublicSources(profile.sources, {
      max: 3,
      excludedDomains: EXCLUDED_PUBLIC_VENUE_SOURCE_DOMAINS,
    }),
  };
}

export function formatVenueProfileChips(
  profile: PublicVenueProfile,
  locale: "es" | "en"
): string[] {
  const chips: string[] = [];
  const seen = new Set<string>();
  const push = (label: string | null) => {
    if (!label) return;
    const key = normalizeForMatch(label);
    if (!key || seen.has(key) || chips.length >= 6) return;
    seen.add(key);
    chips.push(label);
  };

  const copy = getSurfaceCopy(locale).discovery.venueProfile;
  if (profile.spaceType && profile.spaceType !== "other") {
    push(copy.spaceTypes[profile.spaceType]);
  }
  if (profile.logistics.seating) {
    push(copy.seating[profile.logistics.seating]);
  }
  if (profile.logistics.hasBarOrFood) {
    push(copy.barAndFood);
  }
  if (profile.logistics.indoorOutdoor === "outdoor") {
    push(copy.vibeTags.outdoor);
  } else if (profile.logistics.indoorOutdoor === "both") {
    push(copy.indoorAndOutdoor);
  }
  for (const tag of profile.logistics.vibeTags) {
    push(localizeVibeTag(tag, locale));
  }

  return chips;
}
