import childProcess from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";

import type { Miniflare } from "miniflare";
import { expect, it, vi } from "vitest";

import { setupD1Template, teardown } from "./d1-global-setup.ts";
import { freshD1 } from "./d1.ts";

function templateDirs(): Set<string> {
  return new Set(
    readdirSync(tmpdir()).filter((name) => name.startsWith("ba-d1-template-"))
  );
}

// Bun sometimes fails to open workerd's fd-3 control pipe; freshD1 must retry instead of hanging or erroring.
it("retries a Miniflare start whose control pipe breaks", async () => {
  vi.stubGlobal("Bun", {});
  const spawn = childProcess.spawn;
  let spawns = 0;
  childProcess.spawn = ((...args: Parameters<typeof spawn>) => {
    const child = spawn(...args);
    if (spawns++ === 0)
      setImmediate(() =>
        child.stdio[3]?.emit(
          "error",
          Object.assign(new Error("Failed to connect"), { code: "ENOENT" })
        )
      );
    return child;
  }) as typeof spawn;
  try {
    const { db, dispose } = await freshD1();
    expect(await db.prepare("SELECT count(*) AS n FROM users").first("n")).toBe(
      0
    );
    await dispose();
  } finally {
    childProcess.spawn = spawn;
    vi.unstubAllGlobals();
  }
  expect(spawns).toBeGreaterThan(1);
}, 90_000);

it("cleans up the template directory when setup fails during start, migration, or final dispose", async () => {
  const before = templateDirs();
  const prevTemplate = process.env.BA_D1_TEMPLATE_PERSIST_DIR;
  try {
    await expect(
      setupD1Template({
        start: async () => {
          throw new Error("synthetic start failure");
        },
      })
    ).rejects.toThrow("synthetic start failure");
    expect(templateDirs()).toEqual(before);

    let migrationDisposed = 0;
    await expect(
      setupD1Template({
        start: async () =>
          ({
            getD1Database: async () => ({}),
            dispose: async () => {
              migrationDisposed++;
            },
          }) as unknown as Miniflare,
        migrate: async () => {
          throw new Error("synthetic migrate failure");
        },
      })
    ).rejects.toThrow("synthetic migrate failure");
    expect(migrationDisposed).toBe(1);
    expect(templateDirs()).toEqual(before);

    await expect(
      setupD1Template({
        start: async () =>
          ({
            getD1Database: async () => ({}),
            dispose: async () => {
              throw new Error("synthetic dispose failure");
            },
          }) as unknown as Miniflare,
        migrate: async () => undefined,
      })
    ).rejects.toThrow("synthetic dispose failure");
    expect(templateDirs()).toEqual(before);
    expect(process.env.BA_D1_TEMPLATE_PERSIST_DIR).toBe(prevTemplate);
  } finally {
    await teardown();
    if (prevTemplate !== undefined) {
      process.env.BA_D1_TEMPLATE_PERSIST_DIR = prevTemplate;
    }
  }
});

it("removes its copied temp directory on dispose, ignores double dispose, and leaves the template intact", async () => {
  const dirs = readdirSync(tmpdir()).filter((name) =>
    name.startsWith("ba-d1-")
  );
  const before = new Set(dirs);
  const { db, dispose } = await freshD1();
  expect(await db.prepare("SELECT count(*) AS n FROM users").first("n")).toBe(
    0
  );
  await dispose();
  await dispose(); // double-dispose is a safe no-op
  const after = readdirSync(tmpdir()).filter((name) =>
    name.startsWith("ba-d1-")
  );
  expect(after.filter((name) => !before.has(name))).toEqual([]);
  if (process.env.BA_D1_TEMPLATE_PERSIST_DIR) {
    expect(existsSync(process.env.BA_D1_TEMPLATE_PERSIST_DIR)).toBe(true);
  }
}, 90_000);
