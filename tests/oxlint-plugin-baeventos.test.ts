import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(import.meta.dirname, "..");

function runOxlint(filePath: string, extraRules: Record<string, string> = {}) {
  const workDir = path.dirname(filePath);
  const configPath = path.join(workDir, "oxlint.fixture.json");
  writeFileSync(
    configPath,
    JSON.stringify({
      jsPlugins: [path.join(repoRoot, "scripts/oxlint-plugin-baeventos.mjs")],
      rules: {
        "baeventos/no-layer-inversion": "error",
        "baeventos/no-browser-server-imports": "error",
        "baeventos/no-vendor-in-core": "error",
        "baeventos/no-global-db-bindings": "error",
        "baeventos/no-effect-run-in-tests": "error",
        "baeventos/no-test-landmines": "error",
        "baeventos/require-override-reason": "error",
        "baeventos/no-raw-design-colors": "error",
        "baeventos/no-module-level-mutable-state": "error",
        "baeventos/effect-try-needs-catch": "error",
        "baeventos/no-inline-bilingual-copy": "error",
        ...extraRules,
      },
    })
  );
  try {
    const stdout = execFileSync(
      "bunx",
      ["oxlint", "-c", configPath, "--deny-warnings", filePath],
      { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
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

describe("oxlint-plugin-baeventos custom boundary and fence rules", () => {
  it("catches forbidden browser->server imports, vendor imports in core, global DB helpers, Effect.run in tests, landmines, and unreasoned disables", () => {
    const root = mkdtempSync(path.join(tmpdir(), "ba-oxlint-plugin-"));
    try {
      const uiFile = path.join(root, "src/effect-ui/pages/BadPage.ts");
      mkdirSync(path.dirname(uiFile), { recursive: true });
      writeFileSync(
        uiFile,
        `import { something } from "#shared/lib/db/client.server.ts";\nexport const x = something;\n`
      );
      const uiRes = runOxlint(uiFile);
      expect(uiRes.exitCode).not.toBe(0);
      expect(uiRes.output).toContain("no-browser-server-imports");

      const coreFile = path.join(root, "src/features/events/lib/bad.ts");
      mkdirSync(path.dirname(coreFile), { recursive: true });
      writeFileSync(
        coreFile,
        `import { createDeepSeek } from "@ai-sdk/deepseek";\nexport const x = createDeepSeek;\n`
      );
      const coreRes = runOxlint(coreFile);
      expect(coreRes.exitCode).not.toBe(0);
      expect(coreRes.output).toContain("no-vendor-in-core");

      const globalDbFile = path.join(root, "src/features/events/api/bad.ts");
      mkdirSync(path.dirname(globalDbFile), { recursive: true });
      writeFileSync(
        globalDbFile,
        `import { useCloudflareBindings } from "#shared/lib/db/search-bindings.server.ts";\nexport const x = useCloudflareBindings;\n`
      );
      const globalDbRes = runOxlint(globalDbFile);
      expect(globalDbRes.exitCode).not.toBe(0);
      expect(globalDbRes.output).toContain("no-global-db-bindings");

      const badTestFile = path.join(root, "src/features/events/bad.test.ts");
      mkdirSync(path.dirname(badTestFile), { recursive: true });
      writeFileSync(
        badTestFile,
        `// oxlint-disable-next-line no-console\nimport { Effect } from "effect";\nexport const opts = { retry: 2 };\nexport const run = () => Effect.runPromise(Effect.succeed(1));\n`
      );
      const badTestRes = runOxlint(badTestFile);
      expect(badTestRes.exitCode).not.toBe(0);
      expect(badTestRes.output).toContain("no-effect-run-in-tests");
      expect(badTestRes.output).toContain("no-test-landmines");
      expect(badTestRes.output).toContain("require-override-reason");

      const cleanFile = path.join(root, "src/effect-ui/pages/CleanPage.ts");
      writeFileSync(
        cleanFile,
        `// oxlint-disable-next-line no-console -- deliberate smoke log\nimport type { EventWithVenue } from "#shared/lib/types.ts";\nexport const ok = (e: EventWithVenue) => e.id;\n`
      );
      const cleanRes = runOxlint(cleanFile);
      expect(cleanRes.exitCode).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("enforces strictly downward layers and acyclic intra-layer boundaries via no-layer-inversion", () => {
    const root = mkdtempSync(path.join(tmpdir(), "ba-oxlint-layers-"));
    try {
      const checkCase = (
        relPath: string,
        code: string,
        expectedRule: string | null
      ) => {
        const full = path.join(root, relPath);
        mkdirSync(path.dirname(full), { recursive: true });
        writeFileSync(full, code);
        const res = runOxlint(full);
        if (expectedRule) {
          expect(res.exitCode, `Expected failure for ${relPath}`).not.toBe(0);
          expect(res.output).toContain(expectedRule);
        } else {
          expect(
            res.exitCode,
            `Expected pass for ${relPath}: ${res.output}`
          ).toBe(0);
        }
      };

      // Upward layer inversions (including type-only and relative imports)
      checkCase(
        "src/shared/contracts/bad.ts",
        `import { readAppConfig } from "#shared/lib/effect/config.ts";\nexport const x = readAppConfig;\n`,
        "no-layer-inversion"
      );
      checkCase(
        "src/shared/lib/ai/bad.ts",
        `import type { ChatTiming } from "#features/chat/lib/timing.ts";\nexport type T = ChatTiming;\n`,
        "no-layer-inversion"
      );
      checkCase(
        "src/shared/lib/effect/bad.ts",
        `import { createTelegramClient } from "#features/telegram/client.ts";\nexport const x = createTelegramClient;\n`,
        "no-layer-inversion"
      );
      checkCase(
        "src/features/events/bad.ts",
        `import { makeRequestLayer } from "#effect-ui/server/backend-live.ts";\nexport const x = makeRequestLayer;\n`,
        "no-layer-inversion"
      );

      // Intra-layer back-edges (alias and relative)
      checkCase(
        "src/shared/domain/bad.ts",
        `import type { Venue } from "../lib/types.ts";\nexport type V = Venue;\n`,
        "no-layer-inversion"
      );
      checkCase(
        "src/shared/lib/effect/bad-runtime.ts",
        `import { makeRequestLayer } from "#shared/runtime/worker-runtime.ts";\nexport const x = makeRequestLayer;\n`,
        "no-layer-inversion"
      );
      checkCase(
        "src/features/auth/api/bad.ts",
        `import { listConversations } from "#features/chat/api/chat-d1.server.ts";\nexport const x = listConversations;\n`,
        "no-layer-inversion"
      );
      checkCase(
        "src/features/events/api/bad.ts",
        `import { readDiscoveryAgenda } from "#features/discovery/api/read-agenda.server.ts";\nexport const x = readDiscoveryAgenda;\n`,
        "no-layer-inversion"
      );
      checkCase(
        "src/features/import/scrapers/bad.ts",
        `import { matchVenueEffect } from "../core/venue-matcher.ts";\nexport const x = matchVenueEffect;\n`,
        "no-layer-inversion"
      );

      // Browser UI importing server D1 directory (non-.server helper) is blocked
      checkCase(
        "src/effect-ui/pages/BadDbImport.ts",
        `import { sqlDisplayableStatus } from "#shared/lib/db/event-visibility.ts";\nexport const x = sqlDisplayableStatus;\n`,
        "no-browser-server-imports"
      );
      checkCase(
        "src/effect-ui/entry.client.ts",
        `import { sqlDisplayableStatus } from "#shared/lib/db/event-visibility.ts";\nexport const x = sqlDisplayableStatus;\n`,
        "no-browser-server-imports"
      );
      checkCase(
        "src/effect-ui/pages/BadDbReexport.ts",
        `export * from "#shared/lib/db/event-visibility.ts";\n`,
        "no-browser-server-imports"
      );
      checkCase(
        "src/shared/lib/db/bad-inline-type.ts",
        `export type W = import("#features/events/lib/home-feed.ts").HomeWindow;\n`,
        "no-layer-inversion"
      );

      // Valid downward and acyclic same-layer imports pass
      checkCase(
        "src/shared/contracts/good.ts",
        `import { BA_TIMEZONE } from "#shared/domain/ba-time.ts";\nexport const tz = BA_TIMEZONE;\n`,
        null
      );
      checkCase(
        "src/features/chat/api/good.ts",
        `import { d1UserStore } from "#features/auth/api/user-store.server.ts";\nexport const x = d1UserStore;\n`,
        null
      );
      checkCase(
        "src/effect-ui/pages/GoodClientDb.ts",
        `import { listGuestConversations } from "#shared/lib/client-db/guest-conversations.ts";\nexport const x = listGuestConversations;\n`,
        null
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("rejects raw Tailwind palette classes and arbitrary hex utilities in Effect UI via no-raw-design-colors", () => {
    const root = mkdtempSync(path.join(tmpdir(), "ba-oxlint-colors-"));
    try {
      const badHexFile = path.join(root, "src/effect-ui/pages/BadHexPage.ts");
      mkdirSync(path.dirname(badHexFile), { recursive: true });
      writeFileSync(
        badHexFile,
        `export const cls = "bg-[#19191d] text-[#d0ff36]";\n`
      );
      const badHexRes = runOxlint(badHexFile);
      expect(badHexRes.exitCode).not.toBe(0);
      expect(badHexRes.output).toContain("no-raw-design-colors");

      const badPaletteFile = path.join(
        root,
        "src/effect-ui/components/BadPalette.ts"
      );
      mkdirSync(path.dirname(badPaletteFile), { recursive: true });
      writeFileSync(
        badPaletteFile,
        `export const cls = \`border border-amber-400/30 text-red-400\`;\n`
      );
      const badPaletteRes = runOxlint(badPaletteFile);
      expect(badPaletteRes.exitCode).not.toBe(0);
      expect(badPaletteRes.output).toContain("no-raw-design-colors");

      const badEdgeCasesFile = path.join(
        root,
        "src/effect-ui/components/BadEdgeColors.ts"
      );
      writeFileSync(
        badEdgeCasesFile,
        [
          `export const a = "border-l-red-400";`,
          `export const b = "bg-mauve-700";`,
          `export const c = "shadow-red-500";`,
          `export const d = "ring-offset-[#abcdef]";`,
          `export const e = "bg-[rgb(1,2,3)]";`,
          `export const f = "caret-[#d0ff36]";`,
        ].join("\n") + "\n"
      );
      const badEdgeRes = runOxlint(badEdgeCasesFile);
      expect(badEdgeRes.exitCode).not.toBe(0);
      expect(
        badEdgeRes.output.match(/no-raw-design-colors/g)?.length ?? 0
      ).toBeGreaterThanOrEqual(6);

      const goodFile = path.join(root, "src/effect-ui/components/GoodCard.ts");
      writeFileSync(
        goodFile,
        `export const cls = "rounded-2xl border border-border bg-card text-foreground hover:text-primary";\n`
      );
      const goodRes = runOxlint(goodFile);
      expect(goodRes.exitCode).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("enforces no-module-level-mutable-state, effect-try-needs-catch, and no-inline-bilingual-copy", () => {
    const root = mkdtempSync(path.join(tmpdir(), "ba-oxlint-wave1-"));
    try {
      const check = (
        rel: string,
        code: string,
        expectedRule: string | null
      ) => {
        const file = path.join(root, rel);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, code);
        const res = runOxlint(file);
        if (expectedRule) {
          expect(res.exitCode, `${rel}: ${res.output}`).not.toBe(0);
          expect(res.output, rel).toContain(expectedRule);
        } else {
          expect(res.exitCode, `${rel}: ${res.output}`).toBe(0);
        }
      };

      check(
        "src/effect-ui/server/bad-state.ts",
        `let leaked = 0;\nexport const read = () => leaked;\n`,
        "no-module-level-mutable-state"
      );
      check(
        "src/effect-ui/server/good-state.ts",
        `export const read = () => 1;\n`,
        null
      );
      check(
        "src/features/events/api/bad-try.ts",
        `import { Effect } from "effect";\nexport const x = Effect.tryPromise(() => Promise.resolve(1));\n`,
        "effect-try-needs-catch"
      );
      check(
        "src/features/events/api/good-try.ts",
        `import { Effect } from "effect";\nexport const x = Effect.tryPromise({ try: () => Promise.resolve(1), catch: (cause) => cause });\n`,
        null
      );
      check(
        "src/effect-ui/components/BadCopy.ts",
        `export const label = (lang: "es" | "en") => (lang === "en" ? "Save event" : "Guardar evento");\n`,
        "no-inline-bilingual-copy"
      );
      check(
        "src/effect-ui/components/BadCopyObj.ts",
        `export const label = { es: "Guardar", en: "Save" };\n`,
        "no-inline-bilingual-copy"
      );
      check(
        "src/effect-ui/components/GoodLocaleTag.ts",
        `export const tag = (locale: "es" | "en") => (locale === "es" ? "es-AR" : "en-US");\n`,
        null
      );
      check(
        "src/shared/copy/good-copy.ts",
        `export const label = { es: "Guardar", en: "Save" };\n`,
        null
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);
});
