import { describe, expect, it } from "vitest";

import {
  formatCategoryLabelForLocale,
  formatEventKindForLocale,
} from "#effect-ui/i18n.ts";
import { EMPTY_FACETS } from "#shared/lib/search-facets.ts";
import type { EventWithVenue } from "#shared/lib/types.ts";

import { buildEventJsonLd, buildEventSummary } from "./event-summary.ts";

function makeEvent(overrides: Partial<EventWithVenue> = {}): EventWithVenue {
  return {
    id: "evt-1",
    name: "Jazz Night at Sala Nube",
    description_es: null,
    description_en: null,
    description_display_es: null,
    description_display_en: null,
    description_summary_es: "Noche de jazz íntima en Palermo.",
    description_summary_en: "Intimate jazz night in Palermo.",
    starts_at: "2026-08-15T19:00:00-03:00",
    ends_at: null,
    is_all_day: false,
    time_tba: false,
    venue_id: "venue-1",
    categories: ["music"],
    price: null,
    is_free: true,
    min_age: null,
    image_url: null,
    link: "https://example.com/jazz",
    ticket_url: "https://example.com/jazz",
    source: "meetup",
    external_id: null,
    status: "scheduled",
    location_hidden: false,
    location_tba: false,
    description_unavailable: false,
    enrichment_status: "completed",
    enrichment_error: null,
    enriched_at: null,
    facets: EMPTY_FACETS,
    created_at: "2026-08-01T00:00:00Z",
    updated_at: "2026-08-01T00:00:00Z",
    venue_name: "Sala Nube",
    venue_neighborhood: "Palermo",
    venue_address: "Calle Falsa 123",
    ...overrides,
  };
}

describe("formatCategoryLabelForLocale", () => {
  it("localizes known categories and title-cases unknown slugs", () => {
    expect(formatCategoryLabelForLocale("music", "en")).toBe("Music");
    expect(formatCategoryLabelForLocale("music", "es")).toBe("Música");
    expect(formatCategoryLabelForLocale("arts", "es")).toBe("Arte y cultura");
    expect(formatCategoryLabelForLocale("arts", "en")).toBe("Arts");
    expect(formatCategoryLabelForLocale("live-music", "en")).toBe("Live Music");
    expect(formatCategoryLabelForLocale("ba_tourism", "en")).toBe("Ba Tourism");
  });
});

describe("formatEventKindForLocale", () => {
  it("returns localized labels for structured event kinds", () => {
    expect(formatEventKindForLocale("theater", "es")).toBe("Teatro");
    expect(formatEventKindForLocale("theater", "en")).toBe("Theater");
    expect(formatEventKindForLocale("workshop", "es")).toBe("Taller");
    expect(formatEventKindForLocale("workshop", "en")).toBe("Workshop");
    expect(formatEventKindForLocale("music", "es")).toBe("Música");
    expect(formatEventKindForLocale("exhibition", "es")).toBe("Muestra");
  });
});

describe("buildEventSummary", () => {
  it("uses the locale-aware summary when present", () => {
    expect(buildEventSummary(makeEvent(), "en")).toBe(
      "Intimate jazz night in Palermo."
    );
    expect(buildEventSummary(makeEvent(), "es")).toBe(
      "Noche de jazz íntima en Palermo."
    );
  });

  it("falls back to the neighborhood then to the city", () => {
    const noSummary = makeEvent({
      description_summary_en: null,
      description_summary_es: null,
    });
    expect(buildEventSummary(noSummary, "en")).toBe("Event in Palermo");

    const noNeighborhood = makeEvent({
      description_summary_en: null,
      description_summary_es: null,
      venue_neighborhood: null,
    });
    expect(buildEventSummary(noNeighborhood, "en")).toBe(
      "Event in Buenos Aires"
    );
    expect(buildEventSummary(noSummary, "es")).toBe("Evento en Palermo");
    expect(buildEventSummary(noNeighborhood, "es")).toBe(
      "Evento en Buenos Aires"
    );
  });

  it("prefers requested-language text and falls back to localized place before opposite-language text", () => {
    const englishOnly = makeEvent({
      description_summary_es: null,
      description_display_es: null,
      description_es: null,
      description_summary_en: "English-only summary.",
    });
    expect(buildEventSummary(englishOnly, "es")).toBe("Evento en Palermo");
    expect(buildEventSummary(englishOnly, "en")).toBe("English-only summary.");

    const spanishOnly = makeEvent({
      description_summary_en: null,
      description_display_en: null,
      description_en: null,
      description_summary_es: "Resumen en castellano.",
    });
    expect(buildEventSummary(spanishOnly, "en")).toBe("Event in Palermo");
    expect(buildEventSummary(spanishOnly, "es")).toBe("Resumen en castellano.");

    const spanishDisplayWithEnglishSummary = makeEvent({
      description_summary_es: null,
      description_display_es: "Texto en castellano para la sala.",
      description_summary_en: "English summary.",
    });
    expect(buildEventSummary(spanishDisplayWithEnglishSummary, "es")).toBe(
      "Texto en castellano para la sala."
    );
  });

  it("truncates to 160 characters", () => {
    const long = "a".repeat(300);
    const summary = buildEventSummary(
      makeEvent({ description_summary_en: long, description_summary_es: null }),
      "en"
    );
    expect(summary.length).toBeLessThanOrEqual(160);
    expect(summary.endsWith("...")).toBe(true);
  });
});

