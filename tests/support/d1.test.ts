import childProcess from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";

import type { D1Database } from "@cloudflare/workers-types";
import { Miniflare } from "miniflare";
import { expect, it, vi } from "vitest";

import { setupD1Template, teardown } from "./d1-global-setup.ts";
import { createD1MiniflareOptions, freshD1, startD1WithRetries } from "./d1.ts";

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
  const releaseDisposes: Array<() => void> = [];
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
                  return new Promise<void>((resolve) => {
                    releaseDisposes.push(resolve);
                  });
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
    for (const release of releaseDisposes) release();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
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

it("leaves unrelated concurrent subprocesses untouched when Bun D1 startup fails or times out", async () => {
  type ExitResult = { code: number | null; signal: NodeJS.Signals | null };
  const waitForExit = (child: childProcess.ChildProcess) =>
    new Promise<ExitResult>((resolve) => {
      child.once("exit", (code, signal) => resolve({ code, signal }));
    });

  vi.stubGlobal("Bun", {});
  const originalSpawn = childProcess.spawn;
  let workerdSpawns = 0;
  let unrelatedExits: [Promise<ExitResult>, Promise<ExitResult>] | undefined;
  let unrelatedStdinListeners = -1;
  let unrelatedControlListeners = -1;

  const wrappedSpawn = ((...args: Parameters<typeof originalSpawn>) => {
    const child = originalSpawn(...args);
    const isWorkerd =
      Array.isArray(args[1]) && args[1].includes("--control-fd=3");
    if (isWorkerd && workerdSpawns++ === 0) {
      const unrelatedPlain = childProcess.spawn("/bin/sleep", ["0.25"], {
        stdio: "ignore",
      });
      const unrelatedWithPipe = childProcess.spawn(
        "/bin/sh",
        ["-c", "sleep 0.25"],
        { stdio: ["pipe", "pipe", "pipe", "pipe"] }
      );
      unrelatedExits = [
        waitForExit(unrelatedPlain),
        waitForExit(unrelatedWithPipe),
      ];
      unrelatedStdinListeners =
        unrelatedWithPipe.stdin?.listenerCount("error") ?? -1;
      unrelatedControlListeners =
        (unrelatedWithPipe.stdio[3] as Readable | null)?.listenerCount(
          "error"
        ) ?? -1;
      process.nextTick(() =>
        child.stdio[3]?.emit(
          "error",
          Object.assign(new Error("Failed to connect"), { code: "ENOENT" })
        )
      );
    }
    return child;
  }) as typeof originalSpawn;
  childProcess.spawn = wrappedSpawn;

  try {
    await withPrivateTmpRoot(async (privateTmp) => {
      const { db, dispose } = await freshD1();
      try {
        expect(
          await db.prepare("SELECT count(*) AS n FROM users").first("n")
        ).toBe(0);
      } finally {
        await dispose();
      }
      expect(readdirSync(privateTmp)).toEqual([]);
    });

    expect(workerdSpawns).toBe(2);
    expect(unrelatedStdinListeners).toBe(0);
    expect(unrelatedControlListeners).toBe(0);
    expect(unrelatedExits).toBeDefined();
    expect(await Promise.all(unrelatedExits!)).toEqual([
      { code: 0, signal: null },
      { code: 0, signal: null },
    ]);
    expect(childProcess.spawn).toBe(wrappedSpawn);

    let timeoutUnrelatedExits:
      | [Promise<ExitResult>, Promise<ExitResult>]
      | undefined;
    let timeoutUnrelatedStdinListeners = -1;
    let timeoutUnrelatedControlListeners = -1;
    await expect(
      startD1WithRetries(async () => ({}), {
        maxAttempts: 1,
        timeoutMs: 25,
        disposeTimeoutMs: 25,
        create: () => {
          const sleepChild = childProcess.spawn("/bin/sleep", ["0.25"], {
            stdio: "ignore",
          });
          const pipeChild = childProcess.spawn(
            "/bin/sh",
            ["-c", "sleep 0.25"],
            { stdio: ["pipe", "pipe", "pipe", "pipe"] }
          );
          timeoutUnrelatedStdinListeners =
            pipeChild.stdin?.listenerCount("error") ?? -1;
          timeoutUnrelatedControlListeners =
            (pipeChild.stdio[3] as Readable | null)?.listenerCount("error") ??
            -1;
          timeoutUnrelatedExits = [
            waitForExit(sleepChild),
            waitForExit(pipeChild),
          ];
          return {
            ready: new Promise<void>(() => {}),
            dispose: async () => undefined,
          } as unknown as Miniflare;
        },
      })
    ).rejects.toThrow("Miniflare did not start in 1 attempts");
    expect(timeoutUnrelatedStdinListeners).toBe(0);
    expect(timeoutUnrelatedControlListeners).toBe(0);
    expect(timeoutUnrelatedExits).toBeDefined();
    expect(await Promise.all(timeoutUnrelatedExits!)).toEqual([
      { code: 0, signal: null },
      { code: 0, signal: null },
    ]);
    expect(childProcess.spawn).toBe(wrappedSpawn);
  } finally {
    childProcess.spawn = originalSpawn;
    vi.unstubAllGlobals();
  }
}, 90_000);

