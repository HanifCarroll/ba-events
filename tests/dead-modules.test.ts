import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(import.meta.dirname, "..");

const ENTRY_ROOTS = [
  "src/effect-ui/worker.ts",
  "src/effect-ui/entry.client.ts",
  "src/effect-ui/entry.server.ts",
  "src/effect-ui/service-worker.ts",
  "src/chat-delivery-worker/index.ts",
  "src/chat-delivery-worker/worker.ts",
  "src/jobs-worker/index.ts",
  "src/mcp-worker/index.ts",
  "src/telegram-worker/index.ts",
];

const EXTERNAL_ROOT_PREFIXES = ["scripts/", "evals/", "tests/", "atlas/"];

const ALIAS_PREFIXES: ReadonlyArray<readonly [string, string]> = [
  ["#shared/", "src/shared/"],
  ["#features/", "src/features/"],
  ["#effect-ui/", "src/effect-ui/"],
  ["#lib/", "src/lib/"],
];

const EXTENSIONS = [".ts", ".tsx", ".js", ".mjs", ".mts", ".cts"];

// Pre-existing unreferenced legacy files tracked for Wave 2 cleanup; no new unreachable files may be added.
const ALLOWLIST = new Set<string>([
  "src/features/auth/hooks/better-auth-session-sync.ts",
  "src/features/chat/lib/landing-prompt.ts",
  "src/features/chat/lib/messages.ts",
  "src/features/chat/lib/speech-recognition.ts",
  "src/features/events/lib/saved.ts",
  "src/features/import/config/enrichment-config.ts",
  "src/features/import/scrapers/meetup/venue-enrichment.ts",
  "src/lib/index.ts",
  "src/shared/lib/utils/debounce.ts",
  "src/shared/lib/utils/index.ts",
]);

function isProductionSrcFile(rel: string): boolean {
  if (!rel.startsWith("src/")) return false;
  if (/\.(test|spec|fixture|d)\.[cm]?[jt]sx?$/.test(rel)) return false;
  if (rel.includes("/__tests__/") || rel.includes("/fixtures/")) return false;
  if (rel.startsWith("src/effect-ui/stories/")) return false;
  if (
    /-fixture\.[cm]?[jt]s$/.test(rel) ||
    path.posix.basename(rel).startsWith("fake-")
  ) {
    return false;
  }
  return /\.[cm]?[jt]sx?$/.test(rel);
}

