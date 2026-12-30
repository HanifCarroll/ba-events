import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

import { ImportOperationError } from "../core/effect-utils.ts";
import type { NominatimResult } from "../core/nominatim.ts";
import type { IntakeStore, VenueRow } from "./store.ts";
import { addressKey, lookupUsig } from "./venue-address.ts";
import {
  decodeVenueRequest,
  type Geocode,
  groupHeldByVenue,
  makeNominatimGeocode,
  resolveIntakeVenueEffect,
  type VenueRequest,
} from "./venues.ts";

function fakeDb(
  venues: VenueRow[],
  options: { similar?: Record<string, number>; failReads?: boolean } = {}
) {
  const inserts: Array<{ table: string; row: Record<string, unknown> }> = [];
  const outage = () =>
    Effect.fail(
      new ImportOperationError({
        operation: "venue-test",
        message: "database unavailable",
      })
    );
  const db = {
    allVenues: Effect.suspend(() =>
      options.failReads
        ? outage()
        : Effect.succeed(venues.map((row) => ({ ...row })))
    ),
    similarVenues: (name, threshold) =>
      options.failReads
        ? outage()
        : Effect.succeed(
            venues
              .map((row) => ({
                ...row,
                similarity:
                  row.name.toLowerCase() === name.toLowerCase()
                    ? 1
                    : (options.similar?.[row.id] ?? 0),
              }))
              .filter((row) => row.similarity >= threshold)
              .sort((a, b) => b.similarity - a.similarity)
          ),
    completeVenue: (id, fill) =>
      Effect.sync(() => {
        const row = venues.find((row) => row.id === id);
        const isEmpty = (value: unknown) =>
          value === null || value === undefined || String(value).trim() === "";
        if (
          !row ||
          Object.keys(fill).some(
            (key) => !isEmpty(row[key as keyof typeof fill])
          )
        )
          return [];
        return [Object.assign(row, fill)];
      }),
    correctVenueNeighborhood: (id, from, to) =>
      Effect.sync(() => {
        const row = venues.find(
          (row) => row.id === id && row.neighborhood === from
        );
        return row ? [Object.assign(row, { neighborhood: to })] : [];
      }),
    replaceVenueAddress: (id, from, to) =>
      Effect.sync(() => {
        const row = venues.find((row) => row.id === id && row.address === from);
        return row ? [Object.assign(row, { address: to })] : [];
      }),
    venueRow: (id) => Effect.sync(() => venues.find((row) => row.id === id)!),
    createVenue: (input) =>
      Effect.sync(() => {
        inserts.push({ table: "venues", row: input });
        const row: VenueRow = {
          id: `venue-${venues.length + 1}`,
          name: input.name,
          address: input.address ?? null,
          neighborhood: input.neighborhood ?? null,
          website: input.website ?? null,
          instagram_handle: input.instagram_handle ?? null,
          ...(input.parent_id !== undefined
            ? { parent_id: input.parent_id }
            : {}),
        };
        venues.push(row);
        return row;
      }),
    recordVenueEvidence: (row) =>
      Effect.sync(() => {
        inserts.push({ table: "venue_review_queue", row });
      }),
  } satisfies Partial<IntakeStore>;
  return { db: db as unknown as IntakeStore, inserts, venues };
}
// By default the synthetic geocoder finds the request's own street and number (Av. Ficticia 1234).
const geocoded =
  (
    state: string,
    suburb?: string,
    road = "Avenida Ficticia",
    house_number = "1234",
    neighbourhood?: string
  ) =>
  () =>
    Effect.succeed({
      lat: "0",
      lon: "0",
      display_name: "synthetic",
      address: {
        road,
        house_number: house_number || undefined,
        state,
        suburb,
        neighbourhood,
        country_code: "ar",
      },
    } as NominatimResult);
const request = (overrides: Partial<VenueRequest> = {}): VenueRequest =>
  decodeVenueRequest({
    name: "Sala Sintética",
    address: "Av. Ficticia 1234, CABA",
    neighborhood: "Almagro",
    evidence: [
      {
        url: "https://example.org/sala",
        confirms: "name, address and barrio on the official site",
      },
    ],
    ...overrides,
  });
const run = (
  db: IntakeStore,
  input: VenueRequest,
  geocode: Geocode = geocoded("Ciudad Autónoma de Buenos Aires", "Almagro")
) => resolveIntakeVenueEffect(db, input, { geocode });

