import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { D1Database } from "@cloudflare/workers-types";
import type { Miniflare } from "miniflare";

import { applyAllD1Migrations, startD1Miniflare } from "./d1.ts";

let templateDir: string | undefined;

type TemplateSetupDeps = {
  readonly start?: (dir: string) => Promise<Miniflare>;
  readonly migrate?: (db: D1Database) => Promise<void>;
  readonly tmpRoot?: string;
};

export async function setupD1Template(
  deps: TemplateSetupDeps = {}
): Promise<string> {
  const start = deps.start ?? startD1Miniflare;
  const migrate = deps.migrate ?? applyAllD1Migrations;
  const rootDir = deps.tmpRoot ?? (process.env.BA_D1_TMPDIR || tmpdir());
  const dir = await mkdtemp(join(rootDir, "ba-d1-template-"));
  let mf: Miniflare | undefined;
  try {
    mf = await start(dir);
    const db = (await mf.getD1Database("DB")) as unknown as D1Database;
    await migrate(db);
    await mf.dispose();
    mf = undefined;
  } catch (error) {
    await mf?.dispose().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
  templateDir = dir;
  process.env.BA_D1_TEMPLATE_PERSIST_DIR = dir;
  return dir;
}

export async function setup() {
  await setupD1Template();
}

export async function teardown() {
  delete process.env.BA_D1_TEMPLATE_PERSIST_DIR;
  if (templateDir) {
    const dir = templateDir;
    templateDir = undefined;
    await rm(dir, { recursive: true, force: true });
  }
}
