import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(import.meta.dirname, "..");

function runEffectDiagnostics(tsconfigPath: string): {
  readonly exitCode: number;
  readonly output: string;
} {
  try {
    const stdout = execFileSync(
      "bunx",
      [
        "effect-language-service",
        "diagnostics",
        "--project",
        tsconfigPath,
        "--strict",
        "--format",
        "text",
      ],
      {
        cwd: repoRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }
    );
    return { exitCode: 0, output: stdout };
  } catch (error) {
    const execErr = error as {
      status?: number;
      stdout?: string;
      stderr?: string;
    };
    return {
      exitCode: execErr.status ?? 1,
      output: `${execErr.stdout ?? ""}\n${execErr.stderr ?? ""}`,
    };
  }
}

describe("Effect language-service fence canary", () => {
  it("catches planted floatingEffect and effectFnOpportunity bugs while allowing a clean control", () => {
    const workDir = mkdtempSync(path.join(tmpdir(), "ba-effect-canary-"));
    try {
      symlinkSync(
        path.join(repoRoot, "node_modules"),
        path.join(workDir, "node_modules")
      );
      const srcDir = path.join(workDir, "src");
      mkdirSync(srcDir, { recursive: true });

      const makeProject = (name: string, fileContent: string) => {
        const dir = path.join(srcDir, name);
        mkdirSync(dir, { recursive: true });
        writeFileSync(path.join(dir, "index.ts"), fileContent);
        const tsconfig = path.join(dir, "tsconfig.json");
        writeFileSync(
          tsconfig,
          JSON.stringify(
            {
              extends: path.join(repoRoot, "tsconfig.json"),
              include: ["./index.ts"],
              exclude: [],
            },
            null,
            2
          )
        );
        return tsconfig;
      };

      const floatingTsconfig = makeProject(
        "floating",
        `import { Effect } from "effect";
export const run = Effect.fn("canary.floating")(function* () {
  Effect.succeed("dropped-write");
  return yield* Effect.succeed("ok");
});
`
      );
      const floatingResult = runEffectDiagnostics(floatingTsconfig);
      expect(floatingResult.exitCode).not.toBe(0);
      expect(floatingResult.output).toContain("floatingEffect");

      const missingSpanTsconfig = makeProject(
        "missing-span",
        `import { Effect } from "effect";
export const untraced = () =>
  Effect.gen(function* () {
    return yield* Effect.succeed("missing-span");
  });
`
      );
      const missingSpanResult = runEffectDiagnostics(missingSpanTsconfig);
      expect(missingSpanResult.exitCode).not.toBe(0);
      expect(missingSpanResult.output).toContain("effectFnOpportunity");

      const cleanTsconfig = makeProject(
        "clean",
        `import { Effect } from "effect";
export const clean = Effect.fn("canary.clean")(function* () {
  return yield* Effect.succeed("ok");
});
`
      );
      const cleanResult = runEffectDiagnostics(cleanTsconfig);
      expect(cleanResult.exitCode).toBe(0);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }, 60_000);
});
