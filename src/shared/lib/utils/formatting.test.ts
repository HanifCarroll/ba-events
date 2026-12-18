import { describe, expect, it } from "vitest";

import { formatEventTimeRangeForLocale } from "#effect-ui/i18n.ts";

import { formatTime } from "./formatting.ts";

describe("event time formatting", () => {
  it("formats standalone wall-clock time in Buenos Aires", () => {
    expect(formatTime("2026-08-16T19:00:00.000Z", "en")).toBe("4:00 PM");
    expect(formatTime("2026-08-16T07:00:00.000Z", "es")).toBe("4:00");
  });

  it("shows the end date when an event crosses a Buenos Aires calendar day", () => {
    const formatted = formatEventTimeRangeForLocale(
      "2026-10-17T03:00:00Z",
      "2026-10-18T09:00:00Z",
      false,
      false,
      "en"
    );
    expect(formatted).toBe("Sat, Oct 17 · 12:00 AM – Sun, Oct 18 · 6:00 AM");
  });

  it("keeps a time-only end across UTC midnight within the same Buenos Aires day", () => {
    const formatted = formatEventTimeRangeForLocale(
      "2026-10-17T22:00:00Z",
      "2026-10-18T01:00:00Z",
      false,
      false,
      "en"
    );
    expect(formatted).toBe("Sat, Oct 17 · 7:00 PM - 10:00 PM");
  });

  it("does not pad event hours with a leading zero in English or Spanish", () => {
    expect(
      formatEventTimeRangeForLocale(
        "2026-08-16T19:00:00.000Z",
        "2026-08-16T23:00:00.000Z",
        false,
        false,
        "en"
      )
    ).toBe("Sun, Aug 16 · 4:00 PM - 8:00 PM");

    expect(
      formatEventTimeRangeForLocale(
        "2026-08-16T07:00:00.000Z",
        "2026-08-16T09:00:00.000Z",
        false,
        false,
        "es"
      )
    ).toBe("dom, 16 ago · 4:00 - 6:00");
  });
});
