/** Tests venue Instagram normalization, D1/HTML/Serper discovery, and guarded D1 batch backfill. */
import type { D1Database } from "@cloudflare/workers-types";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { freshD1 } from "../../../../tests/support/d1.ts";
import {
  discoverVenueInstagramFromSerper,
  enrichVenueInstagramsBatch,
  extractInstagramHandleFromHtml,
  instagramHandleMatchesVenue,
  matchVenueInstagramFromD1,
  normalizeInstagramHandle,
} from "./venue-instagram.ts";

let db: D1Database;
let dispose: () => Promise<void>;

beforeAll(async () => {
  ({ db, dispose } = await freshD1());
}, 60_000);

afterAll(async () => {
  await dispose();
});

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM event_source_evidence"),
    db.prepare("DELETE FROM intake_observations"),
    db.prepare("DELETE FROM intake_candidates"),
    db.prepare("DELETE FROM intake_runs"),
    db.prepare("DELETE FROM instagram_sources"),
    db.prepare("DELETE FROM events"),
    db.prepare("DELETE FROM venues"),
  ]);
});

describe("normalizeInstagramHandle", () => {
  it("normalizes @handles and URLs while rejecting non-profile paths and invalid syntax", () => {
    expect(normalizeInstagramHandle("@NicetoClub")).toBe("nicetoclub");
    expect(
      normalizeInstagramHandle("https://www.instagram.com/cine.gaumont/?hl=es")
    ).toBe("cine.gaumont");
    expect(normalizeInstagramHandle("instagr.am/ElCamarin_")).toBe(
      "elcamarin_"
    );
    expect(
      normalizeInstagramHandle("https://www.instagram.com/p/C8abc123/")
    ).toBeNull();
    expect(
      normalizeInstagramHandle("https://instagram.com/reel/xyz")
    ).toBeNull();
    expect(
      normalizeInstagramHandle("https://instagram.com/explore/tags/jazz")
    ).toBeNull();
    expect(normalizeInstagramHandle("bad..handle")).toBeNull();
    expect(normalizeInstagramHandle(".leadingdot")).toBeNull();
    expect(normalizeInstagramHandle("trailingdot.")).toBeNull();
  });
});

describe("extractInstagramHandleFromHtml", () => {
  it("prefers matching venue handles, ignores platform builders, and skips ambiguous footers", () => {
    const htmlWithPlatformAndVenue = `
      <html>
        <head><script type="application/ld+json">{"sameAs":["https://www.instagram.com/cafevinilo"]}</script></head>
        <body>
          <a href="https://www.instagram.com/wix">Wix</a>
          <a href="https://instagram.com/passline">Passline</a>
        </body>
      </html>`;
    expect(
      extractInstagramHandleFromHtml(htmlWithPlatformAndVenue, "Café Vinilo")
    ).toBe("cafevinilo");

    const singleHandleHtml =
      '<a href="https://www.instagram.com/espacio_custom/?utm_source=web">IG</a>';
    expect(
      extractInstagramHandleFromHtml(singleHandleHtml, "Centro Nuevo")
    ).toBe("espacio_custom");

    const ambiguousHtml = `
      <a href="https://www.instagram.com/sponsor_one">Sponsor 1</a>
      <a href="https://www.instagram.com/sponsor_two">Sponsor 2</a>`;
    expect(
      extractInstagramHandleFromHtml(ambiguousHtml, "Museo Local")
    ).toBeNull();
  });
});

describe("instagramHandleMatchesVenue", () => {
  it.each([
    ["feriaartesanalparquecentenario", "Parque Centenario"],
    ["feriaartesanalparquecentenario", "Anfiteatro del Parque Centenario"],
    ["feriaartesanalparquelezama", "Parque Lezama"],
    ["feriadelibrosplazaitalia", "Plaza Italia"],
  ])("rejects the fair account @%s for %s", (handle, venue) => {
    expect(instagramHandleMatchesVenue(handle, venue)).toBe(false);
  });

  it.each([
    ["feriademataderos", "Feria de Mataderos"],
    ["feriadelibrosplazaitalia", "Feria de Libros Plaza Italia"],
    ["baferialok", "BA Ferial"],
    ["ccmacedonia", "Centro Cultural Macedonia"],
    ["periferiateatro", "Teatro Periferia"],
  ])("accepts @%s for %s", (handle, venue) => {
    expect(instagramHandleMatchesVenue(handle, venue)).toBe(true);
  });
});

