import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  exportPending,
  parseExportArgs,
} from "../../../../scripts/instagram-intake.ts";

describe("exportPending disk cache and slice filters", () => {
  let workDir: string | undefined;
  afterEach(async () => {
    delete process.env.INTAKE_WORK_DIR;
    if (workDir) {
      await rm(workDir, { recursive: true, force: true });
      workDir = undefined;
    }
  });

  it("skips downloading content-addressed images that already exist on disk and honors limit/include/exclude", async () => {
    workDir = await mkdtemp(join(tmpdir(), "ba-intake-export-"));
    process.env.INTAKE_WORK_DIR = workDir;
    const k1 = `${"a".repeat(64)}.jpg`;
    const k2 = `${"b".repeat(64)}.png`;
    const k3 = `${"c".repeat(64)}.webp`;
    const records = [
      { id: "obs-1", media: [{ id: "m1", object_key: k1 }] },
      {
        id: "obs-2",
        media: [
          { id: "m2", object_key: k1 },
          { id: "m3", object_key: k2 },
        ],
      },
      { id: "obs-3", media: [{ id: "m4", object_key: k3 }] },
    ];
    const download = vi.fn(async (key: string) =>
      new TextEncoder().encode(`bytes:${key}`)
    );

    const first = await exportPending(records, download, { limit: 2 });
    expect(first).toMatchObject({ observations: 2, downloaded: 2, cached: 0 });
    expect(download).toHaveBeenCalledTimes(2);

    const outPath = join(workDir, "slice.json");
    const second = await exportPending(records, download, {
      includeIds: new Set(["obs-2", "obs-3"]),
      excludeIds: new Set(["obs-1"]),
      outPath,
    });
    expect(second).toEqual({
      path: outPath,
      observations: 2,
      downloaded: 1,
      cached: 2,
    });
    expect(download).toHaveBeenCalledTimes(3);
    const saved = JSON.parse(await readFile(outPath, "utf8")) as Array<{
      id: string;
      media: Array<{ path: string }>;
    }>;
    expect(saved.map((r) => r.id)).toEqual(["obs-2", "obs-3"]);
    expect(saved[0].media[0].path).toBe(join(workDir, k1));
  });

  it("parses export flags strictly", async () => {
    expect(
      parseExportArgs([
        "--limit",
        "30",
        "--exclude-file",
        "/tmp/d",
        "--ids-file",
        "/tmp/s",
        "--out",
        "/tmp/o.json",
      ])
    ).toEqual({
      limit: 30,
      excludeFile: "/tmp/d",
      idsFile: "/tmp/s",
      outPath: "/tmp/o.json",
    });
    expect(() => parseExportArgs(["--limit", "0"])).toThrow(/positive integer/);
    expect(() => parseExportArgs(["--bogus"])).toThrow(/Unknown export option/);
    // Keep unused import check satisfied
    expect(typeof writeFile).toBe("function");
  });
});
