import { describe, expect, it } from "vitest";

import { mapToNeighborhood } from "#shared/lib/utils/neighborhood.ts";

import {
  canonicalStreetName,
  foldDiacritics,
  hasMarkedOrdinal,
  normalizeBarrioExact,
  normalizeStreetForUsig,
} from "./ba-geo.ts";

describe("ba-geo canonical helpers", () => {
  it("folds diacritics and matches official CABA barrios exactly", () => {
    expect(foldDiacritics("San Nicolás")).toBe("san nicolas");
    expect(normalizeBarrioExact("San Nicolas")).toBe("San Nicolás");
    expect(normalizeBarrioExact("  palermo  ")).toBe("Palermo");
    expect(normalizeBarrioExact("Villa")).toBeNull();
    expect(normalizeBarrioExact("Crespo")).toBeNull();
  });

  it("canonicalizes verified street aliases and USIG street strings", () => {
    expect(canonicalStreetName("humberto primo")).toBe("humberto 1º");
    expect(hasMarkedOrdinal("humberto 1º 3600")).toBe(true);
    expect(hasMarkedOrdinal("corrientes 1530")).toBe(false);
    expect(normalizeStreetForUsig("Av. Corrientes")).toBe("CORRIENTES AV.");
    expect(normalizeStreetForUsig("Humberto Primo")).toBe("HUMBERTO 1°");
    expect(normalizeStreetForUsig("Pasaje Bollini")).toBe("BOLLINI");
  });

  it("maps accents and aliases in mapToNeighborhood without false partial matches or Tigre suburbs", () => {
    expect(mapToNeighborhood("San Nicolas")).toBe("San Nicolás");
    expect(mapToNeighborhood("Microcentro")).toBe("San Nicolás");
    expect(mapToNeighborhood("Palermo Soho")).toBe("Palermo");
    expect(mapToNeighborhood("Villa")).toBeNull();
    expect(mapToNeighborhood("Puerto de Frutos")).toBeNull();
  });
});
