import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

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

const EXTERNAL_ROOT_DIRS = ["scripts", "evals", "tests", "atlas"];

const ALIAS_PREFIXES: ReadonlyArray<readonly [string, string]> = [
  ["#shared/", "src/shared/"],
  ["#features/", "src/features/"],
  ["#effect-ui/", "src/effect-ui/"],
  ["#lib/", "src/lib/"],
];

const EXTENSIONS = [".ts", ".tsx", ".js", ".mjs", ".mts", ".cts"];

// Pre-existing unreferenced legacy files tracked for Wave 2 cleanup; no new unreachable files may be added.
const ALLOWLIST = new Set<string>([
  "src/effect-ui/app.css",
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

function walkFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === "node_modules" ||
      entry.name === "dist" ||
      entry.name === ".git" ||
      entry.name === ".worktrees"
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else {
      out.push(path.relative(repoRoot, full).replaceAll("\\", "/"));
    }
  }
  return out;
}

function isProductionSrcFile(rel: string): boolean {
  if (!rel.startsWith("src/")) return false;
  if (/\.(test|spec|fixture|d)\.[cm]?[jt]sx?$/.test(rel)) return false;
  if (rel.includes("/__tests__/") || rel.includes("/fixtures/")) return false;
  if (rel.startsWith("src/effect-ui/stories/")) return false;
  if (
    /-fixture\.[cm]?[jt]s$/.test(rel) ||
    path.posix.basename(rel).startsWith("fake-")
  )
    return false;
  return /\.[cm]?[jt]sx?$/.test(rel);
}

const IMPORT_RE =
  /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)/g;

function extractSpecifiers(content: string): string[] {
  const specs: string[] = [];
  for (const match of content.matchAll(IMPORT_RE)) {
    const spec = match[1] ?? match[2];
    if (spec) specs.push(spec);
  }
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
  if (spec === "#lib") return resolveFile("src/lib", allFiles);
  if (spec === "#effect-ui-server")
    return resolveFile("src/effect-ui/server", allFiles);
  for (const [alias, target] of ALIAS_PREFIXES) {
    if (spec.startsWith(alias)) {
      return resolveFile(
        path.posix.normalize(target + spec.slice(alias.length)),
        allFiles
      );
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

export function findUnreachableModules(
  files: ReadonlyMap<string, string>,
  seeds: readonly string[]
): string[] {
  const fileSet = new Set(files.keys());
  const visited = new Set<string>();
  const queue: string[] = seeds.filter((s) => fileSet.has(s));
  while (queue.length > 0) {
    const current = queue.pop()!;
    if (visited.has(current)) continue;
    visited.add(current);
    const content = files.get(current) ?? "";
    for (const spec of extractSpecifiers(content)) {
      const target = resolveSpecifier(current, spec, fileSet);
      if (target && !visited.has(target)) {
        queue.push(target);
      }
    }
  }
  return [...fileSet]
    .filter(
      (rel) =>
        isProductionSrcFile(rel) && !ALLOWLIST.has(rel) && !visited.has(rel)
    )
    .sort();
}

describe("dead module reachability", () => {
  it("flags an unreferenced module in a synthetic graph", () => {
    const graph = new Map<string, string>([
      [
        "src/effect-ui/worker.ts",
        'import { live } from "./live.ts"; export { live };',
      ],
      ["src/effect-ui/live.ts", "export const live = 1;"],
      ["src/lib/paraglide/runtime.js", "export const dead = 2;"],
    ]);
    expect(findUnreachableModules(graph, ["src/effect-ui/worker.ts"])).toEqual([
      "src/lib/paraglide/runtime.js",
    ]);
  });

  it("keeps dead legacy src/lib/paraglide removed and all src production files reachable", () => {
    expect(existsSync(path.join(repoRoot, "src/lib/paraglide"))).toBe(false);
    const srcFiles = walkFiles(path.join(repoRoot, "src"));
    const externalFiles = EXTERNAL_ROOT_DIRS.flatMap((dir) =>
      walkFiles(path.join(repoRoot, dir)).filter((rel) =>
        /\.[cm]?[jt]sx?$/.test(rel)
      )
    );
    const files = new Map<string, string>();
    for (const rel of [...srcFiles, ...externalFiles]) {
      if (!/\.[cm]?[jt]sx?$/.test(rel)) continue;
      files.set(rel, readFileSync(path.join(repoRoot, rel), "utf8"));
    }
    const seeds = [
      ...ENTRY_ROOTS,
      ...srcFiles.filter(
        (rel) => !isProductionSrcFile(rel) && /\.[cm]?[jt]sx?$/.test(rel)
      ),
      ...externalFiles,
    ];
    for (const allowed of ALLOWLIST) {
      expect(
        existsSync(path.join(repoRoot, allowed)),
        `stale allowlist entry: ${allowed}`
      ).toBe(true);
    }
    expect(findUnreachableModules(files, seeds)).toEqual([]);
  });
});