function scriptKindFor(fileName: string): ts.ScriptKind {
  if (fileName.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (fileName.endsWith(".jsx")) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(fileName)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

export function extractSpecifiers(fileName: string, content: string): string[] {
  if (!content.includes("import") && !content.includes("export")) return [];
  const sf = ts.createSourceFile(
    fileName,
    content,
    ts.ScriptTarget.Latest,
    false,
    scriptKindFor(fileName)
  );
  const specs: string[] = [];
  const visit = (node: ts.Node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      specs.push(node.moduleSpecifier.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length >= 1 &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      specs.push(node.arguments[0].text);
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteralLike(node.argument.literal)
    ) {
      specs.push(node.argument.literal.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return specs;
}

function resolveFile(base: string, allFiles: Set<string>): string | null {
  if (allFiles.has(base)) return base;
  for (const ext of EXTENSIONS) {
    if (allFiles.has(base + ext)) return base + ext;
  }
  const stripped = base.replace(/\.(js|mjs)$/, "");
  if (stripped !== base) {
    for (const ext of [".ts", ".tsx", ".mts"]) {
      if (allFiles.has(stripped + ext)) return stripped + ext;
    }
  }
  for (const ext of EXTENSIONS) {
    const idx = path.posix.join(base, `index${ext}`);
    if (allFiles.has(idx)) return idx;
  }
  return null;
}

function resolveSpecifier(
  fromRel: string,
  spec: string,
  allFiles: Set<string>
): string | null {
  for (const [prefix, targetPrefix] of ALIAS_PREFIXES) {
    if (spec.startsWith(prefix)) {
      return resolveFile(targetPrefix + spec.slice(prefix.length), allFiles);
    }
  }
  if (spec.startsWith(".")) {
    return resolveFile(
      path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), spec)),
      allFiles
    );
  }
  return null;
}

export function findReachableModules(
  files: ReadonlyMap<string, string>,
  seeds: readonly string[],
  specCache: Map<string, readonly string[]> = new Map()
): Set<string> {
  const fileSet = new Set(files.keys());
  const visited = new Set<string>();
  const queue: string[] = seeds.filter((s) => fileSet.has(s));
  while (queue.length > 0) {
    const current = queue.pop()!;
    if (visited.has(current)) continue;
    visited.add(current);
    let specs = specCache.get(current);
    if (!specs) {
      specs = extractSpecifiers(current, files.get(current) ?? "");
      specCache.set(current, specs);
    }
    for (const spec of specs) {
      const target = resolveSpecifier(current, spec, fileSet);
      if (target && !visited.has(target)) {
        queue.push(target);
      }
    }
  }
  return visited;
}

export function findUnreachableModules(
  files: ReadonlyMap<string, string>,
  seeds: readonly string[],
  allowlist: ReadonlySet<string> = ALLOWLIST,
  specCache?: Map<string, readonly string[]>
): string[] {
  const visited = findReachableModules(files, seeds, specCache);
  return unreachableFromVisited(files.keys(), visited, allowlist);
}

function unreachableFromVisited(
  fileKeys: Iterable<string>,
  visited: ReadonlySet<string>,
  allowlist: ReadonlySet<string> = ALLOWLIST
): string[] {
  return [...fileKeys]
    .filter(
      (rel) =>
        isProductionSrcFile(rel) && !allowlist.has(rel) && !visited.has(rel)
    )
    .sort();
}

describe("dead module reachability", () => {
  it("flags an unreferenced module and handles comments, side-effect imports, and dynamic imports accurately", () => {
    const graph = new Map<string, string>([
      [
        "src/effect-ui/worker.ts",
        [
          '// import { commented } from "./commented.ts";',
          '/* export { blockCommented } from "./commented.ts"; */',
          'import "./side-effect.ts";',
          'import { live } from "./live.ts";',
          'export const loadLazy = () => import("./lazy.ts");',
          'export { other } from "./other.ts";',
          "export { live };",
        ].join("\n"),
      ],
      ["src/effect-ui/side-effect.ts", "export const side = true;"],
      ["src/effect-ui/live.ts", "export const live = 1;"],
      ["src/effect-ui/lazy.ts", "export const lazy = 2;"],
      ["src/effect-ui/other.ts", "export const other = 3;"],
      ["src/effect-ui/commented.ts", "export const commented = 4;"],
      ["src/lib/paraglide/runtime.js", "export const dead = 5;"],
    ]);
    expect(findUnreachableModules(graph, ["src/effect-ui/worker.ts"])).toEqual([
      "src/effect-ui/commented.ts",
      "src/lib/paraglide/runtime.js",
    ]);
  });

  it("keeps legacy src/lib/paraglide untracked and all git-tracked src production files reachable", () => {
    const trackedParaglide = execFileSync(
      "git",
      ["ls-files", "src/lib/paraglide"],
      { cwd: repoRoot, encoding: "utf8" }
    )
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    expect(trackedParaglide).toEqual([]);

    const tracked = execFileSync("git", ["ls-files"], {
      cwd: repoRoot,
      encoding: "utf8",
    })
      .split("\n")
      .map((line) => line.trim())
      .filter((rel) => /\.[cm]?[jt]sx?$/.test(rel));

    // Parse every git-tracked JS/TS file once and reuse extracted specifiers for both checks.
    const allTrackedFiles = new Map<string, string>();
    const specCache = new Map<string, readonly string[]>();
    for (const rel of tracked) {
      const content = readFileSync(path.join(repoRoot, rel), "utf8");
      allTrackedFiles.set(rel, content);
      const specs = extractSpecifiers(rel, content);
      specCache.set(rel, specs);
      if (rel === "tests/dead-modules.test.ts") continue;
      for (const spec of specs) {
        expect(spec, `unexpected paraglide import in ${rel}`).not.toContain(
          "paraglide"
        );
      }
    }

    for (const root of ENTRY_ROOTS) {
      expect(
        allTrackedFiles.has(root),
        `stale ENTRY_ROOTS entry (not tracked): ${root}`
      ).toBe(true);
    }

    const srcFiles = tracked.filter((rel) => rel.startsWith("src/"));
    const externalFiles = tracked.filter((rel) =>
      EXTERNAL_ROOT_PREFIXES.some((prefix) => rel.startsWith(prefix))
    );

    const files = new Map<string, string>();
    for (const rel of [...srcFiles, ...externalFiles]) {
      files.set(rel, allTrackedFiles.get(rel)!);
    }

    const seeds = [
      ...ENTRY_ROOTS,
      ...srcFiles.filter((rel) => !isProductionSrcFile(rel)),
      ...externalFiles,
    ];
    const visited = findReachableModules(files, seeds, specCache);

    // Every allowlisted legacy file must still exist and remain unreachable (no stale entries).
    for (const allowed of ALLOWLIST) {
      expect(
        existsSync(path.join(repoRoot, allowed)),
        `stale allowlist entry (deleted): ${allowed}`
      ).toBe(true);
      expect(
        visited.has(allowed),
        `stale allowlist entry (now reachable): ${allowed}`
      ).toBe(false);
    }

    expect(unreachableFromVisited(files.keys(), visited)).toEqual([]);
  }, 30_000);
});