describe("intake venue resolution", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it("normalizes street prefixes and suffixes into one address key", () => {
    expect(addressKey("Av. Ficticia 1234, CABA")).toBe("avenida ficticia 1234");
    expect(addressKey("Avenida Ficticia 1234")).toBe("avenida ficticia 1234");
    expect(addressKey("Ficticia sin número")).toBeNull();
    expect(addressKey("3 de Febrero 1378")).toBe("3 de febrero 1378");
    expect(addressKey("Av. 9 de Julio 1000")).toBe("avenida 9 de julio 1000");
    for (const street of [
      "3 de Febrero",
      "Av. 9 de Julio",
      "25 de Mayo, CABA",
      "1378",
      "Av. 9 de Julio - CABA",
    ])
      expect(addressKey(street)).toBeNull();
    for (const variant of [
      "Av. Corrientes 1530 - CABA",
      "Av. Corrientes N° 1530",
      "Avenida Corrientes Nº 1530, C.A.B.A.",
      "Av. Corrientes nro. 1530, C1043AAB",
      "Avda. Corrientes n. 1530, Ciudad de Buenos Aires",
      "AV. CORRIENTES 1530 Buenos Aires, Argentina",
      "Av. Corrientes 1530, Ciudad Autónoma de Buenos Aires",
      "1530 Avenida Corrientes, San Nicolás, CABA, C1042",
      "1530 Av. Corrientes, Buenos Aires, Cdad. Autónoma de Buenos Aires, C1071",
    ])
      expect(addressKey(variant)).toBe("avenida corrientes 1530");
    expect(addressKey("Corrientes 1530")).toBe("corrientes 1530");
    expect(addressKey("Pje. 3 de Febrero Nº 1378 - CABA")).toBe(
      "3 de febrero 1378"
    );
    expect(addressKey("Av. Corrientes 1530 piso 2")).toBe(
      "avenida corrientes 1530"
    );
    expect(addressKey("Av.Sarmiento 2715")).not.toBe(
      addressKey("Sarmiento 2715")
    );
    for (const spelling of [
      "Av.Sarmiento 2715",
      "Avenida Presidente Sarmiento 2715",
    ]) {
      expect(addressKey("Av. Sarmiento 2715")).toBe(addressKey(spelling));
    }
    expect(addressKey("Av. Roque Sáenz Peña 943")).toBe(
      addressKey("Diagonal Norte 943")
    );
  });
  it.live("rejects a name that is only a city or postal code", () =>
    Effect.gen(function* () {
      const { db, inserts } = fakeDb([]);
      for (const name of [
        "Buenos Aires, Argentina",
        "C1437EFA, Argentina",
        "CABA",
      ])
        expect(yield* run(db, request({ name }))).toMatchObject({
          outcome: "rejected",
        });
      expect(inserts).toHaveLength(0);
    })
  );
  it.live(
    "creates a clean venue when the source name ends with a delimiter",
    () =>
      Effect.gen(function* () {
        const { db, venues } = fakeDb([]);
        expect(
          yield* run(db, request({ name: "Sala Norte-Sur —" }))
        ).toMatchObject({
          outcome: "created",
        });
        expect(venues[0].name).toBe("Sala Norte-Sur");
      })
  );
  it.live(
    "accepts a park or business named like a barrio, since its address has a house number",
    () =>
      Effect.gen(function* () {
        for (const name of ["Parque Chacabuco", "La Boca"]) {
          const { db } = fakeDb([]);
          expect(yield* run(db, request({ name })), name).toMatchObject({
            outcome: "created",
          });
        }
      })
  );
  it.live("rejects a street whose only number is part of its name", () =>
    Effect.gen(function* () {
      const { db, inserts } = fakeDb([]);
      expect(
        yield* run(db, request({ address: "3 de Febrero" }))
      ).toMatchObject({
        outcome: "rejected",
        reasons: [expect.stringContaining("house number")],
      });
      expect(
        yield* run(db, request({ address: "Av. 9 de Julio" }))
      ).toMatchObject({ outcome: "rejected" });
      expect(inserts).toHaveLength(0);
      expect(
        yield* run(
          db,
          request({ address: "3 de Febrero 1378" }),
          geocoded(
            "Ciudad Autónoma de Buenos Aires",
            "Almagro",
            "3 de Febrero",
            "1378"
          )
        )
      ).toMatchObject({ outcome: "created" });
    })
  );
  it("requires evidence with public HTTPS URLs and rejects unknown fields", () => {
    expect(() => request({ evidence: [] })).toThrow();
    expect(() =>
      request({ evidence: [{ url: "http://example.org", confirms: "name" }] })
    ).toThrow("HTTPS");
    expect(() => decodeVenueRequest({ ...request(), extra: true })).toThrow();
  });
  it.live(
    "creates a venue once, records its evidence, and returns the same venue on a repeat",
    () =>
      Effect.gen(function* () {
        const { db, inserts } = fakeDb([]);
        const first = yield* run(db, request());
        expect(first).toMatchObject({
          outcome: "created",
          venue: {
            name: "Sala Sintética",
            neighborhood: "Almagro",
            address: "Av. Ficticia 1234, CABA",
          },
        });
        const log = inserts.find(
          (item) => item.table === "venue_review_queue"
        )!.row;
        expect(log).toMatchObject({
          source: "instagram-intake",
          status: "approved",
          final_venue_id: first.outcome === "created" && first.venue.id,
        });
        expect(JSON.parse(log.notes as string).evidence[0].url).toBe(
          "https://example.org/sala"
        );
        const second = yield* run(db, request());
        expect(second).toMatchObject({
          outcome: "existing",
          venue: { id: first.outcome === "created" && first.venue.id },
        });
        expect(inserts.filter((item) => item.table === "venues")).toHaveLength(
          1
        );
      })
  );
  it.live(
    "reuses one venue whose name differs only by accents, case and spacing",
    () =>
      Effect.gen(function* () {
        const { db, inserts } = fakeDb([
          {
            id: "v1",
            name: "SALA  sintetica",
            address: "Avenida Ficticia 1234",
            neighborhood: "Almagro",
          },
        ]);
        expect(yield* run(db, request())).toMatchObject({
          outcome: "existing",
          venue: { id: "v1" },
        });
        expect(inserts).toHaveLength(0);
      })
  );
  it.live(
    "never reuses a different room or branch, even with a high similarity score",
    () =>
      Effect.gen(function* () {
        const room = fakeDb(
          [
            {
              id: "r2",
              name: "Sala Sintética 2",
              address: "Ficticia 1234",
              neighborhood: "Almagro",
            },
          ],
          { similar: { r2: 0.9 } }
        );
        expect(
          yield* run(room.db, request({ name: "Sala Sintética 1" }))
        ).toMatchObject({ outcome: "ambiguous", candidates: [{ id: "r2" }] });
        const branch = fakeDb([
          {
            id: "b1",
            name: "Humboldt | Niceto Club",
            address: null,
            neighborhood: null,
          },
        ]);
        expect(
          yield* run(branch.db, request({ name: "Niceto Club" }))
        ).toMatchObject({
          outcome: "ambiguous",
          candidates: [{ id: "b1", why: "possible alias" }],
        });
        expect([...room.inserts, ...branch.inserts]).toHaveLength(0);
      })
  );
  it.live(
    "fills an existing venue's empty address and barrio instead of creating a duplicate",
    () =>
      Effect.gen(function* () {
        const { db, inserts, venues } = fakeDb([
          {
            id: "v1",
            name: "Sala Sintética",
            address: null,
            neighborhood: null,
          },
        ]);
        expect(yield* run(db, request())).toMatchObject({
          outcome: "existing",
          venue: {
            id: "v1",
            address: "Av. Ficticia 1234, CABA",
            neighborhood: "Almagro",
          },
          completed: ["address", "neighborhood"],
        });
        expect(inserts.map((item) => item.table)).toEqual([
          "venue_review_queue",
        ]);
        expect(yield* run(db, request())).toMatchObject({
          outcome: "existing",
          venue: { id: "v1" },
        });
        expect(inserts).toHaveLength(1);
        expect(venues).toHaveLength(1);
      })
  );
  it.live("holds when several venues share the name", () =>
    Effect.gen(function* () {
      const { db, inserts } = fakeDb([
        {
          id: "a1",
          name: "Sala Sintética",
          address: null,
          neighborhood: "Almagro",
        },
        {
          id: "a2",
          name: "SALA SINTÉTICA",
          address: "Ficticia 1234",
          neighborhood: "Almagro",
        },
      ]);
      expect(yield* run(db, request())).toMatchObject({
        outcome: "ambiguous",
        candidates: [{ id: "a1" }, { id: "a2" }],
      });
      expect(inserts).toHaveLength(0);
    })
  );
  describe("distinct_from", () => {
    const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
    const museum = {
      name: "Museo Sintético Saavedra",
      address: "Av. Ficticia 1234",
      neighborhood: "Saavedra",
    };
    const why =
      "Different place: a plaza in another barrio, per its official site";
    it.live(
      "creates the venue when every lookalike is listed with a reason, and keeps the reasons",
      () =>
        Effect.gen(function* () {
          const { db, inserts } = fakeDb(
            [
              {
                id: id(1),
                name: "Saavedra",
                address: null,
                neighborhood: null,
              },
              {
                id: id(2),
                name: "Teatro Sintetico",
                address: "Otra 10",
                neighborhood: "Boedo",
              },
            ],
            { similar: { [id(2)]: 0.7 } }
          );
          const input = request({
            ...museum,
            name: "Museo Sintético Saavedra Teatro",
            distinct_from: [
              { venue_id: id(1), reason: why },
              { venue_id: id(2), reason: why },
            ],
          });
          expect(
            yield* run(
              db,
              input,
              geocoded("Ciudad Autónoma de Buenos Aires", "Saavedra")
            )
          ).toMatchObject({
            outcome: "created",
            distinct_from: [{ venue_id: id(1) }, { venue_id: id(2) }],
          });
          expect(
            JSON.parse(
              inserts.find((item) => item.table === "venue_review_queue")!.row
                .notes as string
            ).distinct_from
          ).toHaveLength(2);
          // Repeating the request finds the venue it created instead of creating another.
          expect(
            yield* run(
              db,
              input,
              geocoded("Ciudad Autónoma de Buenos Aires", "Saavedra")
            )
          ).toMatchObject({ outcome: "existing" });
        })
    );
    it.live("checks every lookalike, not just the top five", () =>
      Effect.gen(function* () {
        const lookalikes = Array.from({ length: 7 }, (_, n) => ({
          id: id(n + 1),
          name: `Museo Sintético Saavedra ${"x".repeat(n + 1)}`,
          address: null,
          neighborhood: null,
        }));
        const scores = Object.fromEntries(
          lookalikes.map((venue, n) => [venue.id, 0.84 - n * 0.02])
        );
        const sixListed = fakeDb(structuredClone(lookalikes), {
          similar: scores,
        });
        const listed = (count: number) =>
          lookalikes
            .slice(0, count)
            .map((venue) => ({ venue_id: venue.id, reason: why }));
        expect(
          yield* run(
            sixListed.db,
            request({ ...museum, distinct_from: listed(6) })
          )
        ).toMatchObject({ outcome: "ambiguous" });
        expect(sixListed.inserts).toHaveLength(0);
        expect(
          yield* run(
            fakeDb(structuredClone(lookalikes), { similar: scores }).db,
            request({ ...museum, distinct_from: listed(7) }),
            geocoded("Ciudad Autónoma de Buenos Aires", "Saavedra")
          )
        ).toMatchObject({ outcome: "created" });
      })
    );
    it.live(
      "stays ambiguous for an unlisted candidate, an empty reason, or the same name, while distinct_from can clear a different-named venue at the same address",
      () =>
        Effect.gen(function* () {
          const alias = () =>
            fakeDb([
              {
                id: id(1),
                name: "Saavedra",
                address: null,
                neighborhood: null,
              },
              {
                id: id(2),
                name: "Saavedra Club",
                address: null,
                neighborhood: null,
              },
            ]);
          expect(
            yield* run(
              alias().db,
              request({
                ...museum,
                distinct_from: [{ venue_id: id(1), reason: why }],
              })
            )
          ).toMatchObject({ outcome: "ambiguous" });
          expect(() =>
            request({
              ...museum,
              distinct_from: [{ venue_id: id(1), reason: "" }],
            })
          ).toThrow();
          expect(
            yield* run(
              alias().db,
              request({
                ...museum,
                distinct_from: [
                  { venue_id: id(1), reason: why },
                  { venue_id: id(2), reason: "          " },
                ],
              })
            )
          ).toMatchObject({ outcome: "ambiguous" });
          const sameName = fakeDb([
            {
              id: id(3),
              name: "MUSEO SINTETICO  SAAVEDRA",
              address: "Lejana 99",
              neighborhood: "Boedo",
            },
          ]);
          expect(
            yield* run(
              sameName.db,
              request({
                ...museum,
                distinct_from: [{ venue_id: id(3), reason: why }],
              })
            )
          ).toMatchObject({ outcome: "ambiguous" });
          // Unlisted same-address lookalike holds; listing it in distinct_from with a concrete reason clears it for a shared complex.
          const sameAddress = fakeDb([
            {
              id: id(4),
              name: "Saavedra",
              address: "Av. Ficticia 1234",
              neighborhood: "Saavedra",
            },
          ]);
          expect(
            yield* run(sameAddress.db, request({ ...museum }))
          ).toMatchObject({
            outcome: "ambiguous",
            candidates: [{ id: id(4) }],
          });
          expect(sameAddress.inserts).toHaveLength(0);
          expect(
            yield* run(
              sameAddress.db,
              request({
                ...museum,
                distinct_from: [{ venue_id: id(4), reason: why }],
              }),
              geocoded("Ciudad Autónoma de Buenos Aires", "Saavedra")
            )
          ).toMatchObject({
            outcome: "created",
            distinct_from: [{ venue_id: id(4) }],
          });
          for (const variant of [
            "Av. Corrientes 1530 - CABA",
            "Av. Corrientes N° 1530",
            "Av. Corrientes nro. 1530, C1043AAB",
            "Avenida Corrientes Nº 1530, C.A.B.A.",
            "1530 Avenida Corrientes, CABA, C1042",
          ]) {
            const messy = fakeDb([
              {
                id: id(7),
                name: "Saavedra",
                address: variant,
                neighborhood: null,
              },
            ]);
            expect(
              yield* run(
                messy.db,
                request({ ...museum, address: "Av. Corrientes 1530" })
              )
            ).toMatchObject({
              outcome: "ambiguous",
              candidates: [{ id: id(7) }],
            });
            expect(messy.inserts).toHaveLength(0);
          }
          const twins = fakeDb([
            {
              id: id(5),
              name: "Museo Sintético Saavedra",
              address: null,
              neighborhood: null,
            },
            {
              id: id(6),
              name: "museo sintetico saavedra",
              address: null,
              neighborhood: null,
            },
          ]);
          expect(
            yield* run(
              twins.db,
              request({
                ...museum,
                distinct_from: [
                  { venue_id: id(5), reason: why },
                  { venue_id: id(6), reason: why },
                ],
              })
            )
          ).toMatchObject({ outcome: "ambiguous" });
          expect([...sameName.inserts, ...twins.inserts]).toHaveLength(0);
        })
    );
  });
  it.live(
    "holds a same-name venue whose barrio conflicts instead of giving it an address elsewhere",
    () =>
      Effect.gen(function* () {
        const stated = fakeDb([
          {
            id: "v1",
            name: "Sala Sintética",
            address: null,
            neighborhood: "Boedo",
          },
        ]);
        expect(yield* run(stated.db, request())).toMatchObject({
          outcome: "ambiguous",
          candidates: [{ id: "v1", why: "same name, different barrio" }],
        });
        const derived = fakeDb([
          {
            id: "v1",
            name: "Sala Sintética",
            address: null,
            neighborhood: "Boedo",
          },
        ]);
        expect(
          yield* run(derived.db, request({ neighborhood: null }))
        ).toMatchObject({ outcome: "ambiguous", candidates: [{ id: "v1" }] });
        expect([...stated.inserts, ...derived.inserts]).toHaveLength(0);
        expect(stated.venues[0].address).toBeNull();
      })
  );
  it.live(
    "corrects a stored barrio at the same street and number when the geocoder confirms the new one, and records the old value",
    () =>
      Effect.gen(function* () {
        const cambalache = () =>
          fakeDb([
            {
              id: "cs",
              name: "Club Social Sintético",
              address: "Defensa 1179",
              neighborhood: "Almagro",
            },
          ]);
        const sanTelmo = geocoded(
          "Ciudad Autónoma de Buenos Aires",
          "San Telmo",
          "Defensa",
          "1179"
        );
        const ask = (overrides: Partial<VenueRequest> = {}) =>
          request({
            name: "Club Social Sintético",
            address: "Defensa 1179, CABA",
            neighborhood: "San Telmo",
            ...overrides,
          });
        const fixed = cambalache();
        expect(yield* run(fixed.db, ask(), sanTelmo)).toMatchObject({
          outcome: "existing",
          match: "same name and address",
          venue: { id: "cs", neighborhood: "San Telmo" },
          corrected: { neighborhood: { from: "Almagro", to: "San Telmo" } },
        });
        expect(fixed.inserts).toEqual([
          expect.objectContaining({
            table: "venue_review_queue",
            row: expect.objectContaining({
              notes: expect.stringContaining(
                "corrected neighborhood from Almagro to San Telmo"
              ),
            }),
          }),
        ]);
        // A rerun finds the corrected venue as it is.
        expect(yield* run(fixed.db, ask(), sanTelmo)).toMatchObject({
          outcome: "existing",
          match: "same name",
        });

        // The geocoder disagrees, can't confirm the number, or is down: nothing changes.
        const cases = [
          [
            geocoded(
              "Ciudad Autónoma de Buenos Aires",
              "Monserrat",
              "Defensa",
              "1179"
            ),
            "ambiguous",
          ],
          [
            geocoded(
              "Ciudad Autónoma de Buenos Aires",
              "San Telmo",
              "Defensa",
              ""
            ),
            "rejected",
          ],
          [
            () =>
              Effect.fail(
                new ImportOperationError({
                  operation: "nominatim",
                  message: "timeout",
                })
              ),
            "rejected",
          ],
        ] as const;
        for (const [geocode, outcome] of cases) {
          const held = cambalache();
          expect(yield* run(held.db, ask(), geocode)).toMatchObject({
            outcome,
          });
          expect(held.venues[0].neighborhood).toBe("Almagro");
          expect(held.inserts).toHaveLength(0);
        }
        // Only an official barrio in `suburb` confirms: an Abasto neighbourhood (aliased to Balvanera elsewhere) never corrects Almagro.
        const abasto = fakeDb([
          {
            id: "ab",
            name: "Sala Abasto",
            address: "Avenida Corrientes 3200",
            neighborhood: "Almagro",
          },
        ]);
        const abastoGeocode = () =>
          Effect.succeed({
            lat: "0",
            lon: "0",
            display_name: "synthetic",
            address: {
              road: "Avenida Corrientes",
              house_number: "3200",
              neighbourhood: "Abasto",
              suburb: "Almagro",
              state: "Ciudad Autónoma de Buenos Aires",
              country_code: "ar",
            },
          } as NominatimResult);
        expect(
          yield* run(
            abasto.db,
            request({
              name: "Sala Abasto",
              address: "Av. Corrientes 3200",
              neighborhood: "Balvanera",
            }),
            abastoGeocode
          )
        ).toMatchObject({
          outcome: "ambiguous",
          reasons: [expect.stringMatching(/Nominatim.*Almagro.*Balvanera/)],
        });
        expect(abasto.venues[0].neighborhood).toBe("Almagro");
        expect(abasto.inserts).toHaveLength(0);
        // A different number keeps today's behavior.
        const elsewhere = cambalache();
        expect(
          yield* run(
            elsewhere.db,
            ask({ address: "Defensa 1200" }),
            geocoded(
              "Ciudad Autónoma de Buenos Aires",
              "San Telmo",
              "Defensa",
              "1200"
            )
          )
        ).toMatchObject({
          outcome: "ambiguous",
          candidates: [{ id: "cs", why: "same name, different address" }],
        });
        expect(elsewhere.venues[0].neighborhood).toBe("Almagro");
      })
  );
  it.live(
    "flags Biri Biri against BIRIBIRI CLUB SOCIAL as a possible alias instead of creating a duplicate",
    () =>
      Effect.gen(function* () {
        const { db, inserts } = fakeDb([
          {
            id: "bb",
            name: "BIRIBIRI CLUB SOCIAL",
            address: "Malabia 1171",
            neighborhood: null,
          },
        ]);
        expect(
          yield* run(
            db,
            request({
              name: "Biri Biri",
              address: "Malabia 1175",
              neighborhood: "Villa Crespo",
            })
          )
        ).toMatchObject({
          outcome: "ambiguous",
          candidates: [{ id: "bb", why: "possible alias" }],
        });
        expect(inserts).toHaveLength(0);
      })
  );
  it.live(
    "does not fill an existing venue from an address outside the city",
    () =>
      Effect.gen(function* () {
        const { db, venues } = fakeDb([
          {
            id: "v1",
            name: "Sala Sintética",
            address: null,
            neighborhood: null,
          },
        ]);
        expect(
          yield* run(db, request(), geocoded("Buenos Aires", "Olivos"))
        ).toMatchObject({ outcome: "rejected" });
        expect(venues[0].address).toBeNull();
      })
  );
  it.live(
    "holds review-band names, same name elsewhere, and other venues at the same address",
    () =>
      Effect.gen(function* () {
        const band = fakeDb(
          [
            {
              id: "v1",
              name: "Sala Sint",
              address: null,
              neighborhood: "Almagro",
            },
          ],
          { similar: { v1: 0.7 } }
        );
        expect(yield* run(band.db, request())).toMatchObject({
          outcome: "ambiguous",
          candidates: [{ id: "v1" }],
        });
        const moved = fakeDb([
          {
            id: "v2",
            name: "Sala Sintética",
            address: "Otra Calle 99",
            neighborhood: "Boedo",
          },
        ]);
        expect(yield* run(moved.db, request())).toMatchObject({
          outcome: "ambiguous",
          candidates: [{ id: "v2", why: "same name, different address" }],
        });
        const shared = fakeDb([
          {
            id: "v3",
            name: "Centro Cultural Ficticio",
            address: "Avenida Ficticia 1234",
            neighborhood: "Almagro",
          },
        ]);
        expect(yield* run(shared.db, request())).toMatchObject({
          outcome: "ambiguous",
          candidates: [{ id: "v3", why: "same address" }],
        });
        expect([
          ...band.inserts,
          ...moved.inserts,
          ...shared.inserts,
        ]).toHaveLength(0);
      })
  );
  it.live.each([
    ["Corrientes 3781", "Av. Corrientes 3781"],
    ["Av. Corrientes 3781", "Corrientes 3781"],
    ["Rivadavia Av. 4732", "Rivadavia 4732"],
    ["Rivadavia 4732", "Rivadavia Av. 4732"],
    ["Av. Roque Sáenz Peña 943", "Roque Sáenz Peña 943"],
    ["Av. Roque Sáenz Peña 943", "Diagonal Norte 943"],
  ])(
    "holds an unlisted different name at %s when the catalog has %s, and allows creating with distinct_from",
    ([address, stored]) =>
      Effect.gen(function* () {
        const id = "00000000-0000-4000-8000-000000000001";
        const { db, inserts } = fakeDb([
          {
            id,
            name: "Centro Cultural Ficticio",
            address: stored,
            neighborhood: "Almagro",
          },
        ]);
        const [road, height] = address.split(/ (?=\d+$)/);
        const geocode = geocoded(
          "Ciudad Autónoma de Buenos Aires",
          "Almagro",
          road,
          height
        );
        expect(yield* run(db, request({ address }), geocode)).toMatchObject({
          outcome: "ambiguous",
          candidates: [{ id, why: "same address" }],
        });
        expect(inserts).toHaveLength(0);
        expect(
          yield* run(
            db,
            request({
              address,
              distinct_from: [
                {
                  venue_id: id,
                  reason: "Separate room on the 4th floor per city programme",
                },
              ],
            }),
            geocode
          )
        ).toMatchObject({
          outcome: "created",
          distinct_from: [{ venue_id: id }],
        });
      })
  );
  it.live(
    "completes empty website and instagram_handle on an existing matched venue without overwriting populated fields",
    () =>
      Effect.gen(function* () {
        const { db, inserts, venues } = fakeDb([
          {
            id: "v1",
            name: "Sala Sintética",
            address: "Av. Ficticia 1234",
            neighborhood: "Almagro",
            website: null,
            instagram_handle: "already_set",
          },
        ]);
        const first = yield* run(
          db,
          request({
            website: "https://salasintetica.org/",
            instagram_handle: "@new_handle",
          })
        );
        expect(first).toMatchObject({
          outcome: "existing",
          match: "same name",
          venue: {
            id: "v1",
            website: "https://salasintetica.org/",
            instagram_handle: "already_set",
          },
          completed: ["website"],
        });
        expect(venues[0].instagram_handle).toBe("already_set");
        expect(inserts).toHaveLength(1);
        // Repeating is idempotent and does not write another evidence row.
        const second = yield* run(
          db,
          request({
            website: "https://other.example.org/",
            instagram_handle: "@new_handle",
          })
        );
        expect(second).toMatchObject({
          outcome: "existing",
          venue: { id: "v1", website: "https://salasintetica.org/" },
        });
        expect(inserts).toHaveLength(1);
        expect(() =>
          request({ website: "http://insecure.example.org" })
        ).toThrow("HTTPS");
        expect(() => request({ website: "   " })).toThrow("HTTPS");
      })
  );
  it.live(
    "normalizes @MixedCase instagram_handle on fill and create and rejects invalid handles",
    () =>
      Effect.gen(function* () {
        const existing = fakeDb([
          {
            id: "v1",
            name: "Sala Sintética",
            address: "Av. Ficticia 1234",
            neighborhood: "Almagro",
            website: null,
            instagram_handle: null,
          },
        ]);
        const filled = yield* run(
          existing.db,
          request({ instagram_handle: "@SalaUno" })
        );
        expect(filled).toMatchObject({
          outcome: "existing",
          venue: { id: "v1", instagram_handle: "salauno" },
          completed: ["instagram_handle"],
        });
        expect(existing.venues[0].instagram_handle).toBe("salauno");

        const fresh = fakeDb([]);
        const created = yield* run(
          fresh.db,
          request({ instagram_handle: "@SalaDos" })
        );
        expect(created).toMatchObject({
          outcome: "created",
          venue: { instagram_handle: "salados" },
        });

        expect(() => request({ instagram_handle: "bad..handle" })).toThrow();
        expect(() => request({ instagram_handle: "reel" })).toThrow();
        expect(() =>
          request({ instagram_handle: "https://instagram.com/salauno" })
        ).toThrow();
      })
  );
  describe("explicit venue_id targeting", () => {
    const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
    it.live(
      "completes an addressless venue directly even when addressless aliases exist, emitting a non-blocking warning",
      () =>
        Effect.gen(function* () {
          const { db, inserts, venues } = fakeDb([
            {
              id: uuid(1),
              name: "Teatro Abasto Concert",
              address: null,
              neighborhood: null,
              website: null,
              instagram_handle: null,
            },
            {
              id: uuid(2),
              name: "ABASTO Concert",
              address: null,
              neighborhood: null,
              website: null,
              instagram_handle: null,
            },
          ]);
          const geocode = geocoded(
            "Ciudad Autónoma de Buenos Aires",
            "Almagro",
            "Agüero",
            "485"
          );
          const result = yield* run(
            db,
            request({
              venue_id: uuid(1),
              name: "Teatro Abasto Concert",
              address: "Agüero 485, Almagro",
              neighborhood: "Almagro",
              website: "https://abastoconcert.com.ar/",
            }),
            geocode
          );
          expect(result).toMatchObject({
            outcome: "existing",
            match: "venue_id",
            venue: {
              id: uuid(1),
              address: "Agüero 485, Almagro",
              neighborhood: "Almagro",
              website: "https://abastoconcert.com.ar/",
            },
            completed: ["address", "neighborhood", "website"],
            warnings: [expect.stringContaining(`ABASTO Concert [${uuid(2)}]`)],
          });
          expect(venues).toHaveLength(2);
          expect(inserts).toHaveLength(1);
        })
    );
    it.live(
      "replaces an unnumbered stored address (e.g. venue name as address) and records the old address",
      () =>
        Effect.gen(function* () {
          const { db, inserts, venues } = fakeDb([
            {
              id: uuid(1),
              name: "Museo del Agua",
              address: "Museo del Agua y de la Historia Sanitaria",
              neighborhood: "Balvanera",
            },
          ]);
          const geocode = geocoded(
            "Ciudad Autónoma de Buenos Aires",
            "Balvanera",
            "Riobamba",
            "750"
          );
          const result = yield* run(
            db,
            request({
              venue_id: uuid(1),
              name: "Museo del Agua",
              address: "Riobamba 750, 1°piso",
              neighborhood: "Balvanera",
            }),
            geocode
          );
          expect(result).toMatchObject({
            outcome: "existing",
            match: "venue_id",
            venue: {
              id: uuid(1),
              address: "Riobamba 750, 1°piso",
              neighborhood: "Balvanera",
            },
            corrected: {
              address: {
                from: "Museo del Agua y de la Historia Sanitaria",
                to: "Riobamba 750, 1°piso",
              },
            },
          });
          expect(venues[0].address).toBe("Riobamba 750, 1°piso");
          expect(
            JSON.parse(inserts[0].row.notes as string).replaced_address
          ).toEqual({
            from: "Museo del Agua y de la Historia Sanitaria",
            to: "Riobamba 750, 1°piso",
          });
        })
    );
    it.live(
      "replaces an intersection address and corrects barrio when geocoder confirms official barrio",
      () =>
        Effect.gen(function* () {
          const { db, inserts, venues } = fakeDb([
            {
              id: uuid(1),
              name: "Plaza de Mayo",
              address: "Av. Hipólito Yrigoyen y Bolívar",
              neighborhood: "San Nicolás",
            },
          ]);
          const geocode = geocoded(
            "Ciudad Autónoma de Buenos Aires",
            "Monserrat",
            "Avenida Hipólito Yrigoyen",
            "500"
          );
          const result = yield* run(
            db,
            request({
              venue_id: uuid(1),
              name: "Plaza de Mayo",
              address: "Av. Hipólito Yrigoyen 500, CABA",
              neighborhood: "Monserrat",
            }),
            geocode
          );
          expect(result).toMatchObject({
            outcome: "existing",
            match: "venue_id",
            venue: {
              id: uuid(1),
              address: "Av. Hipólito Yrigoyen 500, CABA",
              neighborhood: "Monserrat",
            },
            corrected: {
              address: {
                from: "Av. Hipólito Yrigoyen y Bolívar",
                to: "Av. Hipólito Yrigoyen 500, CABA",
              },
              neighborhood: { from: "San Nicolás", to: "Monserrat" },
            },
          });
          expect(venues[0].neighborhood).toBe("Monserrat");
          expect(inserts).toHaveLength(1);
        })
    );
    it.live(
      "refuses venue_id when target missing, has a different numbered address, has a same-named numbered duplicate, or geocoder disagrees",
      () =>
        Effect.gen(function* () {
          expect(
            yield* run(fakeDb([]).db, request({ venue_id: uuid(9) }))
          ).toMatchObject({
            outcome: "rejected",
            reasons: ["Selected venue_id does not exist"],
          });

          const moved = fakeDb([
            {
              id: uuid(1),
              name: "Sala Sintética",
              address: "Otra 99",
              neighborhood: "Almagro",
            },
          ]);
          expect(
            yield* run(moved.db, request({ venue_id: uuid(1) }))
          ).toMatchObject({
            outcome: "ambiguous",
            candidates: [
              {
                id: uuid(1),
                why: "target venue has a different numbered address",
              },
            ],
          });

          const dup = fakeDb([
            {
              id: uuid(1),
              name: "Sala Sintética",
              address: null,
              neighborhood: null,
            },
            {
              id: uuid(2),
              name: "SALA SINTETICA",
              address: "Av. Ficticia 1234",
              neighborhood: "Almagro",
            },
          ]);
          expect(
            yield* run(dup.db, request({ venue_id: uuid(1) }))
          ).toMatchObject({
            outcome: "ambiguous",
            candidates: [{ id: uuid(2), why: "same name and address" }],
          });

          const wrongBarrio = fakeDb([
            {
              id: uuid(1),
              name: "Sala Sintética",
              address: "Av. Ficticia 1234",
              neighborhood: "Boedo",
            },
          ]);
          expect(
            yield* run(
              wrongBarrio.db,
              request({ venue_id: uuid(1), neighborhood: "Almagro" }),
              geocoded("Ciudad Autónoma de Buenos Aires", "Boedo")
            )
          ).toMatchObject({
            outcome: "ambiguous",
            reasons: [expect.stringMatching(/Nominatim.*Boedo.*Almagro/)],
          });
          expect([
            ...moved.inserts,
            ...dup.inserts,
            ...wrongBarrio.inserts,
          ]).toHaveLength(0);
        })
    );
  });
  it.live.each(["Av. Sarmiento 2715", "Sarmiento Av. 2715"])(
    "does not flag %s and plain Sarmiento as the same catalog address",
    (address) =>
      Effect.gen(function* () {
        const { db } = fakeDb([
          {
            id: "v1",
            name: "Centro Cultural Ficticio",
            address: "Sarmiento 2715",
            neighborhood: "Balvanera",
          },
        ]);
        expect(
          yield* run(
            db,
            request({ address, neighborhood: "Palermo" }),
            geocoded(
              "Ciudad Autónoma de Buenos Aires",
              "Palermo",
              "Avenida Presidente Sarmiento",
              "2715"
            )
          )
        ).toMatchObject({
          outcome: "created",
          venue: { neighborhood: "Palermo" },
        });
      })
  );
  it.live(
    "rejects addresses outside the city and invalid barrios, and derives a missing barrio",
    () =>
      Effect.gen(function* () {
        const { db, inserts } = fakeDb([]);
        expect(
          yield* run(db, request(), geocoded("Buenos Aires", "Vicente López"))
        ).toMatchObject({ outcome: "rejected" });
        expect(
          yield* run(db, request({ neighborhood: "Olivos" }))
        ).toMatchObject({
          outcome: "rejected",
        });
        expect(
          yield* run(db, request({ neighborhood: "Villa" }))
        ).toMatchObject({
          outcome: "rejected",
        });
        expect(
          yield* run(db, request({ neighborhood: null }), () =>
            Effect.succeed(null)
          )
        ).toMatchObject({ outcome: "rejected" });
        expect(inserts).toHaveLength(0);
        expect(yield* run(db, request({ neighborhood: null }))).toMatchObject({
          outcome: "created",
          venue: { neighborhood: "Almagro" },
        });
      })
  );
  it.live(
    "recovers a city address whose house number the plain search read as a province postcode",
    () =>
      Effect.gen(function* () {
        // Shaped like Nominatim's answers for "Godoy Cruz 1631": plain → the street in Pilar (postcode 1631), biased → Palermo.
        const pilar = {
          lat: "-34.45",
          lon: "-58.91",
          display_name: "Godoy Cruz, Pilar, Buenos Aires, B1631, Argentina",
          address: {
            road: "Godoy Cruz",
            town: "Pilar",
            state: "Buenos Aires",
            postcode: "B1631",
            country_code: "ar",
          },
          extratags: null,
        };
        const palermo = {
          lat: "-34.58",
          lon: "-58.43",
          display_name:
            "1631, Godoy Cruz, Palermo, Buenos Aires, Ciudad Autónoma de Buenos Aires, Argentina",
          address: {
            house_number: "1631",
            road: "Godoy Cruz",
            suburb: "Palermo",
            state: "Ciudad Autónoma de Buenos Aires",
            country_code: "ar",
          },
          extratags: null,
        };
        const fetch = vi.fn(
          async (url: string) =>
            new Response(
              JSON.stringify([
                new URL(url).searchParams.has("viewbox") ? palermo : pilar,
              ]),
              { status: 200 }
            )
        );
        vi.stubGlobal("fetch", fetch);
        const { db } = fakeDb([]);
        // Use the real default searchNominatimEffect path with zero city-bias sleep.
        expect(
          yield* resolveIntakeVenueEffect(
            db,
            request({
              name: "Strummer Sintético",
              address: "Godoy Cruz 1631",
              neighborhood: null,
            }),
            { geocode: makeNominatimGeocode(0), cityLookup: lookupUsig }
          )
        ).toMatchObject({
          outcome: "created",
          venue: { neighborhood: "Palermo" },
          warnings: [],
        });
        expect(
          fetch.mock.calls.map((call) =>
            new URL(call[0]).searchParams.get("viewbox")
          )
        ).toEqual([null, "-58.5315,-34.5265,-58.3350,-34.7056"]);
      })
  );
  it.effect("waits 1000ms before the default city-biased Nominatim retry", () =>
    Effect.gen(function* () {
      const pilar = {
        lat: "-34.45",
        lon: "-58.91",
        display_name: "Godoy Cruz, Pilar, Buenos Aires, B1631, Argentina",
        address: {
          road: "Godoy Cruz",
          town: "Pilar",
          state: "Buenos Aires",
          postcode: "B1631",
          country_code: "ar",
        },
        extratags: null,
      };
      const palermo = {
        lat: "-34.58",
        lon: "-58.43",
        display_name:
          "1631, Godoy Cruz, Palermo, Buenos Aires, Ciudad Autónoma de Buenos Aires, Argentina",
        address: {
          house_number: "1631",
          road: "Godoy Cruz",
          suburb: "Palermo",
          state: "Ciudad Autónoma de Buenos Aires",
          country_code: "ar",
        },
        extratags: null,
      };
      const fetch = vi.fn(
        async (url: string) =>
          new Response(
            JSON.stringify([
              new URL(url).searchParams.has("viewbox") ? palermo : pilar,
            ]),
            { status: 200 }
          )
      );
      vi.stubGlobal("fetch", fetch);
      const { db } = fakeDb([]);
      const fiber = yield* Effect.forkChild(
        resolveIntakeVenueEffect(
          db,
          request({
            name: "Strummer Sintético",
            address: "Godoy Cruz 1631",
            neighborhood: null,
          })
        )
      );
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      // Wait for the microtask fetch to settle into the 1000ms sleep.
      yield* Effect.promise(() => Promise.resolve());
      expect(fetch).toHaveBeenCalledTimes(1);
      yield* TestClock.adjust("999 millis");
      expect(fetch).toHaveBeenCalledTimes(1);
      yield* TestClock.adjust("1 millis");
      const result = yield* Fiber.join(fiber);
      expect(result).toMatchObject({
        outcome: "created",
        venue: { neighborhood: "Palermo" },
      });
      expect(fetch).toHaveBeenCalledTimes(2);
    })
  );
  describe("numbered CABA addresses and USIG fallback", () => {
    function providers(
      osm: NominatimResult["address"],
      normalized: unknown[] | (() => Response) = [],
      barrio = ""
    ) {
      const fetch = vi.fn(async (raw: string) => {
        const url = new URL(raw);
        if (url.hostname === "nominatim.openstreetmap.org")
          return Response.json([
            { lat: "0", lon: "0", display_name: "synthetic", address: osm },
          ]);
        if (
          url.hostname === "servicios.usig.buenosaires.gob.ar" &&
          url.pathname === "/normalizar"
        ) {
          return typeof normalized === "function"
            ? normalized()
            : Response.json({ direccionesNormalizadas: normalized });
        }
        if (
          url.hostname === "ws.usig.buenosaires.gob.ar" &&
          url.pathname === "/datos_utiles"
        )
          return Response.json({ barrio });
        throw new Error(`Unexpected geocoder ${raw}`);
      });
      vi.stubGlobal("fetch", fetch);
      return () => fetch.mock.calls.map(([url]) => new URL(url));
    }
    const inCaba = {
      state: "Ciudad Autónoma de Buenos Aires",
      country_code: "ar",
    };
    const province = { state: "Buenos Aires", country_code: "ar" };
    const usig = (
      nombre_calle: string,
      altura: number,
      cod_partido = "caba",
      cod_calle = 101
    ) => ({ nombre_calle, altura, cod_partido, cod_calle });
    const resolve = (
      address: string,
      neighborhood: VenueRequest["neighborhood"] = null,
      confirms?: string
    ) => {
      const { db, inserts } = fakeDb([]);
      const evidence = confirms
        ? [{ url: "https://example.org/sala", confirms }]
        : undefined;
      return {
        result: resolveIntakeVenueEffect(
          db,
          request({ address, neighborhood, ...(evidence && { evidence }) }),
          { geocode: makeNominatimGeocode(0), cityLookup: lookupUsig }
        ),
        inserts,
      };
    };
    it.live.each(["HUMBERTO 1° 3500, CABA", "Humberto Primo 3500, CABA"])(
      "confirms %s through USIG without flagging a venue at another height",
      (address) =>
        Effect.gen(function* () {
          const urls = providers(inCaba, [usig("HUMBERTO 1°", 3500)], "Boedo");
          const { db } = fakeDb([
            {
              id: "v1",
              name: "Teatro Ficticio",
              address: "Humberto 1º 480",
              neighborhood: "San Cristóbal",
            },
          ]);
          expect(
            yield* resolveIntakeVenueEffect(
              db,
              request({ address, neighborhood: null }),
              { geocode: makeNominatimGeocode(0), cityLookup: lookupUsig }
            )
          ).toMatchObject({
            outcome: "created",
            venue: { address, neighborhood: "Boedo" },
          });
          expect(
            urls()
              .find((url) => url.pathname === "/datos_utiles")
              ?.searchParams.get("altura")
          ).toBe("3500");
        })
    );

    it.live.each([usig("HUMBERTO 1°", 480), usig("HUMBERTO 1°", 3500, "otra")])(
      "rejects a numbered street when USIG returns a different height or city (%j)",
      (candidate) =>
        Effect.gen(function* () {
          const urls = providers(inCaba, [candidate], "Boedo");
          const { result, inserts } = resolve("Humberto Primo 3500, CABA");
          expect(yield* result).toMatchObject({ outcome: "rejected" });
          expect(inserts).toHaveLength(0);
          expect(urls().map((url) => url.pathname)).not.toContain(
            "/datos_utiles"
          );
        })
    );

    const brandsen = {
      ...province,
      road: "Avenida Roque Sáenz Peña",
      house_number: "943",
      town: "Brandsen",
    };
    const diagonal = "SAENZ PEÑA, ROQUE, PRES. DIAGONAL NORTE AV.";
    const otherRoad = { ...province, road: "Avenida 58", house_number: "2715" };

    it.live(
      "holds the exact Brandsen namesake without CABA in the address or evidence",
      () =>
        Effect.gen(function* () {
          const urls = providers(
            brandsen,
            [usig(diagonal, 943)],
            "San Nicolas"
          );
          const { result, inserts } = resolve(
            "Av. Roque Sáenz Peña 943",
            "San Nicolás"
          );
          expect(yield* result).toMatchObject({
            outcome: "ambiguous",
            reasons: [expect.stringContaining("Brandsen")],
          });
          expect(inserts).toHaveLength(0);
          expect(urls().map((url) => url.pathname)).toEqual(["/search"]);
        })
    );

    it.live.each([
      [
        "Av. Belgrano 1234",
        "Avenida Belgrano",
        "La web confirma Av. Belgrano 1234",
      ],
      ["Belgrano 1234", "Belgrano", "La sala queda en Belgrano 1234"],
      ["Palermo 1234", "Palermo", "El sitio da la dirección Palermo n.º 1234"],
    ])(
      "does not use street words from %s as evidence of the city",
      ([address, road, confirms]) =>
        Effect.gen(function* () {
          const urls = providers(
            { ...province, road, house_number: "1234", town: "Brandsen" },
            [usig(road, 1234)],
            "Monserrat"
          );
          const { result, inserts } = resolve(address, null, confirms);
          expect(yield* result).toMatchObject({
            outcome: "ambiguous",
            reasons: [expect.stringContaining("Brandsen")],
          });
          expect(inserts).toHaveLength(0);
          expect(urls().map((url) => url.pathname)).toEqual(["/search"]);
        })
    );

    it.live.each([
      ["Av. Roque Sáenz Peña 943, CABA", undefined],
      ["Av. Roque Sáenz Peña 943, Capital Federal", undefined],
      ["Av. Roque Sáenz Peña 943, Ciudad de Buenos Aires", undefined],
      ["Av. Roque Sáenz Peña 943, San Nicolás", undefined],
      ["Av. Roque Sáenz Peña 943", "Sala en el barrio de San Nicolás"],
      ["Av. Roque Sáenz Peña 943", "Sala en San Nicolás, CABA"],
      [
        "Av. Roque Sáenz Peña 943",
        "Av. Roque Sáenz Peña 943, San Nicolás, C.A.B.A.",
      ],
      [
        "Av. Roque Sáenz Peña 943",
        "La sala queda en la Ciudad Autónoma de Buenos Aires",
      ],
    ] as const)(
      "can confirm %s when the address or evidence identifies the city",
      ([address, evidence]) =>
        Effect.gen(function* () {
          const urls = providers(
            brandsen,
            [usig(diagonal, 943)],
            "San Nicolas"
          );
          expect(yield* resolve(address, null, evidence).result).toMatchObject({
            outcome: "created",
            venue: { address, neighborhood: "San Nicolás" },
          });
          expect(urls()[1].searchParams.get("direccion")).toBe(
            "Av. Roque Sáenz Peña 943, CABA"
          );
        })
    );

    it.live(
      "does not replace an explicit Provincia locality even if other evidence says CABA",
      () =>
        Effect.gen(function* () {
          const urls = providers(
            brandsen,
            [usig(diagonal, 943)],
            "San Nicolas"
          );
          const { result, inserts } = resolve(
            "Av. Roque Sáenz Peña 943, Brandsen",
            null,
            "Sala en CABA"
          );
          expect(yield* result).toMatchObject({
            outcome: "ambiguous",
            reasons: [expect.stringContaining("Brandsen")],
          });
          expect(inserts).toHaveLength(0);
          expect(urls().map((url) => url.pathname)).toEqual(["/search"]);
        })
    );

    it.live("does not confirm an avenue with a same-named plain street", () =>
      Effect.gen(function* () {
        const urls = providers(
          { ...inCaba, road: "Maipú", house_number: "1200", suburb: "Retiro" },
          [usig("MAIPU", 1200)],
          "Retiro"
        );
        const { result, inserts } = resolve("Av. Maipú 1200", "Retiro");
        expect(yield* result).toMatchObject({ outcome: "rejected" });
        expect(inserts).toHaveLength(0);
        expect(urls().map((url) => url.pathname)).toEqual([
          "/search",
          "/search",
          "/normalizar",
        ]);
      })
    );

    it.live(
      "holds when USIG returns multiple distinct CABA street codes for the same key",
      () =>
        Effect.gen(function* () {
          const urls = providers(
            otherRoad,
            [
              usig("SARMIENTO AV.", 2715),
              usig("SARMIENTO AV.", 2715, "caba", 102),
            ],
            "Palermo"
          );
          const { result, inserts } = resolve("Av. Sarmiento 2715", "Palermo");
          expect(yield* result).toMatchObject({
            outcome: "ambiguous",
            reasons: [expect.stringContaining("more than one CABA street")],
          });
          expect(inserts).toHaveLength(0);
          expect(urls().at(-1)?.pathname).toBe("/normalizar");
        })
    );

    it.live.each([
      [
        "timeout",
        () => {
          throw new DOMException("timed out", "TimeoutError");
        },
      ],
      ["HTTP error", () => new Response(null, { status: 503 })],
      ["bad JSON", () => new Response("not JSON")],
      [
        "oversized JSON",
        () =>
          Response.json({
            direccionesNormalizadas: [usig("SARMIENTO AV.", 2715)],
            padding: "x".repeat(256 * 1024),
          }),
      ],
    ] as const)(
      "does not write on USIG %s without an exact Nominatim match",
      ([_name, response]) =>
        Effect.gen(function* () {
          const urls = providers(
            {
              ...inCaba,
              road: "Avenida Presidente Sarmiento",
              suburb: "Palermo",
            },
            response,
            "Palermo"
          );
          const { result, inserts } = resolve("Av. Sarmiento 2715", "Palermo");
          expect(yield* result).toMatchObject({
            outcome: "rejected",
            reasons: [expect.stringContaining("could not confirm")],
          });
          expect(inserts).toHaveLength(0);
          expect(urls().at(-1)?.pathname).toBe("/normalizar");
        })
    );

    it.live(
      "holds without writing when the stated barrio conflicts with USIG",
      () =>
        Effect.gen(function* () {
          providers(otherRoad, [usig("SARMIENTO AV.", 2715)], "Palermo");
          const { result, inserts } = resolve(
            "Av. Sarmiento 2715",
            "Balvanera"
          );
          expect(yield* result).toMatchObject({
            outcome: "ambiguous",
            reasons: [expect.stringMatching(/Palermo.*Balvanera/)],
          });
          expect(inserts).toHaveLength(0);
        })
    );

    it.live(
      "holds when USIG finds the exact address in both CABA and Provincia without an explicit locality",
      () =>
        Effect.gen(function* () {
          const urls = providers(
            { ...province, road: "Avenida 58", house_number: "943" },
            [
              usig("ROQUE SAENZ PEÑA AV.", 943, "brandsen"),
              usig(diagonal, 943),
            ],
            "San Nicolás"
          );
          const address = "Av. Roque Sáenz Peña 943";
          const { result, inserts } = resolve(address, "San Nicolás");
          expect(yield* result).toMatchObject({
            outcome: "ambiguous",
            reasons: [expect.stringMatching(/CABA.*Provincia/)],
          });
          expect(inserts).toHaveLength(0);
          expect(urls().at(-1)?.pathname).toBe("/normalizar");

          expect(yield* resolve(`${address}, CABA`).result).toMatchObject({
            outcome: "created",
            venue: { neighborhood: "San Nicolás" },
          });
          expect(
            yield* resolve(
              address,
              null,
              "La sala queda en el barrio de San Nicolás"
            ).result
          ).toMatchObject({
            outcome: "created",
            venue: { neighborhood: "San Nicolás" },
          });
        })
    );

    it.live.each([
      [
        "Av. Sarmiento 2715",
        { ...province, road: "Avenida 58", house_number: "2715" },
        "SARMIENTO AV.",
        2715,
        "Palermo",
        "Palermo",
      ],
      [
        "Av. Rivadavia 1499",
        { ...province, road: "Rivadavia", postcode: "1499" },
        "RIVADAVIA AV.",
        1499,
        "San Nicolas",
        "San Nicolás",
      ],
    ] as const)(
      "recovers %s only with a matching CABA street and height",
      ([address, osm, street, number, reported, neighborhood]) =>
        Effect.gen(function* () {
          const urls = providers(
            osm,
            [usig(street, number + 1, "brandsen"), usig(street, number)],
            reported
          );
          const { result, inserts } = resolve(address);
          expect(yield* result).toMatchObject({
            outcome: "created",
            venue: { address, neighborhood },
            warnings: [],
          });
          expect(inserts[1].row.notes).toContain(
            '"neighborhood_method":"usig"'
          );
          const [normalized, area] = urls().slice(-2);
          expect(normalized.searchParams.get("direccion")).toBe(address);
          expect([...area.searchParams]).toEqual([
            ["calle", street],
            ["altura", String(number)],
          ]);
        })
    );

    it.live.each([
      ["Sarmiento 2715", "Sarmiento", "2715", "Balvanera"],
      [
        "Diagonal Norte 943",
        "Avenida Presidente Roque Sáenz Peña",
        "943",
        "San Nicolás",
      ],
      [
        "Av. Raúl Scalabrini Ortiz 343",
        "Avenida Raúl Scalabrini Ortiz",
        "343",
        "Villa Crespo",
      ],
      ["Chacabuco 875", "Chacabuco", "875", "San Telmo"],
    ])(
      "keeps an exact city result for %s without consulting USIG",
      ([address, road, house_number, suburb]) =>
        Effect.gen(function* () {
          const urls = providers({ ...inCaba, road, house_number, suburb });
          expect(yield* resolve(address).result).toMatchObject({
            outcome: "created",
            venue: { neighborhood: suburb },
            warnings: [],
          });
          expect(urls().map((url) => url.hostname)).toEqual([
            "nominatim.openstreetmap.org",
          ]);
        })
    );

    it.live.each([
      ["Av. Maipú 1200, Vicente López", "Avenida Maipú", undefined],
    ] as const)(
      "never swaps an explicitly qualified suburb for a CABA namesake: %s",
      ([address, road, house_number]) =>
        Effect.gen(function* () {
          const urls = providers({ ...province, road, house_number });
          const { result, inserts } = resolve(address, "San Nicolás");
          expect(yield* result).toMatchObject({
            outcome: "rejected",
            reasons: [expect.stringContaining("outside the city")],
          });
          expect(inserts).toHaveLength(0);
          expect(
            urls().every(
              (url) =>
                url.searchParams.get("q") ===
                `${address} Buenos Aires Argentina`
            )
          ).toBe(true);
        })
    );

    it.live(
      "rejects a fuzzy street, a different height, and a province result even with a stated barrio",
      () =>
        Effect.gen(function* () {
          const canonical = "SAENZ PEÑA, ROQUE, PRES. DIAGONAL NORTE AV.";
          const urls = providers(
            {
              ...province,
              road: "Avenida Roque Sáenz Peña",
              house_number: "943",
            },
            [
              usig("OTRA AV.", 943),
              usig(canonical, 944),
              usig(canonical, 943, "brandsen"),
            ],
            "San Nicolás"
          );
          const { result, inserts } = resolve(
            "Av. Roque Sáenz Peña 943, CABA",
            "San Nicolás"
          );
          expect(yield* result).toMatchObject({
            outcome: "rejected",
            reasons: [expect.stringContaining("outside the city")],
          });
          expect(inserts).toHaveLength(0);
          expect(urls().map((url) => url.pathname)).toEqual([
            "/search",
            "/normalizar",
          ]);
        })
    );
  });

  it.live(
    "holds an exact suburban street and number even when a city street of the same name exists",
    () =>
      Effect.gen(function* () {
        const geocode = vi.fn(
          (_query: string, options?: { cityBias?: boolean }) =>
            (options?.cityBias
              ? geocoded(
                  "Ciudad Autónoma de Buenos Aires",
                  "Recoleta",
                  "Avenida Santa Fe",
                  "1234"
                )
              : geocoded(
                  "Buenos Aires",
                  "Martínez",
                  "Avenida Santa Fe",
                  "1234"
                ))()
        );
        const { db, inserts } = fakeDb([]);
        expect(
          yield* run(
            db,
            request({ address: "Av. Santa Fe 1234", neighborhood: null }),
            geocode
          )
        ).toMatchObject({
          outcome: "ambiguous",
          reasons: [
            expect.stringContaining("outside the city of Buenos Aires"),
          ],
        });
        expect(geocode).toHaveBeenCalledTimes(1);
        expect(inserts).toHaveLength(0);
      })
  );
  it.live(
    "holds an exact suburban result on the biased retry before looking for a CABA namesake",
    () =>
      Effect.gen(function* () {
        const geocode: Geocode = (_query, options) =>
          geocoded(
            "Buenos Aires",
            "Martínez",
            "Avenida Santa Fe",
            options?.cityBias ? "1234" : ""
          )();
        const cityLookup = vi.fn(() => Effect.succeed("Recoleta" as const));
        const { db, inserts } = fakeDb([]);
        const result = yield* resolveIntakeVenueEffect(
          db,
          request({ address: "Av. Santa Fe 1234", neighborhood: null }),
          { geocode, cityLookup }
        );
        expect(result).toMatchObject({
          outcome: "ambiguous",
          reasons: [expect.stringContaining("outside the city")],
        });
        expect(cityLookup).not.toHaveBeenCalled();
        expect(inserts).toHaveLength(0);
      })
  );
  it.live(
    "rejects an address the city-biased search still places outside the city, as with a supplied locality",
    () =>
      Effect.gen(function* () {
        const geocode = vi.fn(() =>
          geocoded("Buenos Aires", "Martínez", "Avenida Santa Fe", "")()
        );
        expect(
          yield* run(
            fakeDb([]).db,
            request({ address: "Av. Santa Fe 1234, Martínez" }),
            geocode
          )
        ).toMatchObject({
          outcome: "rejected",
          reasons: [expect.stringContaining("outside the city")],
        });
        expect(geocode).toHaveBeenCalledTimes(2);
        expect(geocode).toHaveBeenLastCalledWith(
          "Av. Santa Fe 1234, Martínez",
          {
            cityBias: true,
          }
        );
      })
  );
  it.live(
    "does not treat a city street without the requested house number as confirmation",
    () =>
      Effect.gen(function* () {
        const geocode = vi.fn(
          (_query: string, options?: { cityBias?: boolean }) =>
            (options?.cityBias
              ? geocoded(
                  "Ciudad Autónoma de Buenos Aires",
                  "Almagro",
                  "Avenida Ficticia",
                  ""
                )
              : () => Effect.succeed(null))()
        );
        const { db, inserts } = fakeDb([]);
        for (const neighborhood of [null, "Almagro"]) {
          expect(
            yield* run(db, request({ neighborhood }), geocode)
          ).toMatchObject({
            outcome: "rejected",
            reasons: [expect.stringContaining("could not confirm")],
          });
        }
        expect(inserts).toHaveLength(0);
        expect(geocode).toHaveBeenCalledTimes(4);
      })
  );
  it.live("rejects a geocoder outage without writing", () =>
    Effect.gen(function* () {
      const { db, inserts } = fakeDb([]);
      expect(
        yield* run(db, request(), () =>
          Effect.fail(
            new ImportOperationError({
              operation: "nominatim",
              message: "timeout",
            })
          )
        )
      ).toMatchObject({ outcome: "rejected" });
      expect(inserts).toHaveLength(0);
    })
  );
  it.live.each([
    { address: "Av. Ficticia 1234, CABA", neighborhood: "Almagro" },
    { address: "Av. Ficticia 1234, Almagro", neighborhood: null },
    { address: "Av. Ficticia 1234, Almagro", neighborhood: "Boedo" },
  ])(
    "holds a stated barrio contradicted by the exact Nominatim suburb: %j",
    (input) =>
      Effect.gen(function* () {
        const { db, inserts } = fakeDb([]);
        expect(
          yield* run(
            db,
            request(input),
            geocoded("Ciudad Autónoma de Buenos Aires", "Boedo")
          )
        ).toMatchObject({
          outcome: "ambiguous",
          reasons: [expect.stringMatching(/Nominatim.*Boedo.*Almagro/)],
        });
        expect(inserts).toHaveLength(0);
      })
  );
  it.live(
    "keeps the stated barrio when only the informal Nominatim neighbourhood disagrees",
    () =>
      Effect.gen(function* () {
        const geocode = geocoded(
          "Ciudad Autónoma de Buenos Aires",
          "Almagro",
          undefined,
          undefined,
          "Boedo"
        );
        expect(yield* run(fakeDb([]).db, request(), geocode)).toMatchObject({
          outcome: "created",
          venue: { neighborhood: "Almagro" },
          warnings: [expect.stringContaining("Boedo")],
        });
      })
  );
  it.live(
    "fails on a database outage instead of creating a possible duplicate",
    () =>
      Effect.gen(function* () {
        const { db, inserts } = fakeDb([], { failReads: true });
        expect(
          yield* Effect.map(Effect.flip(run(db, request())), (error) =>
            error instanceof Error ? error.message : String(error)
          )
        ).toMatch("database unavailable");
        expect(inserts).toHaveLength(0);
      })
  );
});

