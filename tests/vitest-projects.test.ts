import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import viteConfig from "../vite.config.ts";
import {
  D1_TEST_FILES,
  UNIT_ISOLATED_TEST_FILES,
} from "./support/vitest-projects.ts";

// Independent baseline copy of the original Vitest globs so removing a directory
// from vitest-projects.ts cannot silently shrink the guard's expected inventory.
const BASELINE_TEST_GLOBS = [
  "{src,tests,scripts}/**/*.{test,spec}.{js,ts}",
  "evals/concierge/deterministic.test.ts",
];

const repoRoot = path.resolve(import.meta.dirname, "..");
const d1Target = path.resolve(repoRoot, "tests/support/d1.ts");

const ALIASES: ReadonlyArray<readonly [string, string]> = [
  ["#shared/", "src/shared/"],
  ["#features/", "src/features/"],
  ["#effect-ui/", "src/effect-ui/"],
];
const RESOLVE_EXTS = [".ts", ".tsx", ".js", ".mjs", ".mts", ".cts"];

const ISOLATION_PATTERN =
  /\b(?:vi\.(?:mock|doMock|resetModules|stubGlobal|stubEnv|useFakeTimers)|vi\.spyOn\(\s*(?:globalThis|process|console|Date)\b|Object\.defineProperty\(\s*globalThis\b|delete\s+(?:globalThis\.|process\.env)|Reflect\.deleteProperty\(\s*process\.env|globalThis\.[A-Za-z_$][\w$]*\s*=|globalThis\s*\[|process\.env\.[A-Za-z0-9_]+\s*=|process\.env\s*\[|process\.chdir\s*\(|fake-indexeddb\/auto)/;

type ProjectShape = {
  readonly name: string;
  readonly include: readonly string[];
  readonly exclude?: readonly string[];
};

function expandBraces(pattern: string): string[] {
  const match = pattern.match(/\{([^{}]+)\}/);
  if (!match) return [pattern];
  const options = match[1]!.split(",");
  const prefix = pattern.slice(0, match.index);
  const suffix = pattern.slice(match.index! + match[0].length);
  return options.flatMap((opt) => expandBraces(prefix + opt + suffix));
}

function matchesAny(file: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) =>
    expandBraces(pattern).some((expanded) => path.matchesGlob(file, expanded))
  );
}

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

function resolveLocal(fromAbs: string, spec: string): string | null {
  const tryBase = (base: string): string | null => {
    if (existsSync(base) && statSync(base).isFile()) return base;
    for (const ext of RESOLVE_EXTS) {
      if (existsSync(base + ext) && statSync(base + ext).isFile()) {
        return base + ext;
      }
    }
    for (const ext of RESOLVE_EXTS) {
      const idx = path.join(base, `index${ext}`);
      if (existsSync(idx) && statSync(idx).isFile()) return idx;
    }
    return null;
  };
  for (const [prefix, target] of ALIASES) {
    if (spec.startsWith(prefix)) {
      return tryBase(path.join(repoRoot, target + spec.slice(prefix.length)));
    }
  }
  if (spec.startsWith(".")) {
    return tryBase(path.resolve(path.dirname(fromAbs), spec));
  }
  return null;
}

function extractModuleSpecifiers(
  absPath: string,
  cache: Map<string, string[]>
): string[] {
  const cached = cache.get(absPath);
  if (cached) return cached;
  const text = readFileSync(absPath, "utf8");
  if (!text.includes("import") && !text.includes("export")) {
    cache.set(absPath, []);
    return [];
  }
  const kind = absPath.endsWith(".tsx")
    ? ts.ScriptKind.TSX
    : /\.[cm]?js$/.test(absPath)
      ? ts.ScriptKind.JS
      : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(
    absPath,
    text,
    ts.ScriptTarget.Latest,
    false,
    kind
  );
  const specs: string[] = [];
  for (const stmt of sf.statements) {
    if (
      (ts.isImportDeclaration(stmt) || ts.isExportDeclaration(stmt)) &&
      stmt.moduleSpecifier &&
      ts.isStringLiteralLike(stmt.moduleSpecifier)
    ) {
      specs.push(stmt.moduleSpecifier.text);
    }
  }
  if (text.includes("import(")) {
    const isViteConfig = absPath === path.resolve(repoRoot, "vite.config.ts");
    const visit = (node: ts.Node) => {
      if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments[0] &&
        ts.isStringLiteralLike(node.arguments[0])
      ) {
        const spec = node.arguments[0].text;
        // Local dev seeding runs only inside Vite's configureServer hook when !isVitest.
        if (isViteConfig && spec === "./scripts/local-dev-bindings.ts") {
          return;
        }
        specs.push(spec);
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  cache.set(absPath, specs);
  return specs;
}

function findD1Dependents(allRelFiles: readonly string[]): Set<string> {
  const cache = new Map<string, string[]>();
  const reverseEdges = new Map<string, string[]>();
  const visited = new Set<string>();
  const queue = allRelFiles.map((rel) => path.resolve(repoRoot, rel));

  while (queue.length > 0) {
    const current = queue.pop()!;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const spec of extractModuleSpecifiers(current, cache)) {
      const target = resolveLocal(current, spec);
      if (!target || target.includes(`${path.sep}node_modules${path.sep}`)) {
        continue;
      }
      const normalized = path.resolve(target);
      const parents = reverseEdges.get(normalized);
      if (parents) parents.push(current);
      else reverseEdges.set(normalized, [current]);
      if (!visited.has(normalized)) queue.push(normalized);
    }
  }

  const d1Abs = new Set<string>([d1Target]);
  const revQueue = [d1Target];
  while (revQueue.length > 0) {
    const target = revQueue.pop()!;
    for (const parent of reverseEdges.get(target) ?? []) {
      if (!d1Abs.has(parent)) {
        d1Abs.add(parent);
        revQueue.push(parent);
      }
    }
  }

  const d1Tests = new Set<string>(["tests/support/d1.test.ts"]);
  for (const rel of allRelFiles) {
    if (d1Abs.has(path.resolve(repoRoot, rel))) {
      d1Tests.add(rel);
    }
  }
  return d1Tests;
}

function checkPartition(
  projects: readonly ProjectShape[],
  allFiles: readonly string[],
  d1Required: ReadonlySet<string>,
  isoRequired: ReadonlySet<string>
): string[] {
  const errors: string[] = [];
  for (const file of allFiles) {
    const matching = projects
      .filter(
        (proj) =>
          matchesAny(file, proj.include) &&
          !matchesAny(file, proj.exclude ?? [])
      )
      .map((proj) => proj.name);
    if (matching.length !== 1) {
      errors.push(
        `expected ${file} in exactly 1 project, got [${matching.join(", ")}]`
      );
      continue;
    }
    if (d1Required.has(file) && matching[0] !== "d1") {
      errors.push(
        `D1-dependent test ${file} matched ${matching[0]} instead of d1`
      );
    }
    if (
      !d1Required.has(file) &&
      isoRequired.has(file) &&
      matching[0] !== "unit-isolated"
    ) {
      errors.push(
        `isolated test ${file} matched ${matching[0]} instead of unit-isolated`
      );
    }
  }
  return errors;
}

function loadResolvedProjects(): ProjectShape[] {
  const prevVitest = process.env.VITEST;
  process.env.VITEST = "true";
  try {
    const config =
      typeof viteConfig === "function"
        ? viteConfig({ command: "serve", mode: "test" })
        : viteConfig;
    const rawProjects = (
      config as { test?: { projects?: Array<{ test?: ProjectShape }> } }
    ).test?.projects;
    if (!Array.isArray(rawProjects)) {
      throw new Error("vite.config.ts did not define test.projects");
    }
    return rawProjects.map((entry) => {
      if (!entry.test?.name || !Array.isArray(entry.test.include)) {
        throw new Error("Malformed Vitest project definition");
      }
      return entry.test;
    });
  } finally {
    if (prevVitest === undefined) Reflect.deleteProperty(process.env, "VITEST");
    else process.env.VITEST = prevVitest;
  }
}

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

  it("matches every baseline test file to exactly one real vite.config.ts project with transitive D1 and isolation checks", () => {
    const allFiles = [
      ...walkTestFiles("src"),
      ...walkTestFiles("tests"),
      ...walkTestFiles("scripts"),
      "evals/concierge/deterministic.test.ts",
    ]
      .filter((rel) => matchesAny(rel, BASELINE_TEST_GLOBS))
      .sort();

    const d1Required = findD1Dependents(allFiles);
    const isoRequired = new Set<string>();

    for (const rel of allFiles) {
      if (
        !d1Required.has(rel) &&
        ISOLATION_PATTERN.test(readFileSync(path.join(repoRoot, rel), "utf8"))
      ) {
        isoRequired.add(rel);
      }
    }

    const projects = loadResolvedProjects();
    expect(checkPartition(projects, allFiles, d1Required, isoRequired)).toEqual(
      []
    );

    // Negative mutation checks: dropped glob, duplicate across projects (same total count),
    // missing indirect D1 test, and missing env/global-mutating test must all fail.
    const droppedEval = projects.map((proj) =>
      proj.name === "unit"
        ? {
            ...proj,
            include: proj.include.filter((p) => !p.startsWith("evals/")),
          }
        : proj
    );
    expect(
      checkPartition(droppedEval, allFiles, d1Required, isoRequired).length
    ).toBeGreaterThan(0);

    const droppedScriptsDir = projects.map((proj) =>
      proj.name === "unit"
        ? {
            ...proj,
            include: proj.include.map((p) =>
              p === "{src,tests,scripts}/**/*.{test,spec}.{js,ts}"
                ? "{src,tests}/**/*.{test,spec}.{js,ts}"
                : p
            ),
          }
        : proj
    );
    expect(
      checkPartition(droppedScriptsDir, allFiles, d1Required, isoRequired).some(
        (msg) => msg.includes("scripts/") && msg.includes("got []")
      )
    ).toBe(true);

    const duplicatedD1 = projects.map((proj) =>
      proj.name === "unit"
        ? {
            ...proj,
            exclude: (proj.exclude ?? []).filter(
              (p) => p !== "src/effect-ui/discovery-ssr.test.ts"
            ),
          }
        : proj
    );
    expect(
      checkPartition(duplicatedD1, allFiles, d1Required, isoRequired).some(
        (msg) =>
          msg.includes("discovery-ssr.test.ts") && msg.includes("[unit, d1]")
      )
    ).toBe(true);

    const misclassifiedD1 = projects.map((proj) => {
      if (proj.name === "d1") {
        return {
          ...proj,
          include: proj.include.filter(
            (p) => p !== "src/shared/lib/db/non-worker-bindings.test.ts"
          ),
        };
      }
      if (proj.name === "unit") {
        return {
          ...proj,
          exclude: (proj.exclude ?? []).filter(
            (p) => p !== "src/shared/lib/db/non-worker-bindings.test.ts"
          ),
        };
      }
      return proj;
    });
    expect(
      checkPartition(misclassifiedD1, allFiles, d1Required, isoRequired).some(
        (msg) => msg.includes("non-worker-bindings.test.ts")
      )
    ).toBe(true);

    for (const sample of [
      "src/features/instagram-publisher/investigator-run.test.ts",
      "src/shared/lib/feedback/alert.server.test.ts",
    ]) {
      const misclassifiedIso = projects.map((proj) => {
        if (proj.name === "unit-isolated") {
          return {
            ...proj,
            include: proj.include.filter((p) => p !== sample),
          };
        }
        if (proj.name === "unit") {
          return {
            ...proj,
            exclude: (proj.exclude ?? []).filter((p) => p !== sample),
          };
        }
        return proj;
      });
      expect(
        checkPartition(
          misclassifiedIso,
          allFiles,
          d1Required,
          isoRequired
        ).some((msg) => msg.includes(sample))
      ).toBe(true);
    }
  }, 30_000);
});
