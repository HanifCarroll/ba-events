import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  D1_TEST_FILES,
  UNIT_ISOLATED_TEST_FILES,
} from "./support/vitest-projects.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");

function walkTestFiles(dir: string, out: string[] = []): string[] {
  const fullDir = path.join(repoRoot, dir);
  if (!existsSync(fullDir)) return out;
  for (const entry of readdirSync(fullDir, { withFileTypes: true })) {
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkTestFiles(rel, out);
    } else if (/\.(test|spec)\.[jt]s$/.test(entry.name)) {
      out.push(rel);
    }
  }
  return out;
}

const D1_IMPORT_PATTERN =
  /from\s+["'][^"']*(?:support\/d1|store-d1\.fixture)(?:\.ts)?["']/;
const ISOLATION_PATTERN =
  /\b(?:vi\.(?:mock|doMock|resetModules|stubGlobal)|vi\.spyOn\(\s*globalThis|delete\s+globalThis\.|globalThis\.[A-Za-z_]+\s*=|process\.env\.[A-Za-z_]+\s*=)/;

describe("vitest project partitioning", () => {
  it("keeps D1_TEST_FILES and UNIT_ISOLATED_TEST_FILES disjoint, unique, and existing on disk", () => {
    const d1Set = new Set(D1_TEST_FILES);
    const isoSet = new Set(UNIT_ISOLATED_TEST_FILES);
    expect(d1Set.size).toBe(D1_TEST_FILES.length);
    expect(isoSet.size).toBe(UNIT_ISOLATED_TEST_FILES.length);
    for (const file of D1_TEST_FILES) {
      expect(existsSync(path.join(repoRoot, file)), `missing ${file}`).toBe(
        true
      );
      expect(isoSet.has(file), `duplicate across projects: ${file}`).toBe(
        false
      );
    }
    for (const file of UNIT_ISOLATED_TEST_FILES) {
      expect(existsSync(path.join(repoRoot, file)), `missing ${file}`).toBe(
        true
      );
    }
  });

  it("assigns every matched test file to exactly one project with proper D1 and isolation classification", () => {
    const allFiles = [
      ...walkTestFiles("src"),
      ...walkTestFiles("tests"),
      ...walkTestFiles("scripts"),
      "evals/concierge/deterministic.test.ts",
    ].sort();
    const d1Set = new Set(D1_TEST_FILES);
    const isoSet = new Set(UNIT_ISOLATED_TEST_FILES);

    const missingD1: string[] = [];
    const missingIso: string[] = [];
    const membershipCounts = new Map<string, number>();

    for (const rel of allFiles) {
      const inD1 = d1Set.has(rel);
      const inIso = isoSet.has(rel);
      const inUnit = !inD1 && !inIso;
      membershipCounts.set(rel, Number(inD1) + Number(inIso) + Number(inUnit));

      const content = readFileSync(path.join(repoRoot, rel), "utf8");
      const usesD1 =
        rel === "tests/support/d1.test.ts" || D1_IMPORT_PATTERN.test(content);
      if (usesD1 && !inD1) {
        missingD1.push(rel);
      } else if (!inD1 && ISOLATION_PATTERN.test(content) && !inIso) {
        missingIso.push(rel);
      }
    }

    expect(missingD1, "D1 test files missing from D1_TEST_FILES").toEqual([]);
    expect(
      missingIso,
      "Non-D1 files mutating mocks/globals/env missing from UNIT_ISOLATED_TEST_FILES"
    ).toEqual([]);
    expect(
      [...membershipCounts.entries()].filter(([, count]) => count !== 1)
    ).toEqual([]);
  });
});
