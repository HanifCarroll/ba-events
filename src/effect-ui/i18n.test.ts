import { describe, expect, it } from "vitest";

import {
  formatEventDateSpanForLocale,
  formatEventTimeRangeForLocale,
  getExternalActionLabelForLocale,
} from "./i18n.ts";

describe("formatEventDateSpanForLocale", () => {
  it("formats a single Buenos Aires calendar day without repeating the date", () => {
    expect(
      formatEventDateSpanForLocale("2026-12-13T17:00:00Z", null, "es")
    ).toBe("dom, 13 dic");
    expect(
      formatEventDateSpanForLocale("2026-12-13T17:00:00Z", null, "en")
    ).toBe("Sun, Dec 13");
    // 20:00 -> 23:00 BA crosses UTC midnight, still Sunday Dec 13 in Buenos Aires.
    expect(
      formatEventDateSpanForLocale(
        "2026-12-13T23:00:00Z",
        "2026-12-14T02:00:00Z",
        "es"
      )
    ).toBe("dom, 13 dic");
  });

  it("formats multi-day spans with an en-dash in both locales", () => {
    expect(
      formatEventDateSpanForLocale(
        "2026-12-13T03:00:00Z",
        "2026-12-15T23:59:00Z",
        "es"
      )
    ).toBe("dom, 13 dic – mar, 15 dic");
    expect(
      formatEventDateSpanForLocale(
        "2026-12-13T03:00:00Z",
        "2026-12-15T23:59:00Z",
        "en"
      )
    ).toBe("Sun, Dec 13 – Tue, Dec 15");
  });
});

describe("formatEventTimeRangeForLocale", () => {
  it("formats single-day timed events without duplicating the date", () => {
    expect(
      formatEventTimeRangeForLocale(
        "2026-12-13T17:00:00Z",
        null,
        false,
        false,
        "es"
      )
    ).toBe("dom, 13 dic · 14:00");
    expect(
      formatEventTimeRangeForLocale(
        "2026-12-13T17:00:00Z",
        null,
        false,
        false,
        "en"
      )
    ).toBe("Sun, Dec 13 · 2:00 PM");

    expect(
      formatEventTimeRangeForLocale(
        "2026-12-13T17:00:00Z",
        "2026-12-13T20:00:00Z",
        false,
        false,
        "es"
      )
    ).toBe("dom, 13 dic · 14:00 - 17:00");
    expect(
      formatEventTimeRangeForLocale(
        "2026-12-13T17:00:00Z",
        "2026-12-13T20:00:00Z",
        false,
        false,
        "en"
      )
    ).toBe("Sun, Dec 13 · 2:00 PM - 5:00 PM");
  });

  it("keeps same-day Buenos Aires ranges across UTC midnight as single-day", () => {
    expect(
      formatEventTimeRangeForLocale(
        "2026-12-13T23:00:00Z",
        "2026-12-14T02:00:00Z",
        false,
        false,
        "es"
      )
    ).toBe("dom, 13 dic · 20:00 - 23:00");
    expect(
      formatEventTimeRangeForLocale(
        "2026-12-13T23:00:00Z",
        "2026-12-14T02:00:00Z",
        false,
        false,
        "en"
      )
    ).toBe("Sun, Dec 13 · 8:00 PM - 11:00 PM");
  });

  it("collapses identical start and end clock times on the same day", () => {
    expect(
      formatEventTimeRangeForLocale(
        "2026-12-13T17:00:00Z",
        "2026-12-13T17:00:00Z",
        false,
        false,
        "es"
      )
    ).toBe("dom, 13 dic · 14:00");
  });

  it("formats multi-day timed ranges with start and end dates", () => {
    expect(
      formatEventTimeRangeForLocale(
        "2026-12-13T17:00:00Z",
        "2026-12-15T22:00:00Z",
        false,
        false,
        "es"
      )
    ).toBe("dom, 13 dic · 14:00 – mar, 15 dic · 19:00");
    expect(
      formatEventTimeRangeForLocale(
        "2026-12-13T17:00:00Z",
        "2026-12-15T22:00:00Z",
        false,
        false,
        "en"
      )
    ).toBe("Sun, Dec 13 · 2:00 PM – Tue, Dec 15 · 7:00 PM");
  });

  it("formats single-day and multi-day all-day events accurately", () => {
    expect(
      formatEventTimeRangeForLocale(
        "2026-12-13T03:00:00Z",
        null,
        true,
        false,
        "es"
      )
    ).toBe("dom, 13 dic · Todo el día");
    expect(
      formatEventTimeRangeForLocale(
        "2026-12-13T03:00:00Z",
        null,
        true,
        false,
        "en"
      )
    ).toBe("Sun, Dec 13 · All day");

    expect(
      formatEventTimeRangeForLocale(
        "2026-12-13T03:00:00Z",
        "2026-12-15T23:59:00Z",
        true,
        false,
        "es"
      )
    ).toBe("dom, 13 dic – mar, 15 dic");
    expect(
      formatEventTimeRangeForLocale(
        "2026-12-13T03:00:00Z",
        "2026-12-15T23:59:00Z",
        true,
        false,
        "en"
      )
    ).toBe("Sun, Dec 13 – Tue, Dec 15");
  });

  it("formats time-TBA and doors-only events across single-day and multi-day spans", () => {
    expect(
      formatEventTimeRangeForLocale(
        "2026-12-13T03:00:00Z",
        null,
        false,
        true,
        "es"
      )
    ).toBe("dom, 13 dic · Horario a confirmar");
    expect(
      formatEventTimeRangeForLocale(
        "2026-12-13T03:00:00Z",
        null,
        false,
        true,
        "en"
      )
    ).toBe("Sun, Dec 13 · Time TBA");

    expect(
      formatEventTimeRangeForLocale(
        "2026-12-13T03:00:00Z",
        "2026-12-15T23:59:00Z",
        false,
        true,
        "es"
      )
    ).toBe("dom, 13 dic – mar, 15 dic · Horario a confirmar");
    expect(
      formatEventTimeRangeForLocale(
        "2026-12-13T03:00:00Z",
        "2026-12-15T23:59:00Z",
        false,
        true,
        "en"
      )
    ).toBe("Sun, Dec 13 – Tue, Dec 15 · Time TBA");

    expect(
      formatEventTimeRangeForLocale(
        "2026-12-13T03:00:00Z",
        null,
        false,
        true,
        "es",
        "2026-12-14T00:00:00Z"
      )
    ).toBe("dom, 13 dic · Puerta 21:00");
    expect(
      formatEventTimeRangeForLocale(
        "2026-12-13T03:00:00Z",
        null,
        false,
        true,
        "en",
        "2026-12-14T00:00:00Z"
      )
    ).toBe("Sun, Dec 13 · Doors 9:00 PM");
  });

  it("clarifies paid source CTAs as tickets and info while keeping free source CTAs unchanged", () => {
    expect(
      getExternalActionLabelForLocale("source", "Instagram", "es", {
        isPaid: true,
      })
    ).toBe("Entradas e info en Instagram");
    expect(
      getExternalActionLabelForLocale("source", "Instagram", "en", {
        isPaid: true,
      })
    ).toBe("Tickets & info on Instagram");
    expect(
      getExternalActionLabelForLocale("source", "Instagram", "es", {
        isPaid: false,
      })
    ).toBe("Ver en Instagram");
    expect(
      getExternalActionLabelForLocale("source", null, "es", { isPaid: true })
    ).toBe("Entradas e info");
  });
});