describe("fair accounts in website and search discovery", () => {
  const fair = "feriaartesanalparquecentenario";
  const link = (handle: string) =>
    `<a href="https://www.instagram.com/${handle}/">IG</a>`;
  const park = {
    id: "v-park",
    name: "Parque Centenario",
    neighborhood: "Caballito",
    address: null,
    website: null,
  };
  const search = (handles: string[]) => async () =>
    new Response(
      JSON.stringify({
        organic: handles.map((handle) => ({
          title: handle,
          link: `https://www.instagram.com/${handle}/`,
          snippet: "Caballito, Buenos Aires.",
        })),
      }),
      { status: 200 }
    );

  it("ignores a park website's only link when it is the fair's", () => {
    expect(extractInstagramHandleFromHtml(link(fair), park.name)).toBeNull();
    expect(
      extractInstagramHandleFromHtml(link(fair), `Anfiteatro del ${park.name}`)
    ).toBeNull();
    expect(
      extractInstagramHandleFromHtml(
        link("feriademataderos"),
        "Feria de Mataderos"
      )
    ).toBe("feriademataderos");
    expect(
      extractInstagramHandleFromHtml(link("espacio_custom"), "Centro Nuevo")
    ).toBe("espacio_custom");
  });

  it("never offers the fair to the search verifier or accepts it back", async () => {
    const verifyFn = vi.fn(async () => ({ handle: fair, confident: true }));
    const options = { serperApiKey: "test-key", verifyFn };

    expect(
      await discoverVenueInstagramFromSerper(park, {
        ...options,
        fetchFn: search([fair]),
      })
    ).toEqual({ handle: null });
    expect(verifyFn).not.toHaveBeenCalled();

    expect(
      await discoverVenueInstagramFromSerper(park, {
        ...options,
        fetchFn: search([fair, "vecinos_caballito"]),
      })
    ).toEqual({ handle: null });
    expect(verifyFn).toHaveBeenCalledWith(
      expect.objectContaining({
        candidates: [expect.objectContaining({ handle: "vecinos_caballito" })],
      })
    );

    expect(
      await discoverVenueInstagramFromSerper(park, {
        ...options,
        fetchFn: search([fair, "parquecentenario.ba"]),
      })
    ).toEqual({ handle: "parquecentenario.ba" });
  });

  it("leaves the park's handle empty after a batch run", async () => {
    await db
      .prepare(
        "INSERT INTO venues (id, name, neighborhood, website) VALUES ('v-park', 'Parque Centenario', 'Caballito', 'https://parque.example/')"
      )
      .run();
    const result = await enrichVenueInstagramsBatch(db, {
      limit: 1,
      scope: "all",
      serperApiKey: "test-key",
      fetchFn: async (input) =>
        String(input).includes("google.serper.dev")
          ? search([fair])()
          : new Response(link(fair), {
              status: 200,
              headers: { "content-type": "text/html" },
            }),
    });
    expect(result).toMatchObject({ selected: 1, updated: 0, notFound: 1 });
    expect(
      await db
        .prepare("SELECT instagram_handle FROM venues WHERE id = 'v-park'")
        .first()
    ).toEqual({ instagram_handle: null });
  });
});

