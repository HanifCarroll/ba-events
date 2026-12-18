import { describe, expect, it } from "@effect/vitest";

import {
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsSearchUrl,
  ENGLISH_BARRIO_PATH_SET,
  ENGLISH_BARRIO_SLUGS,
  SITE_ORIGIN,
} from "./links.ts";

describe("shared canonical links", () => {
  it("exposes site origin and English barrio path set", () => {
    expect(SITE_ORIGIN).toBe("https://baeventos.com");
    expect(ENGLISH_BARRIO_PATH_SET.size).toBe(ENGLISH_BARRIO_SLUGS.length);
    expect(ENGLISH_BARRIO_PATH_SET.has("/en/palermo")).toBe(true);
    expect(ENGLISH_BARRIO_PATH_SET.has("/en/unknown")).toBe(false);
  });

  it("builds Google Maps search and directions URLs", () => {
    expect(
      buildGoogleMapsSearchUrl("Thames 1234, Buenos Aires, Argentina")
    ).toBe(
      "https://www.google.com/maps/search/?api=1&query=Thames%201234%2C%20Buenos%20Aires%2C%20Argentina"
    );
    expect(
      buildGoogleMapsDirectionsUrl(
        "Niceto Club, Palermo, Buenos Aires",
        "  Obelisco, Buenos Aires  "
      )
    ).toBe(
      "https://www.google.com/maps/dir/?api=1&origin=Obelisco%2C%20Buenos%20Aires&destination=Niceto%20Club%2C%20Palermo%2C%20Buenos%20Aires&travelmode=transit"
    );
    expect(
      buildGoogleMapsDirectionsUrl("Niceto Club, Palermo, Buenos Aires")
    ).toBe(
      "https://www.google.com/maps/dir/?api=1&destination=Niceto%20Club%2C%20Palermo%2C%20Buenos%20Aires"
    );
  });
});
