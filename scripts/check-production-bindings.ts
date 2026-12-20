/**
 * Refuses a production deploy while the production Cloudflare resource manifest
 * or `alchemy.run.ts` still holds a D1 placeholder, binds a `-staging` resource,
 * or defaults Worker secrets to an empty string (which would overwrite
 * externally-managed Cloudflare Worker secrets), or lets Alchemy run D1
 * migrations a second time.
 *
 * Run by the CI deploy job before deploying: `bun scripts/check-production-bindings.ts`.
 */
import { readFileSync } from "node:fs";

import {
  CLOUDFLARE_STAGES,
  PLACEHOLDER_D1_ID,
  type CloudflareStageResources,
} from "../src/shared/config/cloudflare-resources.ts";

export const PLACEHOLDER = PLACEHOLDER_D1_ID;

export function unfilledProductionBindings(
  production: CloudflareStageResources = CLOUDFLARE_STAGES.production,
  alchemySource?: string
): string[] {
  const problems: string[] = [];

  if (production.d1.name !== "baeventos-production") {
    problems.push(
      `production D1 name must be "baeventos-production", got "${production.d1.name}"`
    );
  }
  if (!production.d1.id || production.d1.id === PLACEHOLDER) {
    problems.push("production D1 database_id is still the placeholder");
  }
  if (production.vectorize.indexName !== "baeventos-events") {
    problems.push(
      `production Vectorize index must be "baeventos-events", got "${production.vectorize.indexName}"`
    );
  }
  const prodValues = [
    production.canonicalHost,
    production.d1.name,
    production.vectorize.indexName,
    production.r2.artwork,
    production.r2.intakeEvidence,
    ...Object.values(production.workers),
    ...Object.values(production.workflows),
  ];
  for (const value of prodValues) {
    if (value.includes("-staging")) {
      problems.push(`production resource "${value}" references -staging`);
    }
  }

  if (alchemySource !== undefined) {
    // shortcut: checks direct properties, use a syntax check if the stack composes migration options.
    if (/\bmigrations["']?\s*:/u.test(alchemySource)) {
      problems.push("alchemy.run.ts must leave D1 migrations to Wrangler");
    }
    if (alchemySource.includes('Redacted.make("")')) {
      problems.push(
        "alchemy.run.ts must not default Worker secrets to empty strings"
      );
    }
    if (!alchemySource.includes("CLOUDFLARE_STAGES")) {
      problems.push(
        "alchemy.run.ts must source stage resource names from CLOUDFLARE_STAGES"
      );
    }
  }

  return problems;
}

if (import.meta.main) {
  const alchemySource = readFileSync(
    new URL("../alchemy.run.ts", import.meta.url),
    "utf8"
  );
  const problems = unfilledProductionBindings(
    CLOUDFLARE_STAGES.production,
    alchemySource
  );
  if (problems.length) {
    console.error(`Refusing to deploy: ${problems.join("; ")}.`);
    process.exit(1);
  }
  console.log(
    "Production Alchemy config and resource manifest bind baeventos-production."
  );
}