describe("matchVenueInstagramFromD1", () => {
  it("matches verified venue-authority observations and unique instagram_sources while rejecting organizer accounts", async () => {
    await db.batch([
      db.prepare(
        "INSERT INTO venues (id, name, neighborhood) VALUES ('v-gaumont', 'Cine Gaumont', 'San Nicolás')"
      ),
      db.prepare(
        "INSERT INTO venues (id, name, neighborhood) VALUES ('v-cendas', 'Auditorio Espacio Cendas', 'Palermo')"
      ),
      db.prepare(
        "INSERT INTO venues (id, name, neighborhood) VALUES ('v-unlinked', 'Centro Cultural Macedonia', 'Balvanera')"
      ),
      db.prepare(
        "INSERT INTO instagram_sources (username, authority, enabled, qualification) VALUES ('cine.gaumont', 'venue', 1, 'ok')"
      ),
      db.prepare(
        "INSERT INTO instagram_sources (username, authority, enabled, qualification) VALUES ('parlantesholofonicos', 'venue', 1, 'ok')"
      ),
      db.prepare(
        "INSERT INTO instagram_sources (username, authority, enabled, qualification) VALUES ('ccmacedonia', 'venue', 1, 'ok')"
      ),
      db.prepare(
        "INSERT INTO events (id, name, starts_at, venue_id, source, status, scope) VALUES ('e-g', 'Winnipeg', '2030-01-10T20:00:00.000Z', 'v-gaumont', 'instagram', 'scheduled', 'in')"
      ),
      db.prepare(
        "INSERT INTO events (id, name, starts_at, venue_id, source, status, scope) VALUES ('e-c', 'Ciclo', '2030-01-11T20:00:00.000Z', 'v-cendas', 'instagram', 'scheduled', 'in')"
      ),
      db.prepare(
        "INSERT INTO intake_runs (id, local_date, state, reserved_usd, input) VALUES ('run-1', '2030-01-10', 'succeeded', 1.0, '{}')"
      ),
      db.prepare(
        "INSERT INTO intake_observations (id, run_id, post_id, source_username, post_url, caption, content_hash) VALUES ('o-g', 'run-1', 'p1', 'cine.gaumont', 'https://www.instagram.com/p/sc1/', 'Winnipeg', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')"
      ),
      db.prepare(
        "INSERT INTO intake_observations (id, run_id, post_id, source_username, post_url, caption, content_hash) VALUES ('o-c', 'run-1', 'p2', 'parlantesholofonicos', 'https://www.instagram.com/p/sc2/', 'Ciclo', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')"
      ),
      db.prepare(
        "INSERT INTO intake_candidates (id, revision, payload) VALUES ('cand-g', 1, '{}'), ('cand-c', 1, '{}')"
      ),
      db.prepare(
        "INSERT INTO event_source_evidence (event_id, candidate_id, observation_id, revision) VALUES ('e-g', 'cand-g', 'o-g', 1), ('e-c', 'cand-c', 'o-c', 1)"
      ),
    ]);

    const sourceSet = new Set([
      "cine.gaumont",
      "parlantesholofonicos",
      "ccmacedonia",
    ]);
    expect(
      await matchVenueInstagramFromD1(
        db,
        { id: "v-gaumont", name: "Cine Gaumont" },
        sourceSet
      )
    ).toBe("cine.gaumont");
    expect(
      await matchVenueInstagramFromD1(
        db,
        { id: "v-cendas", name: "Auditorio Espacio Cendas" },
        sourceSet
      )
    ).toBeNull();
    expect(
      await matchVenueInstagramFromD1(
        db,
        { id: "v-unlinked", name: "Centro Cultural Macedonia" },
        sourceSet
      )
    ).toBe("ccmacedonia");
  });

  it("does not give a park the account of the fair held there", async () => {
    const fair = "feriaartesanalparquecentenario";
    await db.batch([
      db.prepare(
        "INSERT INTO venues (id, name, neighborhood) VALUES ('v-park', 'Parque Centenario', 'Caballito')"
      ),
      db.prepare(
        `INSERT INTO instagram_sources (username, authority, enabled, qualification) VALUES ('${fair}', 'venue', 1, 'ok')`
      ),
      db.prepare(
        "INSERT INTO events (id, name, starts_at, venue_id, source, status, scope) VALUES ('e-fair', 'Feria Artesanal', '2030-01-12T13:00:00.000Z', 'v-park', 'instagram', 'scheduled', 'in')"
      ),
      db.prepare(
        "INSERT INTO intake_runs (id, local_date, state, reserved_usd, input) VALUES ('run-1', '2030-01-10', 'succeeded', 1.0, '{}')"
      ),
      db.prepare(
        `INSERT INTO intake_observations (id, run_id, post_id, source_username, post_url, caption, content_hash) VALUES ('o-fair', 'run-1', 'p1', '${fair}', 'https://www.instagram.com/p/sc1/', 'Feria', '${"a".repeat(64)}')`
      ),
      db.prepare(
        "INSERT INTO intake_candidates (id, revision, payload) VALUES ('cand-fair', 1, '{}')"
      ),
      db.prepare(
        "INSERT INTO event_source_evidence (event_id, candidate_id, observation_id, revision) VALUES ('e-fair', 'cand-fair', 'o-fair', 1)"
      ),
    ]);

    expect(
      await matchVenueInstagramFromD1(
        db,
        { id: "v-park", name: "Parque Centenario" },
        new Set([fair])
      )
    ).toBeNull();
  });
});