it("force-kills a stalled owned workerd waiting for config on both timeout and broken control pipe", async () => {
  type ExitResult = { code: number | null; signal: NodeJS.Signals | null };
  const isPidAlive = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "ESRCH"
      ) {
        return false;
      }
      throw error;
    }
  };
  const waitForExitBounded = (child: childProcess.ChildProcess, ms = 5_000) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      return Promise.resolve<ExitResult>({
        code: child.exitCode,
        signal: child.signalCode,
      });
    }
    return new Promise<ExitResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for pid ${child.pid} to exit`));
      }, ms);
      child.once("exit", (code, signal) => {
        clearTimeout(timer);
        resolve({ code, signal });
      });
    });
  };
  const holdBackConfigWrite = (child: childProcess.ChildProcess) => {
    const stdin = child.stdin;
    if (!stdin) return;
    stdin.write = (() => true) as typeof stdin.write;
    stdin.end = (() => stdin) as typeof stdin.end;
  };

  vi.stubGlobal("Bun", {});
  const originalSpawn = childProcess.spawn;
  const stalledChildren: childProcess.ChildProcess[] = [];

  try {
    // Case A: timeout on a real workerd blocked waiting for capnp config on stdin.
    let timeoutSpawns = 0;
    let timeoutStalledExit: Promise<ExitResult> | undefined;
    let timeoutStalledChild: childProcess.ChildProcess | undefined;
    childProcess.spawn = ((...args: Parameters<typeof originalSpawn>) => {
      const child = originalSpawn(...args);
      const isWorkerd =
        Array.isArray(args[1]) && args[1].includes("--control-fd=3");
      if (isWorkerd && timeoutSpawns++ === 0) {
        timeoutStalledChild = child;
        stalledChildren.push(child);
        holdBackConfigWrite(child);
        timeoutStalledExit = waitForExitBounded(child);
      }
      return child;
    }) as typeof originalSpawn;

    await expect(
      startD1WithRetries(async () => ({}), {
        maxAttempts: 1,
        timeoutMs: 150,
        disposeTimeoutMs: 150,
      })
    ).rejects.toThrow("Miniflare did not start in 1 attempts");

    expect(timeoutStalledChild).toBeDefined();
    expect(timeoutStalledExit).toBeDefined();
    expect((await timeoutStalledExit!).signal).toBe("SIGKILL");
    expect(isPidAlive(timeoutStalledChild!.pid!)).toBe(false);

    // Case B: broken control pipe on a stalled real workerd, followed by a healthy retry.
    let retrySpawns = 0;
    let pipeStalledExit: Promise<ExitResult> | undefined;
    let pipeStalledChild: childProcess.ChildProcess | undefined;
    childProcess.spawn = ((...args: Parameters<typeof originalSpawn>) => {
      const child = originalSpawn(...args);
      const isWorkerd =
        Array.isArray(args[1]) && args[1].includes("--control-fd=3");
      if (isWorkerd && retrySpawns++ === 0) {
        pipeStalledChild = child;
        stalledChildren.push(child);
        holdBackConfigWrite(child);
        pipeStalledExit = waitForExitBounded(child);
        process.nextTick(() =>
          child.stdio[3]?.emit(
            "error",
            Object.assign(new Error("Failed to connect"), { code: "ENOENT" })
          )
        );
      }
      return child;
    }) as typeof originalSpawn;

    await withPrivateTmpRoot(async (privateTmp) => {
      const { db, dispose } = await freshD1();
      try {
        expect(
          await db.prepare("SELECT count(*) AS n FROM users").first("n")
        ).toBe(0);
      } finally {
        await dispose();
      }
      expect(readdirSync(privateTmp)).toEqual([]);
    });

    expect(retrySpawns).toBe(2);
    expect(pipeStalledChild).toBeDefined();
    expect(pipeStalledExit).toBeDefined();
    expect((await pipeStalledExit!).signal).toBe("SIGKILL");
    expect(isPidAlive(pipeStalledChild!.pid!)).toBe(false);
  } finally {
    for (const child of stalledChildren) {
      if (child.exitCode === null && child.signalCode === null) {
        try {
          child.kill("SIGKILL");
        } catch {
          // Already exited.
        }
      }
    }
    childProcess.spawn = originalSpawn;
    vi.unstubAllGlobals();
  }
}, 90_000);

it("force-kills late owned workerd spawns during and after bounded disposal and handles their control-pipe errors", async () => {
  type ExitResult = { code: number | null; signal: NodeJS.Signals | null };
  const isPidAlive = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "ESRCH"
      ) {
        return false;
      }
      throw error;
    }
  };
  const waitForExitBounded = (child: childProcess.ChildProcess, ms = 5_000) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      return Promise.resolve<ExitResult>({
        code: child.exitCode,
        signal: child.signalCode,
      });
    }
    return new Promise<ExitResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for pid ${child.pid} to exit`));
      }, ms);
      child.once("exit", (code, signal) => {
        clearTimeout(timer);
        resolve({ code, signal });
      });
    });
  };
  const holdBackConfigWrite = (child: childProcess.ChildProcess) => {
    const stdin = child.stdin;
    if (!stdin) return;
    stdin.write = (() => true) as typeof stdin.write;
    stdin.end = (() => stdin) as typeof stdin.end;
  };

  vi.stubGlobal("Bun", {});
  const originalSpawn = childProcess.spawn;
  const spawnedChildren: childProcess.ChildProcess[] = [];
  const uncaughtErrors: unknown[] = [];
  const onUncaught = (error: unknown) => {
    uncaughtErrors.push(error);
  };
  process.on("uncaughtException", onUncaught);

  let activeChild: childProcess.ChildProcess | undefined;
  let activeExit: Promise<ExitResult> | undefined;
  let resolveSpawned: (() => void) | undefined;
  let spawnedPromise: Promise<void> = Promise.resolve();
  let controlListeners = 0;

  const resetCase = () => {
    activeChild = undefined;
    activeExit = undefined;
    controlListeners = 0;
    spawnedPromise = new Promise<void>((resolve) => {
      resolveSpawned = resolve;
    });
  };
  const waitForSpawn = (ms: number) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Timed out waiting for workerd spawn`)),
        ms
      );
      void spawnedPromise.then(() => {
        clearTimeout(timer);
        resolve();
      });
    });

  const wrappedSpawn = ((...args: Parameters<typeof originalSpawn>) => {
    const child = originalSpawn(...args);
    const isWorkerd =
      Array.isArray(args[1]) && args[1].includes("--control-fd=3");
    if (isWorkerd) {
      activeChild = child;
      spawnedChildren.push(child);
      holdBackConfigWrite(child);
      activeExit = waitForExitBounded(child);
      resolveSpawned?.();
      process.nextTick(() => {
        controlListeners =
          (child.stdio[3] as Readable | null)?.listenerCount("error") ?? 0;
        child.stdio[3]?.emit(
          "error",
          Object.assign(new Error("Failed to connect"), { code: "ENOENT" })
        );
      });
    }
    return child;
  }) as typeof originalSpawn;
  childProcess.spawn = wrappedSpawn;

  const delayedInstances: Miniflare[] = [];
  const spawnDelayedOwned = (attemptToken: string) => {
    const delayedMf = new Miniflare(
      createD1MiniflareOptions(undefined, attemptToken)
    );
    delayedMf.ready.catch(() => undefined);
    delayedInstances.push(delayedMf);
    return delayedMf;
  };

  try {
    // Case 1 (R6-2): late tagged workerd spawned while bounded disposal is still running.
    let duringToken = "";
    resetCase();
    await expect(
      startD1WithRetries(async () => ({}), {
        maxAttempts: 1,
        timeoutMs: 25,
        disposeTimeoutMs: 500,
        create: (_persistDir, attemptToken) => {
          duringToken = attemptToken ?? "";
          return {
            ready: new Promise<void>(() => {}),
            dispose: async () => {
              const delayedMf = spawnDelayedOwned(duringToken);
              await waitForSpawn(400);
              expect(activeExit).toBeDefined();
              await activeExit;
              await delayedMf.dispose().catch(() => undefined);
            },
          } as unknown as Miniflare;
        },
      })
    ).rejects.toThrow("Miniflare did not start in 1 attempts");

    expect(activeChild).toBeDefined();
    expect(activeExit).toBeDefined();
    expect((await activeExit!).signal).toBe("SIGKILL");
    expect(isPidAlive(activeChild!.pid!)).toBe(false);
    expect(controlListeners).toBeGreaterThanOrEqual(1);
    expect(uncaughtErrors).toEqual([]);
    expect(childProcess.spawn).toBe(wrappedSpawn);

    // Case 2 (R6-1 + R6-2): late tagged workerd spawned after bounded disposal already expired.
    let afterToken = "";
    let releaseAfterDispose: (() => void) | undefined;
    resetCase();
    await expect(
      startD1WithRetries(async () => ({}), {
        maxAttempts: 1,
        timeoutMs: 25,
        disposeTimeoutMs: 25,
        create: (_persistDir, attemptToken) => {
          afterToken = attemptToken ?? "";
          return {
            ready: new Promise<void>(() => {}),
            dispose: () =>
              new Promise<void>((resolve) => {
                releaseAfterDispose = resolve;
              }),
          } as unknown as Miniflare;
        },
      })
    ).rejects.toThrow("Miniflare did not start in 1 attempts");

    const lateMf = spawnDelayedOwned(afterToken);
    await waitForSpawn(3_000);
    expect(activeChild).toBeDefined();
    expect(activeExit).toBeDefined();
    expect((await activeExit!).signal).toBe("SIGKILL");
    expect(isPidAlive(activeChild!.pid!)).toBe(false);
    expect(controlListeners).toBeGreaterThanOrEqual(1);
    expect(uncaughtErrors).toEqual([]);

    releaseAfterDispose?.();
    await lateMf.dispose().catch(() => undefined);
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    expect(childProcess.spawn).toBe(wrappedSpawn);
  } finally {
    process.off("uncaughtException", onUncaught);
    for (const mf of delayedInstances) {
      await mf.dispose().catch(() => undefined);
    }
    for (const child of spawnedChildren) {
      if (child.exitCode === null && child.signalCode === null) {
        try {
          child.kill("SIGKILL");
        } catch {
          // Already exited.
        }
      }
    }
    childProcess.spawn = originalSpawn;
    vi.unstubAllGlobals();
  }
}, 90_000);
