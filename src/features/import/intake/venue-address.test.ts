import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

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
  it("asks for manual redirects, which the Workers runtime supports, and reads the barrio", async () => {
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
                  nombre_calle: "SAENZ PEÑA, ROQUE, PRES. DIAGONAL NORTE AV.",
                },
              ],
            })
          : Response.json({ barrio: "San Nicolas" });
      })
    );
    const key = addressKey("Av. Roque Sáenz Peña 943")!;
    expect(
      await Effect.runPromise(
        lookupUsig("Av. Roque Sáenz Peña 943, CABA", key, true)
      )
    ).toBe("San Nicolás");
    expect(calls.map((init) => init.redirect)).toEqual(["manual", "manual"]);
  });

  it("confirms multi-comma and abbreviated USIG street names with exact height", async () => {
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
      await Effect.runPromise(
        lookupUsig(
          "Teniente General Eustoquio Frías 390, CABA",
          addressKey("Teniente General Eustoquio Frías 390")!,
          true
        )
      )
    ).toBe("Villa Crespo");
    expect(
      await Effect.runPromise(
        lookupUsig(
          "Dr. Juan Felipe Aranguren 213, CABA",
          addressKey("Dr. Juan Felipe Aranguren 213")!,
          true
        )
      )
    ).toBe("Caballito");
  });

  it("rejects wrong height in USIG even when the multi-comma street matches", async () => {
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
      await Effect.runPromise(
        lookupUsig(
          "Dr. Juan Felipe Aranguren 213, CABA",
          addressKey("Dr. Juan Felipe Aranguren 213")!,
          true
        )
      )
    ).toBeNull();
  });

  it("treats a redirect as no confirmation", async () => {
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
      await Effect.runPromise(
        lookupUsig("Av. Roque Sáenz Peña 943, CABA", key, true)
      )
    ).toBeNull();
  });
});