describe("held venue backlog", () => {
  const payload = (overrides: Record<string, unknown>) => ({
    name: "Synthetic",
    date: "2026-11-20",
    time: null,
    venue_name: "Sala Sintética",
    venue_id: null,
    issues: [],
    ...overrides,
  });
  const row = (id: string, overrides: Record<string, unknown> = {}) => ({
    id,
    revision: 1,
    updated_at: "2026-11-14T12:00:00Z",
    payload: payload(overrides) as never,
  });
  const plan = (
    candidate_id: string,
    action: string,
    reasons: string[],
    receipt: unknown = null
  ) => ({
    candidate_id,
    revision: 1,
    action,
    reasons,
    receipt,
    created_at: "2026-11-14T12:00:00Z",
  });
  it("groups future unpublished candidates by venue and marks venue-only holds", () => {
    const groups = groupHeldByVenue(
      [
        row("a", { date: "2026-11-21" }),
        row("b", { venue_name: "SALA sintética" }),
        row("past", { date: "2026-11-01" }),
        row("published", { venue_id: "v1", venue_name: "Otra" }),
        row("ready", { venue_id: "v2", venue_name: "Lista" }),
        row("olivos", {
          venue_name: "Bar Olivos",
          issues: ["Verified outside supported CABA geography: Olivos"],
        }),
        row("conflict", { venue_name: "Bar Olivos" }),
        row("skipped", {
          venue_name: "Bar Ambiguo",
          issues: [
            "Low-yield ambiguous venue (skipped): addressless legacy alias on 1-off venue",
          ],
        }),
      ],
      [
        plan("a", "held", ["Venue must be resolved before publishing"]),
        plan("b", "held", ["Venue must be resolved before publishing"]),
        plan("published", "create", [], { event_id: "e" }),
        plan("ready", "create", []),
        plan("olivos", "held", [
          "Venue must be resolved before publishing",
          "Verified outside supported CABA geography: Olivos",
        ]),
        plan("conflict", "held", [
          "Venue must be resolved before publishing",
          "Conflicting times in flyer",
        ]),
        plan("skipped", "held", [
          "Venue must be resolved before publishing",
          "Low-yield ambiguous venue (skipped): addressless legacy alias on 1-off venue",
        ]),
      ],
      "2026-11-14"
    );
    expect(
      groups.map((group) => [
        group.venue_name,
        group.venue_only,
        group.candidates.map((item) => item.id),
      ])
    ).toEqual([
      ["Sala Sintética", 2, ["b", "a"]],
      ["Bar Olivos", 0, ["olivos", "conflict"]],
      ["Bar Ambiguo", 0, ["skipped"]],
    ]);
  });
});
