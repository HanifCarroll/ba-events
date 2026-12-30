import { readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(import.meta.dirname, "..");

const FORBIDDEN_HOST_MODULES = [
  "src/features/telegram/turn.ts",
  "src/shared/runtime/concierge.ts",
  "src/shared/runtime/background.ts",
  "src/shared/lib/ai/providers.ts",
  "src/shared/lib/ai/langfuse.server.ts",
];

function extractStaticValueSpecifiers(
  fileName: string,
  content: string
): string[] {
  const kind = fileName.endsWith(".tsx")
    ? ts.ScriptKind.TSX
    : /\.[cm]?js$/.test(fileName)
      ? ts.ScriptKind.JS
      : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(
    fileName,
    content,
    ts.ScriptTarget.Latest,
    false,
    kind
  );
  const specs: string[] = [];
  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt)) {
      const clause = stmt.importClause;
      if (clause?.isTypeOnly) continue;
      if (ts.isStringLiteralLike(stmt.moduleSpecifier)) {
        specs.push(stmt.moduleSpecifier.text);
      }
    } else if (ts.isExportDeclaration(stmt)) {
      if (stmt.isTypeOnly) continue;
      if (
        stmt.moduleSpecifier &&
        ts.isStringLiteralLike(stmt.moduleSpecifier)
      ) {
        specs.push(stmt.moduleSpecifier.text);
      }
    }
  }
  return specs;
}

describe("telegram-inbox Tear host isolation", () => {
  it("extracts side-effect imports even when followed by a from import and ignores type-only imports", () => {
    const sample = [
      'import type { Foo } from "./type-only.ts";',
      'import "../../src/shared/runtime/concierge.ts";',
      'import { a } from "./b.ts";',
      'export type { Bar } from "./type-reexport.ts";',
      'export { c } from "./c.ts";',
    ].join("\n");
    expect(extractStaticValueSpecifiers("sample.ts", sample)).toEqual([
      "../../src/shared/runtime/concierge.ts",
      "./b.ts",
      "./c.ts",
    ]);
  });

  it("keeps AI, concierge, background provider, and Langfuse modules out of the static import graph", () => {
    const queue = ["tests/tear/telegram-inbox-host.ts"];
    const visited = new Set<string>();
    const loadFile = (rel: string): string | null => {
      try {
        return readFileSync(path.join(repoRoot, rel), "utf8");
      } catch {
        return null;
      }
    };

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

    while (queue.length > 0) {
      const rel = queue.pop()!;
      if (visited.has(rel)) continue;
      const content = loadFile(rel);
      if (content === null) continue;
      visited.add(rel);
      for (const spec of extractStaticValueSpecifiers(rel, content)) {
        expect(spec, `unexpected AI SDK import in ${rel}`).not.toMatch(
          /^@ai-sdk\//
        );
        const resolved = resolveLocal(rel, spec);
        if (resolved && !visited.has(resolved)) queue.push(resolved);
      }
    }

    for (const forbidden of FORBIDDEN_HOST_MODULES) {
      expect(
        visited.has(forbidden),
        `Tear host statically imports ${forbidden}`
      ).toBe(false);
    }

    expect(visited.has("src/telegram-worker/inbox.ts")).toBe(true);
  });
});
