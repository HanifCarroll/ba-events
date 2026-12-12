import { describe, expect, it } from "vitest";

import * as m from "#paraglide/messages.js";

import { formatPrice } from "./format-price.ts";

describe("formatPrice", () => {
  it("presents zero-priced events as free even when the source flag is inconsistent", () => {
    expect(formatPrice(0, false)).toBe(m.event_free());
  });

  it("keeps positive ARS prices numeric", () => {
    expect(formatPrice(10000, false)).toBe("$10.000 ARS");
  });

  it("localizes the label and amount for an advance price without changing other prices", () => {
    expect(formatPrice(10000, false, true, "es")).toBe("Anticipada $10.000");
    expect(formatPrice(10000, false, true, "en")).toBe("Advance $10,000");
    expect(formatPrice(10000, false, false, "en")).toBe("$10.000 ARS");
    expect(formatPrice(null, false, true)).toBe(m.event_price_tba());
    expect(formatPrice(10000, true, true)).toBe(m.event_free());
  });

  it("localizes an unknown price", () => {
    expect(formatPrice(null, false)).toBe(m.event_price_tba());
  });
});
