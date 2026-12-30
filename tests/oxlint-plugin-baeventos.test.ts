import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(import.meta.dirname, "..");

type OxlintDiagnostic = {
  code: string;
  filename: string;
  message: string;
  severity: string;
};

function runOxlintBatch(
  root: string,
  extraRules: Record<string, string> = {}
): Map<string, OxlintDiagnostic[]> {
  const configPath = path.join(root, "oxlint.fixture.json");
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
  let raw = "";
  try {
    raw = execFileSync(
      "bunx",
      [
        "--no-install",
        "oxlint",
        "-c",
        configPath,
        "--deny-warnings",
        "--format",
        "json",
        root,
      ],
      { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
    );
  } catch (error) {
    const execErr = error as { stdout?: string; stderr?: string };
    raw = execErr.stdout ?? "";
    if (!raw.trim()) {
      throw new Error(
        `oxlint failed without JSON output: ${execErr.stderr ?? String(error)}`,
        { cause: error }
      );
    }
  }
  const parsed = JSON.parse(raw) as { diagnostics?: OxlintDiagnostic[] };
  const byFile = new Map<string, OxlintDiagnostic[]>();
  for (const diag of parsed.diagnostics ?? []) {
    const key = path.resolve(repoRoot, diag.filename);
    const list = byFile.get(key) ?? [];
    list.push(diag);
    byFile.set(key, list);
  }
  return byFile;
}

function writeFixtures(root: string, files: Record<string, string>) {
  for (const [relPath, code] of Object.entries(files)) {
    const full = path.join(root, relPath);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, code);
  }
}

