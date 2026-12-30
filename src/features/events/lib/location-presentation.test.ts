import { describe, expect, it } from "vitest";

import {
  formatDisplayVenueAddress,
  getDistinctVenueAddress,
} from "./location-presentation.ts";

describe("formatDisplayVenueAddress", () => {
  it("strips Buenos Aires city/postal suffixes and reorders leading house numbers", () => {
    expect(
      formatDisplayVenueAddress(
        "1200 Julián Álvarez, Buenos Aires, Cdad. Autónoma de Buenos Aires, C1414"
      )
    ).toBe("Julián Álvarez 1200");
    expect(
      formatDisplayVenueAddress("788 Loyola, Buenos Aires, CABA, C1414")
    ).toBe("Loyola 788");
    expect(
      formatDisplayVenueAddress("Av. San Martín 5885, CABA, Argentina")
    ).toBe("Av. San Martín 5885");
  });

  it("preserves numbered Buenos Aires street names and standard local addresses", () => {
    expect(formatDisplayVenueAddress("25 de Mayo 345, CABA")).toBe(
      "25 de Mayo 345"
    );
    expect(formatDisplayVenueAddress("9 de Julio 1000, Buenos Aires")).toBe(
      "9 de Julio 1000"
    );
    expect(formatDisplayVenueAddress("33 Orientales 1200, CABA")).toBe(
      "33 Orientales 1200"
    );
    expect(formatDisplayVenueAddress("Fitz Roy 1245")).toBe("Fitz Roy 1245");
  });

  it("returns null for blank addresses", () => {
    expect(formatDisplayVenueAddress(null)).toBeNull();
    expect(formatDisplayVenueAddress("   ")).toBeNull();
  });
});

describe("getDistinctVenueAddress", () => {
  it("hides an address that duplicates the venue name", () => {
    expect(
      getDistinctVenueAddress("Av. Paseo Colón 1380", "Av Paseo Colon 1380")
    ).toBeNull();
    expect(
      getDistinctVenueAddress(
        "Julián Álvarez 1200",
        "1200 Julián Álvarez, Buenos Aires, CABA"
      )
    ).toBeNull();
  });

  it("keeps a distinct street address formatted for local display", () => {
    expect(
      getDistinctVenueAddress("Niceto Club", "Av. Cnel. Niceto Vega 5510")
    ).toBe("Av. Cnel. Niceto Vega 5510");
    expect(
      getDistinctVenueAddress(
        "Bar de Fondo Cultural",
        "1200 Julián Álvarez, Buenos Aires, Cdad. Autónoma de Buenos Aires, C1414"
      )
    ).toBe("Julián Álvarez 1200");
  });

  it("keeps an address when the venue name is missing", () => {
    expect(getDistinctVenueAddress(null, "Av. Corrientes 1234")).toBe(
      "Av. Corrientes 1234"
    );
  });
});
