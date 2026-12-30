import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { D1Database } from "@cloudflare/workers-types";

import { applyAllD1Migrations, startD1Miniflare } from "./d1.ts";

let templateDir: string | undefined;

export async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "ba-d1-template-"));
  const mf = await startD1Miniflare(dir);
  try {
    const db = (await mf.getD1Database("DB")) as unknown as D1Database;
    await applyAllD1Migrations(db);
  } catch (error) {
    await mf.dispose().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
  await mf.dispose();
  templateDir = dir;
  process.env.BA_D1_TEMPLATE_PERSIST_DIR = dir;
}

export async function teardown() {
  delete process.env.BA_D1_TEMPLATE_PERSIST_DIR;
  if (templateDir) {
    const dir = templateDir;
    templateDir = undefined;
    await rm(dir, { recursive: true, force: true });
  }
}