describe("oxlint-plugin-baeventos custom boundary and fence rules", () => {
  it("catches forbidden browser->server imports, vendor imports in core, global DB helpers, Effect.run in tests, landmines, and unreasoned disables", () => {
    const root = mkdtempSync(path.join(tmpdir(), "ba-oxlint-plugin-"));
    try {
      const files = {
        "src/effect-ui/pages/BadPage.ts": `import { something } from "#shared/lib/db/client.server.ts";\nexport const x = something;\n`,
        "src/features/events/lib/bad.ts": `import { createDeepSeek } from "@ai-sdk/deepseek";\nexport const x = createDeepSeek;\n`,
        "src/features/events/api/bad.ts": `import { useCloudflareBindings } from "#shared/lib/db/search-bindings.server.ts";\nexport const x = useCloudflareBindings;\n`,
        "src/features/events/bad.test.ts": `// oxlint-disable-next-line no-console\nimport { Effect } from "effect";\nexport const opts = { retry: 2 };\nexport const run = () => Effect.runPromise(Effect.succeed(1));\n`,
        "src/effect-ui/pages/CleanPage.ts": `// oxlint-disable-next-line no-console -- deliberate smoke log\nimport type { EventWithVenue } from "#shared/lib/types.ts";\nexport const ok = (e: EventWithVenue) => e.id;\n`,
      };
      writeFixtures(root, files);
      const byFile = runOxlintBatch(root);
      const codes = (rel: string) =>
        (byFile.get(path.resolve(root, rel)) ?? []).map((d) => d.code);

      expect(codes("src/effect-ui/pages/BadPage.ts")).toContain(
        "baeventos(no-browser-server-imports)"
      );
      expect(codes("src/features/events/lib/bad.ts")).toContain(
        "baeventos(no-vendor-in-core)"
      );
      expect(codes("src/features/events/api/bad.ts")).toContain(
        "baeventos(no-global-db-bindings)"
      );
      const badTestCodes = codes("src/features/events/bad.test.ts");
      expect(badTestCodes).toContain("baeventos(no-effect-run-in-tests)");
      expect(badTestCodes).toContain("baeventos(no-test-landmines)");
      expect(badTestCodes).toContain("baeventos(require-override-reason)");
      expect(codes("src/effect-ui/pages/CleanPage.ts")).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("enforces strictly downward layers and acyclic intra-layer boundaries via no-layer-inversion", () => {
    const root = mkdtempSync(path.join(tmpdir(), "ba-oxlint-layers-"));
    try {
      const cases: Array<[string, string, string | null]> = [
        // Upward layer inversions (including type-only and relative imports)
        [
          "src/shared/contracts/bad.ts",
          `import { readAppConfig } from "#shared/lib/effect/config.ts";\nexport const x = readAppConfig;\n`,
          "baeventos(no-layer-inversion)",
        ],
        [
          "src/shared/lib/ai/bad.ts",
          `import type { ChatTiming } from "#features/chat/lib/timing.ts";\nexport type T = ChatTiming;\n`,
          "baeventos(no-layer-inversion)",
        ],
        [
          "src/shared/lib/effect/bad.ts",
          `import { createTelegramClient } from "#features/telegram/client.ts";\nexport const x = createTelegramClient;\n`,
          "baeventos(no-layer-inversion)",
        ],
        [
          "src/features/events/bad.ts",
          `import { makeRequestLayer } from "#effect-ui/server/backend-live.ts";\nexport const x = makeRequestLayer;\n`,
          "baeventos(no-layer-inversion)",
        ],
        // Intra-layer back-edges (alias and relative)
        [
          "src/shared/domain/bad.ts",
          `import type { Venue } from "../lib/types.ts";\nexport type V = Venue;\n`,
          "baeventos(no-layer-inversion)",
        ],
        [
          "src/shared/lib/effect/bad-runtime.ts",
          `import { makeRequestLayer } from "#shared/runtime/worker-runtime.ts";\nexport const x = makeRequestLayer;\n`,
          "baeventos(no-layer-inversion)",
        ],
        [
          "src/features/auth/api/bad.ts",
          `import { listConversations } from "#features/chat/api/chat-d1.server.ts";\nexport const x = listConversations;\n`,
          "baeventos(no-layer-inversion)",
        ],
        [
          "src/features/events/api/bad.ts",
          `import { readDiscoveryAgenda } from "#features/discovery/api/read-agenda.server.ts";\nexport const x = readDiscoveryAgenda;\n`,
          "baeventos(no-layer-inversion)",
        ],
        [
          "src/features/import/scrapers/bad.ts",
          `import { matchVenueEffect } from "../core/venue-matcher.ts";\nexport const x = matchVenueEffect;\n`,
          "baeventos(no-layer-inversion)",
        ],
        // Browser UI importing server D1 directory (non-.server helper) is blocked
        [
          "src/effect-ui/pages/BadDbImport.ts",
          `import { sqlDisplayableStatus } from "#shared/lib/db/event-visibility.ts";\nexport const x = sqlDisplayableStatus;\n`,
          "baeventos(no-browser-server-imports)",
        ],
        [
          "src/effect-ui/entry.client.ts",
          `import { sqlDisplayableStatus } from "#shared/lib/db/event-visibility.ts";\nexport const x = sqlDisplayableStatus;\n`,
          "baeventos(no-browser-server-imports)",
        ],
        [
          "src/effect-ui/pages/BadDbReexport.ts",
          `export * from "#shared/lib/db/event-visibility.ts";\n`,
          "baeventos(no-browser-server-imports)",
        ],
        [
          "src/shared/lib/db/bad-inline-type.ts",
          `export type W = import("#features/events/lib/home-feed.ts").HomeWindow;\n`,
          "baeventos(no-layer-inversion)",
        ],
        // Valid downward and acyclic same-layer imports pass
        [
          "src/shared/contracts/good.ts",
          `import { BA_TIMEZONE } from "#shared/domain/ba-time.ts";\nexport const tz = BA_TIMEZONE;\n`,
          null,
        ],
        [
          "src/features/chat/api/good.ts",
          `import { d1UserStore } from "#features/auth/api/user-store.server.ts";\nexport const x = d1UserStore;\n`,
          null,
        ],
        [
          "src/effect-ui/pages/GoodClientDb.ts",
          `import { listGuestConversations } from "#shared/lib/client-db/guest-conversations.ts";\nexport const x = listGuestConversations;\n`,
          null,
        ],
      ];
      writeFixtures(
        root,
        Object.fromEntries(cases.map(([rel, code]) => [rel, code]))
      );
      const byFile = runOxlintBatch(root);
      for (const [rel, _code, expectedRule] of cases) {
        const fileCodes = (byFile.get(path.resolve(root, rel)) ?? []).map(
          (d) => d.code
        );
        if (expectedRule) {
          expect(fileCodes, `Expected ${expectedRule} for ${rel}`).toContain(
            expectedRule
          );
        } else {
          expect(
            fileCodes,
            `Expected pass for ${rel}: ${fileCodes.join(", ")}`
          ).toEqual([]);
        }
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("rejects raw Tailwind palette classes and arbitrary hex utilities in Effect UI via no-raw-design-colors", () => {
    const root = mkdtempSync(path.join(tmpdir(), "ba-oxlint-colors-"));
    try {
      const files = {
        "src/effect-ui/pages/BadHexPage.ts": `export const cls = "bg-[#19191d] text-[#d0ff36]";\n`,
        "src/effect-ui/components/BadPalette.ts": `export const cls = \`border border-amber-400/30 text-red-400\`;\n`,
        "src/effect-ui/components/BadEdgeColors.ts":
          [
            `export const a = "border-l-red-400";`,
            `export const b = "bg-mauve-700";`,
            `export const c = "shadow-red-500";`,
            `export const d = "ring-offset-[#abcdef]";`,
            `export const e = "bg-[rgb(1,2,3)]";`,
            `export const f = "caret-[#d0ff36]";`,
          ].join("\n") + "\n",
        "src/effect-ui/components/GoodCard.ts": `export const cls = "rounded-2xl border border-border bg-card text-foreground hover:text-primary";\n`,
      };
      writeFixtures(root, files);
      const byFile = runOxlintBatch(root);
      const codes = (rel: string) =>
        (byFile.get(path.resolve(root, rel)) ?? []).map((d) => d.code);

      expect(codes("src/effect-ui/pages/BadHexPage.ts")).toContain(
        "baeventos(no-raw-design-colors)"
      );
      expect(codes("src/effect-ui/components/BadPalette.ts")).toContain(
        "baeventos(no-raw-design-colors)"
      );
      expect(
        codes("src/effect-ui/components/BadEdgeColors.ts").filter(
          (code) => code === "baeventos(no-raw-design-colors)"
        ).length
      ).toBeGreaterThanOrEqual(6);
      expect(codes("src/effect-ui/components/GoodCard.ts")).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("enforces no-module-level-mutable-state, effect-try-needs-catch, and no-inline-bilingual-copy", () => {
    const root = mkdtempSync(path.join(tmpdir(), "ba-oxlint-wave1-"));
    try {
      const cases: Array<[string, string, string | null]> = [
        [
          "src/effect-ui/server/bad-state.ts",
          `let leaked = 0;\nexport const read = () => leaked;\n`,
          "baeventos(no-module-level-mutable-state)",
        ],
        [
          "src/effect-ui/server/good-state.ts",
          `export const read = () => 1;\n`,
          null,
        ],
        [
          "src/features/events/api/bad-try.ts",
          `import { Effect } from "effect";\nexport const x = Effect.tryPromise(() => Promise.resolve(1));\n`,
          "baeventos(effect-try-needs-catch)",
        ],
        [
          "src/features/events/api/good-try.ts",
          `import { Effect } from "effect";\nexport const x = Effect.tryPromise({ try: () => Promise.resolve(1), catch: (cause) => cause });\n`,
          null,
        ],
        [
          "src/effect-ui/components/BadCopy.ts",
          `export const label = (lang: "es" | "en") => (lang === "en" ? "Save event" : "Guardar evento");\n`,
          "baeventos(no-inline-bilingual-copy)",
        ],
        [
          "src/effect-ui/components/BadCopyObj.ts",
          `export const label = { es: "Guardar", en: "Save" };\n`,
          "baeventos(no-inline-bilingual-copy)",
        ],
        [
          "src/effect-ui/components/GoodLocaleTag.ts",
          `export const tag = (locale: "es" | "en") => (locale === "es" ? "es-AR" : "en-US");\n`,
          null,
        ],
        [
          "src/shared/copy/good-copy.ts",
          `export const label = { es: "Guardar", en: "Save" };\n`,
          null,
        ],
      ];
      writeFixtures(root, Object.fromEntries(cases.map(([r, c]) => [r, c])));
      const byFile = runOxlintBatch(root);
      for (const [rel, _code, expectedRule] of cases) {
        const fileCodes = (byFile.get(path.resolve(root, rel)) ?? []).map(
          (d) => d.code
        );
        if (expectedRule) {
          expect(fileCodes, rel).toContain(expectedRule);
        } else {
          expect(fileCodes, `${rel}: ${fileCodes.join(", ")}`).toEqual([]);
        }
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);
});
