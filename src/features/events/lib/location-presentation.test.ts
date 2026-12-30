import { describe, expect, it } from "vitest";

import {
  formatDisplayVenueAddress,
  formatDisplayVenueName,
  formatStructuredVenueAddress,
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
      formatDisplayVenueAddress("Loyola, 1200, Buenos Aires, CABA, C1414")
    ).toBe("Loyola 1200");
    expect(
      formatDisplayVenueAddress("Av. San Martín 5885, CABA, Argentina")
    ).toBe("Av. San Martín 5885");
    expect(formatDisplayVenueAddress("Av. de Mayo 1370, C1085 CABA")).toBe(
      "Av. de Mayo 1370"
    );
    expect(
      formatDisplayVenueAddress(
        "Armenia 1900, C1152 Cdad. Autónoma de Buenos Aires"
      )
    ).toBe("Armenia 1900");
    expect(
      formatDisplayVenueAddress(
        "Centro Cultural, Loyola, 1200, Buenos Aires, CABA, C1414"
      )
    ).toBe("Centro Cultural, Loyola 1200");
    expect(
      formatDisplayVenueAddress("788 Loyola, 1414 Buenos Aires, Argentina")
    ).toBe("Loyola 788");
    expect(
      formatDisplayVenueAddress("Av. Corrientes 1530, Buenos Aires, 1042")
    ).toBe("Av. Corrientes 1530");
    expect(
      formatDisplayVenueAddress("1530 Av. Corrientes, 1042, Buenos Aires")
    ).toBe("Av. Corrientes 1530");
    expect(
      formatDisplayVenueAddress(
        "2155 Paraguay, ABG, Cdad. Autónoma de Buenos Aires, C1121"
      )
    ).toBe("Paraguay 2155");
  });

  it("reorders leading house numbers before numbered BA streets while preserving local order", () => {
    expect(
      formatDisplayVenueAddress(
        "201 25 de Mayo, Buenos Aires, Cdad. Autónoma de Buenos Aires, C1002"
      )
    ).toBe("25 de Mayo 201");
    expect(formatDisplayVenueAddress("345 25 de Mayo, CABA")).toBe(
      "25 de Mayo 345"
    );
    expect(formatDisplayVenueAddress("1000 9 de Julio, CABA")).toBe(
      "9 de Julio 1000"
    );
    expect(formatDisplayVenueAddress("1200 33 Orientales, CABA")).toBe(
      "33 Orientales 1200"
    );
    expect(formatDisplayVenueAddress("25 de Mayo 345, CABA")).toBe(
      "25 de Mayo 345"
    );
    expect(formatDisplayVenueAddress("9 de Julio 1000, Buenos Aires")).toBe(
      "9 de Julio 1000"
    );
    expect(formatDisplayVenueAddress("33 Orientales 1200, CABA")).toBe(
      "33 Orientales 1200"
    );
    expect(
      formatDisplayVenueAddress(
        "2488 11 de Septiembre de 1888, Buenos Aires, Cdad. Autónoma de Buenos Aires, C1428"
      )
    ).toBe("11 de Septiembre de 1888 2488");
    expect(formatDisplayVenueAddress("11 de Septiembre de 1888 2488")).toBe(
      "11 de Septiembre de 1888 2488"
    );
    expect(formatDisplayVenueAddress("25 de Mayo, 1200, CABA")).toBe(
      "25 de Mayo 1200"
    );
    expect(formatDisplayVenueAddress("9 de Julio, 1000, CABA")).toBe(
      "9 de Julio 1000"
    );
    expect(formatDisplayVenueAddress("33 Orientales, 1200, CABA")).toBe(
      "33 Orientales 1200"
    );
    expect(formatDisplayVenueAddress("3 de Febrero, 1234, CABA")).toBe(
      "3 de Febrero 1234"
    );
    expect(
      formatDisplayVenueAddress("11 de Septiembre de 1888, 2488, Buenos Aires")
    ).toBe("11 de Septiembre de 1888 2488");
    expect(
      formatDisplayVenueAddress(
        "Calle 11 de Septiembre de 1888, 2488, Buenos Aires"
      )
    ).toBe("Calle 11 de Septiembre de 1888 2488");
    expect(formatDisplayVenueAddress("Av. Santa Fe y Callao")).toBe(
      "Av. Santa Fe y Callao"
    );
    expect(formatDisplayVenueAddress("Fitz Roy 1245")).toBe("Fitz Roy 1245");
  });

  it("returns null for blank addresses", () => {
    expect(formatDisplayVenueAddress(null)).toBeNull();
    expect(formatDisplayVenueAddress("   ")).toBeNull();
  });
});

describe("formatDisplayVenueName", () => {
  it("formats raw Google addresses stored as venue names while leaving ordinary names alone", () => {
    expect(
      formatDisplayVenueName(
        "788 Loyola, Buenos Aires, CABA, C1414",
        "788 Loyola, Buenos Aires, CABA, C1414"
      )
    ).toBe("Loyola 788");
    expect(
      formatDisplayVenueName("788 Loyola, Buenos Aires, CABA, C1414")
    ).toBe("Loyola 788");
    expect(
      formatDisplayVenueName(
        "788 Loyola",
        "788 Loyola, Buenos Aires, CABA, C1414"
      )
    ).toBe("Loyola 788");
    expect(
      formatDisplayVenueName("788 Loyola", "788 Loyola, Buenos Aires, 1414")
    ).toBe("Loyola 788");
    expect(
      formatDisplayVenueName(
        "788 Loyola, Buenos Aires, 1414",
        "788 Loyola, Buenos Aires, 1414"
      )
    ).toBe("Loyola 788");
    expect(
      formatDisplayVenueName(
        "Bar de Fondo Cultural",
        "1200 Julián Álvarez, Buenos Aires, Cdad. Autónoma de Buenos Aires, C1414"
      )
    ).toBe("Bar de Fondo Cultural");
    expect(formatDisplayVenueName("5 a La Cara", "5 a La Cara")).toBe(
      "5 a La Cara"
    );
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
    expect(
      getDistinctVenueAddress(
        "788 Loyola, Buenos Aires, CABA, C1414",
        "788 Loyola, Buenos Aires, CABA, C1414"
      )
    ).toBeNull();
    expect(getDistinctVenueAddress("5 a La Cara", "5 a La Cara")).toBeNull();
  });

  it("preserves structured-data streetAddress when name equals address without fabricating reordered titles", () => {
    expect(
      formatStructuredVenueAddress("Manuel Castro 1861", "Manuel Castro 1861")
    ).toBe("Manuel Castro 1861");
    expect(
      formatStructuredVenueAddress(
        "788 Loyola",
        "788 Loyola, Buenos Aires, CABA, C1414"
      )
    ).toBe("Loyola 788");
    expect(
      formatStructuredVenueAddress(
        "788 Loyola, Buenos Aires, 1414",
        "788 Loyola, Buenos Aires, 1414"
      )
    ).toBe("Loyola 788");
    expect(
      getDistinctVenueAddress("788 Loyola", "788 Loyola, Buenos Aires, 1414")
    ).toBeNull();
    expect(formatStructuredVenueAddress("5 a La Cara", "5 a La Cara")).toBe(
      "5 a La Cara"
    );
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
