import { describe, expect, it } from "vitest";

import { parseMeetupDate } from "./date-parser.ts";

describe("parseMeetupDate", () => {
  it("converts ART dates using Buenos Aires time (UTC-3)", () => {
    expect(parseMeetupDate("Mon, Jan 15, 2018 · 7:00 PM ART")).toBe(
      "2018-01-15T22:00:00.000Z"
    );
  });

  it("converts historical January BRT dates using America/Sao_Paulo (UTC-2 DST) instead of Buenos Aires time", () => {
    expect(parseMeetupDate("Mon, Jan 15, 2018 · 7:00 PM BRT")).toBe(
      "2018-01-15T21:00:00.000Z"
    );
  });
});