const jsonLdFor = (overrides: Partial<EventWithVenue> = {}) =>
  buildEventJsonLd(
    makeEvent(overrides),
    "https://baeventos.com/events/evt-1",
    "https://baeventos.com/flyer.jpg"
  );

describe("buildEventJsonLd", () => {
  it("emits only known details, including the recorded end, location, and ticket price", () => {
    const jsonLd = jsonLdFor({
      ends_at: "2026-08-15T21:00:00-03:00",
      is_free: false,
      price: 9000,
    });
    expect(JSON.parse(JSON.stringify(jsonLd))).toEqual({
      "@context": "https://schema.org",
      "@type": "Event",
      name: "Jazz Night at Sala Nube",
      description: "Intimate jazz night in Palermo.",
      url: "https://baeventos.com/events/evt-1",
      image: "https://baeventos.com/flyer.jpg",
      startDate: "2026-08-15T19:00:00-03:00",
      endDate: "2026-08-15T21:00:00-03:00",
      eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
      eventStatus: "https://schema.org/EventScheduled",
      location: {
        "@type": "Place",
        name: "Sala Nube",
        address: {
          "@type": "PostalAddress",
          addressLocality: "Buenos Aires",
          addressCountry: "AR",
          streetAddress: "Calle Falsa 123",
        },
      },
      offers: {
        "@type": "Offer",
        url: "https://example.com/jazz",
        price: 9000,
        priceCurrency: "ARS",
      },
    });
  });

  it("does not invent an end time or price", () => {
    const jsonLd = jsonLdFor({ is_free: false });
    expect(jsonLd.endDate).toBeUndefined();
    expect(jsonLd.offers).toStrictEqual({
      "@type": "Offer",
      url: "https://example.com/jazz",
    });
  });

  it("does not infer ticket availability from a scheduled event status", () => {
    const jsonLd = jsonLdFor({
      description_es: "Entradas agotadas.",
      is_free: false,
      price: 9000,
    });
    expect(jsonLd.offers).toBeDefined();
    expect(jsonLd.offers).not.toHaveProperty("availability");
  });

  it.each([{ time_tba: true }, { is_all_day: true }])(
    "uses Buenos Aires dates and omits an unknown end for %j",
    (flags) => {
      const fields = { ...flags, starts_at: "2026-08-16T01:00:00Z" };
      const jsonLd = jsonLdFor(fields);
      expect(jsonLd.startDate).toBe("2026-08-15");
      expect(JSON.parse(JSON.stringify(jsonLd))).not.toHaveProperty("endDate");
      expect(
        jsonLdFor({ ...fields, ends_at: "2026-08-17T01:00:00Z" }).endDate
      ).toBe("2026-08-16");
    }
  );

  it.each([
    { basis: "the free flag", price: null, is_free: true, expectedPrice: 0 },
    { basis: "a zero price", price: 0, is_free: false, expectedPrice: 0 },
    { basis: "a paid price", price: 9000, is_free: false, expectedPrice: 9000 },
  ])(
    "keeps the price without a ticket link when admission is known from $basis",
    ({ price, is_free, expectedPrice }) => {
      const jsonLd = jsonLdFor({
        price,
        is_free,
        ticket_url: null,
        offers_valid_from: "2026-08-12T19:00:00.000Z",
      });
      expect(jsonLd.url).toBe("https://baeventos.com/events/evt-1");
      expect(jsonLd.isAccessibleForFree).toBe(
        expectedPrice === 0 ? true : undefined
      );
      expect(jsonLd.offers).toStrictEqual({
        "@type": "Offer",
        price: expectedPrice,
        priceCurrency: "ARS",
      });
    }
  );

  it("omits an offer when admission is unknown and there is no usable ticket link", () => {
    const jsonLd = jsonLdFor({ is_free: false, ticket_url: "  " });
    expect(jsonLd.isAccessibleForFree).toBeUndefined();
    expect(jsonLd.offers).toBeUndefined();
  });

  it("does not use the BA Tourism info page as a ticket link", () => {
    const jsonLd = jsonLdFor({ source: "ba-tourism" });
    expect(jsonLd.offers).toStrictEqual({
      "@type": "Offer",
      price: 0,
      priceCurrency: "ARS",
    });
    expect(
      jsonLdFor({ source: "ba-tourism", is_free: false }).offers
    ).toBeUndefined();
  });

  it("uses credited organizer, performers, sale date, and doors without inventing a start", () => {
    const facts = {
      description_es: "Solista Ana Nube, acompañada por Trío Sol.",
      organizer_name: "Asociación Sur",
      organizer_url: "https://asociacion.example/",
      performers: [
        { name: "Ana Nube" },
        { name: "Trío Sol", url: "https://trio.example/" },
      ],
      offers_valid_from: "2026-08-12T19:00:00.000Z",
      doors_at: "2026-08-16T03:30:00.000Z",
      time_tba: true,
      location_hidden: true,
    };
    const jsonLd = jsonLdFor(facts);
    expect(jsonLd).toMatchObject({
      startDate: "2026-08-15",
      doorTime: facts.doors_at,
      organizer: {
        "@type": "Organization",
        name: facts.organizer_name,
        url: facts.organizer_url,
      },
      performer: [
        { "@type": "Person", name: "Ana Nube" },
        { "@type": "PerformingGroup", ...facts.performers[1] },
      ],
      offers: { validFrom: facts.offers_valid_from },
    });
    expect(jsonLdFor({ ...facts, ticket_url: null }).offers).toStrictEqual({
      "@type": "Offer",
      price: 0,
      priceCurrency: "ARS",
    });
    expect(jsonLdFor().offers).not.toHaveProperty("validFrom");
    expect(jsonLdFor()).not.toHaveProperty("doorTime");
  });

  it("preserves explicit hours on Luma events spanning multiple days", () => {
    const start = "2026-08-15T03:00:00.000Z",
      end = "2026-08-16T17:30:00.000Z";
    expect(
      jsonLdFor({
        source: "luma",
        is_all_day: true,
        starts_at: start,
        ends_at: end,
      })
    ).toMatchObject({ startDate: start, endDate: end });
  });

  it("keeps the ticket URL without claiming a contribution is free or fixed-price", () => {
    const admission = {
      description_es: "Entrada a la go\u0301rra.",
      is_free: true,
      price: 0,
    };
    const jsonLd = jsonLdFor(admission);
    expect(jsonLd.isAccessibleForFree).toBeUndefined();
    expect(jsonLd.offers).toStrictEqual({
      "@type": "Offer",
      url: "https://example.com/jazz",
    });
    expect(
      jsonLdFor({ ...admission, ticket_url: null }).offers
    ).toBeUndefined();
  });

  it("omits a hidden, unconfirmed, or absent venue from location markup", () => {
    for (const fields of [
      { location_hidden: true },
      { location_tba: true },
      { venue_id: null, venue_name: null, venue_address: null },
    ]) {
      const location = JSON.stringify(jsonLdFor(fields).location);
      expect(location).not.toContain('"name":');
      expect(location).not.toContain('"streetAddress":');
    }
  });

  it("preserves the original date and location when an event is canceled or postponed", () => {
    for (const [status, schemaStatus] of [
      ["canceled", "EventCancelled"],
      ["postponed", "EventPostponed"],
    ] as const) {
      const jsonLd = jsonLdFor({ status });
      expect(jsonLd.eventStatus).toBe(`https://schema.org/${schemaStatus}`);
      expect(jsonLd.startDate).toBe(jsonLdFor().startDate);
      expect(jsonLd.location).toEqual(jsonLdFor().location);
    }
  });

  it("includes an offer for a postponed event", () => {
    expect(jsonLdFor({ status: "postponed" }).offers).toStrictEqual({
      "@type": "Offer",
      url: "https://example.com/jazz",
      price: 0,
      priceCurrency: "ARS",
    });
  });

  it.each(["past", "canceled", "pending_review"] as const)(
    "omits offers for %s events",
    (status) => {
      expect(
        JSON.parse(
          JSON.stringify(jsonLdFor({ status, price: 9000, is_free: false }))
        )
      ).not.toHaveProperty("offers");
    }
  );

  it("localizes description when Spanish locale is passed", () => {
    const jsonLd = buildEventJsonLd(
      makeEvent(),
      "https://baeventos.com/events/evt-1",
      "https://baeventos.com/flyer.jpg",
      "es"
    );
    expect(jsonLd.description).toBe("Noche de jazz íntima en Palermo.");
  });
});
