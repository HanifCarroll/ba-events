import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { findReachableModules } from "./dead-modules.test.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");

const FORBIDDEN_HOST_MODULES = [
  "src/features/telegram/turn.ts",
  "src/shared/runtime/concierge.ts",
  "src/shared/runtime/background.ts",
  "src/shared/lib/ai/providers.ts",
  "src/shared/lib/ai/langfuse.server.ts",
];

describe("telegram-inbox Tear host isolation", () => {
  it("keeps AI, concierge, background provider, and Langfuse modules out of the static import graph", () => {
    const queue = ["tests/tear/telegram-inbox-host.ts"];
    const files = new Map<string, string>();
    const loadFile = (rel: string): string | null => {
      try {
        return readFileSync(path.join(repoRoot, rel), "utf8");
      } catch {
        return null;
      }
    };

    // Walk reachable local TS/JS files by following static relative and alias imports only.
    const resolveLocal = (from: string, spec: string): string | null => {
      const prefixes: ReadonlyArray<readonly [string, string]> = [
        ["#shared/", "src/shared/"],
        ["#features/", "src/features/"],
        ["#effect-ui/", "src/effect-ui/"],
      ];
      let candidate: string | null = null;
      for (const [prefix, target] of prefixes) {
        if (spec.startsWith(prefix)) {
          candidate = path.posix.normalize(target + spec.slice(prefix.length));
          break;
        }
      }
      if (!candidate && spec.startsWith(".")) {
        candidate = path.posix.normalize(
          path.posix.join(path.posix.dirname(from), spec)
        );
      }
      if (!candidate) return null;
      for (const ext of ["", ".ts", ".js", ".mjs"]) {
        if (loadFile(candidate + ext) !== null) return candidate + ext;
      }
      return null;
    };

    const staticSpecifiers = (content: string): string[] => {
      const specs: string[] = [];
      for (const match of content.matchAll(
        /(?:^|\n)\s*(?:import|export)\s+(?!type\b)(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g
      )) {
        if (match[1]) specs.push(match[1]);
      }
      return specs;
    };

    while (queue.length > 0) {
      const rel = queue.pop()!;
      if (files.has(rel)) continue;
      const content = loadFile(rel);
      if (content === null) continue;
      files.set(rel, content);
      for (const spec of staticSpecifiers(content)) {
        expect(spec, `unexpected AI SDK import in ${rel}`).not.toMatch(
          /^@ai-sdk\//
        );
        const resolved = resolveLocal(rel, spec);
        if (resolved && !files.has(resolved)) queue.push(resolved);
      }
    }

    for (const forbidden of FORBIDDEN_HOST_MODULES) {
      expect(
        files.has(forbidden),
        `Tear host statically imports ${forbidden}`
      ).toBe(false);
    }

    // Sanity check: the core inbox module itself was visited via findReachableModules.
    const reached = findReachableModules(files, [
      "tests/tear/telegram-inbox-host.ts",
    ]);
    expect(reached.has("src/telegram-worker/inbox.ts")).toBe(true);
  });
});