describe("discoverVenueInstagramFromSerper", () => {
  it("fast-matches corroborated handles, validates LLM picks against candidates, skips addresses, and reports 429", async () => {
    const venue = {
      id: "v-niceto",
      name: "Niceto Club",
      neighborhood: "Palermo",
      address: "Niceto Vega 5510",
      website: "https://nicetoclub.com/",
    };
    const verifyFn = vi.fn(async () => ({
      handle: "nicetoclub",
      confident: true,
    }));

    const fastRes = await discoverVenueInstagramFromSerper(venue, {
      serperApiKey: "test-key",
      verifyFn,
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            organic: [
              {
                title: "Niceto Club (@nicetoclub) • Instagram",
                link: "https://www.instagram.com/nicetoclub/",
                snippet: "Niceto Vega 5510, Palermo, Buenos Aires.",
              },
            ],
          }),
          { status: 200 }
        ),
    });
    expect(fastRes.handle).toBe("nicetoclub");
    expect(verifyFn).not.toHaveBeenCalled();

    // LLM pick must belong to the Serper candidate list
    const rejectedLlm = await discoverVenueInstagramFromSerper(
      {
        id: "v-art",
        name: "Sala Experimental",
        neighborhood: "Almagro",
        address: null,
        website: null,
      },
      {
        serperApiKey: "test-key",
        verifyFn: async () => ({
          handle: "hallucinated_account",
          confident: true,
        }),
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              organic: [
                {
                  title: "Sala Exp (@salaexp.ba)",
                  link: "https://www.instagram.com/salaexp.ba/",
                  snippet: "Teatro en Almagro.",
                },
              ],
            }),
            { status: 200 }
          ),
      }
    );
    expect(rejectedLlm.handle).toBeNull();

    const addrSkipped = await discoverVenueInstagramFromSerper(
      {
        id: "v-addr",
        name: "Suipacha 964",
        neighborhood: "Retiro",
        address: "Suipacha 964",
        website: null,
      },
      {
        serperApiKey: "test-key",
        fetchFn: async () => {
          throw new Error("Should not fetch");
        },
      }
    );
    expect(addrSkipped.handle).toBeNull();

    const rateLimited = await discoverVenueInstagramFromSerper(venue, {
      serperApiKey: "test-key",
      fetchFn: async () => new Response("rate limit", { status: 429 }),
    });
    expect(rateLimited).toEqual({ handle: null, serperExhausted: true });
  });
});

describe("enrichVenueInstagramsBatch", () => {
  it("discovers missing handles via D1, websites, and Serper, preserves existing handles, and halts Serper on 402/429", async () => {
    await db.batch([
      db.prepare(
        "INSERT INTO instagram_sources (username, authority, enabled, qualification) VALUES ('malba_ok', 'venue', 1, 'ok')"
      ),
      db.prepare(
        "INSERT INTO venues (id, name, neighborhood, website, instagram_handle) VALUES ('01-keep', 'Keep Venue', 'Palermo', null, 'already_set')"
      ),
      db.prepare(
        "INSERT INTO venues (id, name, neighborhood, website) VALUES ('02-d1', 'MALBA OK', 'Palermo', null)"
      ),
      db.prepare(
        "INSERT INTO venues (id, name, neighborhood, website) VALUES ('03-web', 'Sala Web', 'Almagro', 'https://salaweb.example/')"
      ),
      db.prepare(
        "INSERT INTO venues (id, name, neighborhood, website) VALUES ('04-serp', 'Jazz Club Sur', 'San Telmo', null)"
      ),
      db.prepare(
        "INSERT INTO venues (id, name, neighborhood, website) VALUES ('05-addr', 'Mario Bravo 1239', 'Almagro', null)"
      ),
    ]);

    let serperCalls = 0;
    const batch1 = await enrichVenueInstagramsBatch(db, {
      limit: 3,
      scope: "all",
      serperApiKey: "test-key",
      fetchFn: async (input) => {
        const url = String(input);
        if (url === "https://salaweb.example/") {
          return new Response(
            '<a href="https://www.instagram.com/salaweb.ba/">IG</a>',
            {
              status: 200,
              headers: { "content-type": "text/html" },
            }
          );
        }
        if (url.includes("google.serper.dev")) {
          serperCalls++;
          return new Response("quota exhausted", { status: 402 });
        }
        return new Response("", { status: 404 });
      },
    });

    expect(batch1).toEqual({
      selected: 3,
      updated: 2,
      fromD1: 1,
      fromWebsite: 1,
      fromSerper: 0,
      skippedAddress: 0,
      notFound: 1,
      serperExhausted: true,
      nextAfterId: "04-serp",
    });
    expect(serperCalls).toBe(1);

    const batch2 = await enrichVenueInstagramsBatch(db, {
      limit: 3,
      scope: "all",
      afterId: batch1.nextAfterId!,
      skipSerper: true,
    });
    expect(batch2.selected).toBe(1);
    expect(batch2.skippedAddress).toBe(1);
    expect(batch2.nextAfterId).toBeNull();

    const rows = await db
      .prepare(
        "SELECT id, instagram_handle FROM venues WHERE id IN ('01-keep', '02-d1', '03-web') ORDER BY id"
      )
      .all<{ id: string; instagram_handle: string | null }>();
    expect(rows.results).toEqual([
      { id: "01-keep", instagram_handle: "already_set" },
      { id: "02-d1", instagram_handle: "malba_ok" },
      { id: "03-web", instagram_handle: "salaweb.ba" },
    ]);
  });
});
