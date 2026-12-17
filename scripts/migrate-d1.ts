import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { stageResources } from "../src/shared/config/cloudflare-resources.ts";

const target = process.argv[2];
if (target !== "--staging" && target !== "--production") {
  console.error("Usage: bun scripts/migrate-d1.ts --staging|--production");
  process.exit(1);
}

const stage = target === "--staging" ? "staging" : "production";
const resources = stageResources(stage);
const dir = mkdtempSync(join(tmpdir(), "ba-migrate-d1-"));
const configPath = join(dir, "wrangler.json");

try {
  writeFileSync(
    configPath,
    JSON.stringify({
      name: resources.workers.web,
      account_id: resources.accountId,
      compatibility_date: resources.compatibilityDate,
      d1_databases: [
        {
          binding: resources.d1.binding,
          database_name: resources.d1.name,
          database_id: resources.d1.id,
          migrations_dir: join(process.cwd(), resources.d1.migrationsDir),
        },
      ],
    })
  );

  const result = spawnSync(
    "bunx",
    [
      "--no-install",
      "wrangler",
      "d1",
      "migrations",
      "apply",
      resources.d1.name,
      "--remote",
      "--config",
      configPath,
    ],
    { stdio: "inherit" }
  );
  process.exit(result.status ?? 1);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
