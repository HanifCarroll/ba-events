import childProcess from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { D1Database } from "@cloudflare/workers-types";
import type { Miniflare } from "miniflare";
import { expect, it, vi } from "vitest";

import { setupD1Template, teardown } from "./d1-global-setup.ts";
import { freshD1, startD1WithRetries } from "./d1.ts";

function withPrivateTmpRoot<T>(fn: (root: string) => Promise<T>): Promise<T> {
  const root = mkdtempSync(join(tmpdir(), "ba-d1-test-"));
  const prevTmp = process.env.BA_D1_TMPDIR;
  process.env.BA_D1_TMPDIR = root;
  return fn(root).finally(() => {
    if (prevTmp === undefined)
      Reflect.deleteProperty(process.env, "BA_D1_TMPDIR");
    else process.env.BA_D1_TMPDIR = prevTmp;
    rmSync(root, { recursive: true, force: true });
  });
}

// Bun sometimes fails to open workerd's fd-3 control pipe; freshD1 must retry instead of hanging or erroring.
it("retries a Miniflare start whose control pipe breaks", async () => {
  vi.stubGlobal("Bun", {});
  const spawn = childProcess.spawn;
  let spawns = 0;
  childProcess.spawn = ((...args: Parameters<typeof spawn>) => {
    const child = spawn(...args);
    if (spawns++ === 0) {
      process.nextTick(() =>
        child.stdio[3]?.emit(
          "error",
          Object.assign(new Error("Failed to connect"), { code: "ENOENT" })
        )
      );
    }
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

it("retries concurrent Bun Miniflare starts without overlapping interceptors or leaking spawn hooks", async () => {
  vi.stubGlobal("Bun", {});
  const originalSpawn = childProcess.spawn;
  let spawns = 0;
  const wrappedSpawn = ((...args: Parameters<typeof originalSpawn>) => {
    const child = originalSpawn(...args);
    if (spawns++ === 0) {
      process.nextTick(() => {
        child.stdin?.emit(
          "error",
          Object.assign(new Error("broken stdin"), { code: "EPIPE" })
        );
        child.stdio[3]?.emit(
          "error",
          Object.assign(new Error("Failed to connect"), { code: "ENOENT" })
        );
      });
    }
    return child;
  }) as typeof originalSpawn;
  childProcess.spawn = wrappedSpawn;
  try {
    await withPrivateTmpRoot(async (privateTmp) => {
      const [first, second] = await Promise.all([freshD1(), freshD1()]);
      try {
        expect(
          await first.db.prepare("SELECT count(*) AS n FROM users").first("n")
        ).toBe(0);
        expect(
          await second.db.prepare("SELECT count(*) AS n FROM users").first("n")
        ).toBe(0);
      } finally {
        await first.dispose();
        await second.dispose();
      }
      expect(readdirSync(privateTmp)).toEqual([]);
    });
    expect(spawns).toBe(3);
    expect(childProcess.spawn).toBe(wrappedSpawn);
  } finally {
    childProcess.spawn = originalSpawn;
    vi.unstubAllGlobals();
  }
}, 90_000);

it("cleans up the template directory when setup fails during start, migration, or final dispose", async () => {
  await withPrivateTmpRoot(async (privateTmp) => {
    const prevTemplate = process.env.BA_D1_TEMPLATE_PERSIST_DIR;
    try {
      await expect(
        setupD1Template({
          tmpRoot: privateTmp,
          start: async () => {
            throw new Error("synthetic start failure");
          },
        })
      ).rejects.toThrow("synthetic start failure");
      expect(readdirSync(privateTmp)).toEqual([]);

      let migrationDisposed = 0;
      await expect(
        setupD1Template({
          tmpRoot: privateTmp,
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
      expect(readdirSync(privateTmp)).toEqual([]);

      await expect(
        setupD1Template({
          tmpRoot: privateTmp,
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
      expect(readdirSync(privateTmp)).toEqual([]);
      expect(process.env.BA_D1_TEMPLATE_PERSIST_DIR).toBe(prevTemplate);
    } finally {
      await teardown();
      if (prevTemplate !== undefined) {
        process.env.BA_D1_TEMPLATE_PERSIST_DIR = prevTemplate;
      }
    }
  });
});

it("bounds disposal and removes every attempt directory when both ready and dispose hang forever", async () => {
  vi.stubGlobal("Bun", {});
  try {
    await withPrivateTmpRoot(async (privateTmp) => {
      let created = 0;
      let disposed = 0;
      const startedAt = Date.now();
      await expect(
        startD1WithRetries(
          async () => {
            const dir = await mkdtemp(join(privateTmp, "attempt-"));
            return {
              persistDir: dir,
              cleanup: () => rm(dir, { recursive: true, force: true }),
            };
          },
          {
            timeoutMs: 25,
            disposeTimeoutMs: 25,
            maxAttempts: 3,
            create: () => {
              created++;
              return {
                ready: new Promise<void>(() => {}),
                dispose: () => {
                  disposed++;
                  return new Promise<void>(() => {});
                },
              } as unknown as Miniflare;
            },
            verify: async (mf) => {
              await mf.ready;
              return {} as unknown as D1Database;
            },
          }
        )
      ).rejects.toThrow("Miniflare did not start in 3 attempts");
      expect(Date.now() - startedAt).toBeLessThan(1_000);
      expect(created).toBe(3);
      expect(disposed).toBe(3);
      expect(readdirSync(privateTmp)).toEqual([]);
    });
  } finally {
    vi.unstubAllGlobals();
  }
});

it("removes its copied temp directory on dispose, ignores double dispose, and leaves the template intact", async () => {
  await withPrivateTmpRoot(async (privateTmp) => {
    const { db, dispose } = await freshD1();
    expect(await db.prepare("SELECT count(*) AS n FROM users").first("n")).toBe(
      0
    );
    await dispose();
    await dispose(); // double-dispose is a safe no-op
    expect(readdirSync(privateTmp)).toEqual([]);
    if (process.env.BA_D1_TEMPLATE_PERSIST_DIR) {
      expect(existsSync(process.env.BA_D1_TEMPLATE_PERSIST_DIR)).toBe(true);
    }
  });
}, 90_000);
