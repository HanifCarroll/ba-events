import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { stageResources } from "../src/shared/config/cloudflare-resources.ts";
import { EMBEDDING_TASK_LIMIT } from "../src/shared/lib/db/vector-sync.ts";

export function submitEmbeddingTask(
  task: "populate-embeddings" | "reembed-stale",
  args: string[]
) {
  const usage = `bun scripts/${task}.ts --staging|--production [--limit 1..${EMBEDDING_TASK_LIMIT}]`;
  if (args.length === 1 && args[0] === "--help") {
    console.log(usage);
    return;
  }
  const [target, flag, value] = args;
  const limit = flag === undefined ? EMBEDDING_TASK_LIMIT : Number(value);
  if (
    (target !== "--staging" && target !== "--production") ||
    (args.length !== 1 && (args.length !== 3 || flag !== "--limit")) ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > EMBEDDING_TASK_LIMIT
  ) {
    console.error(usage);
    process.exitCode = 1;
    return;
  }
  const resources = stageResources(
    target === "--staging" ? "staging" : "production"
  );
  const name = resources.workflows.catalogTask;
  const id = `${task}-${randomUUID()}`;
  const dir = mkdtempSync(join(tmpdir(), "ba-embedding-task-"));
  const config = join(dir, "wrangler.json");
  try {
    writeFileSync(
      config,
      JSON.stringify({
        name: resources.workers.jobs,
        account_id: resources.accountId,
        compatibility_date: resources.compatibilityDate,
        workflows: [
          {
            binding: "CATALOG_TASK",
            name,
            class_name: "CatalogTaskWorkflow",
          },
        ],
      })
    );
    const result = spawnSync(
      "bunx",
      [
        "--no-install",
        "wrangler",
        "workflows",
        "trigger",
        name,
        JSON.stringify({ task, limit }),
        "--config",
        config,
        "--id",
        id,
      ],
      { stdio: "inherit", timeout: 90_000 }
    );
    if (result.status !== 0) process.exitCode = 1;
    // A timeout can still mean the submission reached Cloudflare. Inspect this exact run before retrying.
    console.log(
      `Check instance ${id} for the outcome: CLOUDFLARE_ACCOUNT_ID=${resources.accountId} bunx wrangler workflows instances describe ${name} ${id}`
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
