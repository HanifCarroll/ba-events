import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { CLOUDFLARE_STAGES } from "../src/shared/config/cloudflare-resources.ts";
import {
  PLACEHOLDER,
  unfilledProductionBindings,
} from "./check-production-bindings.ts";

describe("production binding guard (synthetic configs)", () => {
  it("refuses the D1 placeholder", () => {
    expect(
      unfilledProductionBindings({
        ...CLOUDFLARE_STAGES.production,
        d1: { ...CLOUDFLARE_STAGES.production.d1, id: PLACEHOLDER },
      })
    ).toEqual(["production D1 database_id is still the placeholder"]);
  });

  it("refuses staging resources in production config", () => {
    expect(
      unfilledProductionBindings({
        ...CLOUDFLARE_STAGES.production,
        r2: {
          ...CLOUDFLARE_STAGES.production.r2,
          artwork: "baeventos-artwork-staging",
        },
      })
    ).toEqual([
      'production resource "baeventos-artwork-staging" references -staging',
    ]);
  });

  it("refuses empty-string secret defaults in alchemy.run.ts", () => {
    expect(
      unfilledProductionBindings(
        CLOUDFLARE_STAGES.production,
        'const secret = () => Redacted.make(""); CLOUDFLARE_STAGES'
      )
    ).toEqual([
      "alchemy.run.ts must not default Worker secrets to empty strings",
    ]);
  });

  it("refuses to let Alchemy run migrations as well as Wrangler", () => {
    expect(
      unfilledProductionBindings(
        CLOUDFLARE_STAGES.production,
        'Cloudflare.D1.Database("DB", { name: CLOUDFLARE_STAGES.production.d1.name, migrations: "./migrations" })'
      )
    ).toEqual(["alchemy.run.ts must leave D1 migrations to Wrangler"]);
  });
});

describe("checked-in production Alchemy manifest", () => {
  it("binds baeventos-production and Vectorize with no staging drift and safe secrets", () => {
    const alchemySource = readFileSync(
      new URL("../alchemy.run.ts", import.meta.url),
      "utf8"
    );
    expect(
      unfilledProductionBindings(CLOUDFLARE_STAGES.production, alchemySource)
    ).toEqual([]);
    expect(alchemySource).toContain("SERPER_API_KEY");
    expect(alchemySource).toContain("TMDB_API_KEY");
  });
});
