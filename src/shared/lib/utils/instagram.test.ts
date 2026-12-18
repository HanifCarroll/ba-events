import { describe, expect, it } from "vitest";

import { normalizeInstagramHandle, venueInstagramUrl } from "./instagram.ts";

describe("Instagram handle and URL normalization", () => {
  it("normalizes handles and profile URLs to lowercase without @", () => {
    expect(normalizeInstagramHandle("@SalaUno")).toBe("salauno");
    expect(normalizeInstagramHandle("  @@cc.konex_ok  ")).toBe("cc.konex_ok");
    expect(
      normalizeInstagramHandle("https://www.instagram.com/NicetoClub/?hl=es")
    ).toBe("nicetoclub");
    expect(normalizeInstagramHandle("instagram.com/LaTangente/")).toBe(
      "latangente"
    );
    expect(normalizeInstagramHandle("m.instagr.am/teatro_vorterix")).toBe(
      "teatro_vorterix"
    );
  });

  it("rejects reserved paths, post/reel URLs, non-Instagram URLs, and invalid syntax", () => {
    expect(normalizeInstagramHandle("reel")).toBeNull();
    expect(normalizeInstagramHandle("explore")).toBeNull();
    expect(
      normalizeInstagramHandle("https://www.instagram.com/p/C1234567890/")
    ).toBeNull();
    expect(
      normalizeInstagramHandle("https://www.instagram.com/reel/C1234567890/")
    ).toBeNull();
    expect(
      normalizeInstagramHandle("https://example.com/not-instagram")
    ).toBeNull();
    expect(normalizeInstagramHandle("bad..handle")).toBeNull();
    expect(normalizeInstagramHandle(".leading")).toBeNull();
    expect(normalizeInstagramHandle("trailing.")).toBeNull();
    expect(normalizeInstagramHandle("a".repeat(31))).toBeNull();
    expect(normalizeInstagramHandle("   ")).toBeNull();
    expect(normalizeInstagramHandle(null)).toBeNull();
  });

  it("builds canonical Instagram profile URLs only for valid handles", () => {
    expect(venueInstagramUrl("@SalaUno")).toBe(
      "https://www.instagram.com/salauno/"
    );
    expect(venueInstagramUrl("https://instagram.com/NicetoClub")).toBe(
      "https://www.instagram.com/nicetoclub/"
    );
    expect(
      venueInstagramUrl("https://instagram.com/p/C1234567890/")
    ).toBeNull();
    expect(venueInstagramUrl("https://example.com/venue")).toBeNull();
    expect(venueInstagramUrl("bad..handle")).toBeNull();
  });
});
