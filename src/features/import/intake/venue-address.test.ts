import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import { Effect } from "effect";

import { addressKey, lookupUsig, usigMatchesStreet } from "./venue-address.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("usigMatchesStreet", () => {
  it("matches multi-comma inverted names, abbreviated Spanish titles, and middle initials", () => {
    expect(
      usigMatchesStreet(
        "FRIAS, EUSTOQUIO, TTE. GENERAL",
        addressKey("Teniente General Eustoquio Frías 390")!
      )
    ).toBe(true);
    expect(
      usigMatchesStreet(
        "FRIAS, EUSTOQUIO, TTE. GENERAL",
        addressKey("Eustoquio Frías 390")!
      )
    ).toBe(true);
    expect(
      usigMatchesStreet(
        "ARANGUREN, JUAN F., DR.",
        addressKey("Dr. Juan Felipe Aranguren 213")!
      )
    ).toBe(true);
    expect(
      usigMatchesStreet(
        "ARANGUREN, JUAN F., DR.",
        addressKey("Juan Felipe Aranguren 213")!
      )
    ).toBe(true);
    expect(
      usigMatchesStreet(
        "SAENZ PEÑA, ROQUE, PRES. DIAGONAL NORTE AV.",
        addressKey("Av. Roque Sáenz Peña 943")!
      )
    ).toBe(true);
  });

  it.each([
    ["HUMBERTO 2°", "Humberto Primo 3500"],
    ["HUMBERTO 1° AV.", "Humberto Primo 3500"],
    ["FICTICIA, J. 1º", "Juan Ficticia 1º 3500"],
  ])("does not approximate the numbered street %s to %s", (street, address) => {
    expect(usigMatchesStreet(street, addressKey(address)!)).toBe(false);
  });

  it("rejects avenue mismatches, missing or extra core tokens, and unrelated streets", () => {
    expect(usigMatchesStreet("MAIPU", addressKey("Av. Maipú 1200")!)).toBe(
      false
    );
    expect(usigMatchesStreet("MAIPU AV.", addressKey("Maipú 1200")!)).toBe(
      false
    );
    expect(
      usigMatchesStreet("OTRA AV.", addressKey("Av. Roque Sáenz Peña 943")!)
    ).toBe(false);
    expect(
      usigMatchesStreet(
        "ARANGUREN, JUAN F., DR.",
        addressKey("Dr. Juan Aranguren 213")!
      )
    ).toBe(false);
    expect(
      usigMatchesStreet(
        "ARANGUREN, JUAN F., DR.",
        addressKey("Dr. Juan Pedro Aranguren 213")!
      )
    ).toBe(false);
  });
});

describe("lookupUsig", () => {
  // Cloudflare Workers reject `redirect: 'error'` before sending, which made every Worker lookup fail closed.
  it.live(
    "asks for manual redirects, which the Workers runtime supports, and reads the barrio",
    () =>
      Effect.gen(function* () {
        const calls: RequestInit[] = [];
        vi.stubGlobal(
          "fetch",
          vi.fn(async (url: string, init: RequestInit) => {
            calls.push(init);
            return String(url).includes("normalizar")
              ? Response.json({
                  direccionesNormalizadas: [
                    {
                      cod_partido: "caba",
                      cod_calle: 20004,
                      altura: 943,
                      nombre_calle:
                        "SAENZ PEÑA, ROQUE, PRES. DIAGONAL NORTE AV.",
                    },
                  ],
                })
              : Response.json({ barrio: "San Nicolas" });
          })
        );
        const key = addressKey("Av. Roque Sáenz Peña 943")!;
        expect(
          yield* lookupUsig("Av. Roque Sáenz Peña 943, CABA", key, true)
        ).toBe("San Nicolás");
        expect(calls.map((init) => init.redirect)).toEqual([
          "manual",
          "manual",
        ]);
      })
  );

  it.live(
    "confirms multi-comma and abbreviated USIG street names with exact height",
    () =>
      Effect.gen(function* () {
        vi.stubGlobal(
          "fetch",
          vi.fn(async (url: string) => {
            const parsed = new URL(String(url));
            if (parsed.pathname === "/normalizar") {
              const dir = parsed.searchParams.get("direccion") ?? "";
              if (dir.includes("390")) {
                return Response.json({
                  direccionesNormalizadas: [
                    {
                      cod_partido: "caba",
                      cod_calle: 6058,
                      altura: 390,
                      nombre_calle: "FRIAS, EUSTOQUIO, TTE. GENERAL",
                    },
                  ],
                });
              }
              return Response.json({
                direccionesNormalizadas: [
                  {
                    cod_partido: "caba",
                    cod_calle: 1094,
                    altura: 213,
                    nombre_calle: "ARANGUREN, JUAN F., DR.",
                  },
                ],
              });
            }
            return Response.json({
              barrio:
                parsed.searchParams.get("altura") === "390"
                  ? "Villa Crespo"
                  : "Caballito",
            });
          })
        );

        expect(
          yield* lookupUsig(
            "Teniente General Eustoquio Frías 390, CABA",
            addressKey("Teniente General Eustoquio Frías 390")!,
            true
          )
        ).toBe("Villa Crespo");
        expect(
          yield* lookupUsig(
            "Dr. Juan Felipe Aranguren 213, CABA",
            addressKey("Dr. Juan Felipe Aranguren 213")!,
            true
          )
        ).toBe("Caballito");
      })
  );

  it.live(
    "rejects wrong height in USIG even when the multi-comma street matches",
    () =>
      Effect.gen(function* () {
        vi.stubGlobal(
          "fetch",
          vi.fn(async () =>
            Response.json({
              direccionesNormalizadas: [
                {
                  cod_partido: "caba",
                  cod_calle: 1094,
                  altura: 214,
                  nombre_calle: "ARANGUREN, JUAN F., DR.",
                },
              ],
            })
          )
        );
        expect(
          yield* lookupUsig(
            "Dr. Juan Felipe Aranguren 213, CABA",
            addressKey("Dr. Juan Felipe Aranguren 213")!,
            true
          )
        ).toBeNull();
      })
  );

  it.live("treats a redirect as no confirmation", () =>
    Effect.gen(function* () {
      vi.stubGlobal(
        "fetch",
        vi.fn(
          async () =>
            new Response(null, {
              status: 302,
              headers: { location: "https://example.com/" },
            })
        )
      );
      const key = addressKey("Av. Roque Sáenz Peña 943")!;
      expect(
        yield* lookupUsig("Av. Roque Sáenz Peña 943, CABA", key, true)
      ).toBeNull();
    })
  );
});
