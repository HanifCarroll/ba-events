import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { checkDependencyAlignment } from "../scripts/check-deps-fresh.mjs";

const repoRoot = path.resolve(import.meta.dirname, "..");

function loadRepoInputs() {
  return {
    pkg: JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8")),
    miseToml: readFileSync(path.join(repoRoot, "mise.toml"), "utf8"),
    ciYaml: readFileSync(
      path.join(repoRoot, ".github/workflows/ci.yml"),
      "utf8"
    ),
  };
}

describe("checkDependencyAlignment", () => {
  it("reports zero drift on the repository files", () => {
    expect(checkDependencyAlignment(loadRepoInputs())).toEqual([]);
  });

  it("flags drift across Bun, Playwright, Effect, @effect/ui previews, and Alchemy", () => {
    const base = loadRepoInputs();

    const bunDrift = checkDependencyAlignment({
      ...base,
      miseToml: base.miseToml.replace(/bun = "[^"]+"/, 'bun = "9.9.9"'),
    });
    expect(bunDrift.some((item) => item.includes("Bun version drift"))).toBe(
      true
    );

    const pwDrift = checkDependencyAlignment({
      ...base,
      ciYaml: base.ciYaml.replace(
        /playwright:v[^-\s]+-noble/,
        "playwright:v9.9.9-noble"
      ),
    });
    expect(
      pwDrift.some((item) => item.includes("Playwright version drift"))
    ).toBe(true);

    const effectDrift = checkDependencyAlignment({
      ...base,
      pkg: {
        ...base.pkg,
        dependencies: {
          ...base.pkg.dependencies,
          "@effect/sql-d1": "9.9.9",
        },
      },
    });
    expect(
      effectDrift.some((item) => item.includes("Core Effect package"))
    ).toBe(true);

    const uiDrift = checkDependencyAlignment({
      ...base,
      pkg: {
        ...base.pkg,
        dependencies: {
          ...base.pkg.dependencies,
          "@effect/ui-kit":
            "https://pkg.pr.new/Effect-TS/ui/@effect/ui-kit@deadbeef",
        },
      },
    });
    expect(
      uiDrift.some((item) => item.includes("@effect/ui preview commit drift"))
    ).toBe(true);

    const alchemyDrift = checkDependencyAlignment({
      ...base,
      pkg: {
        ...base.pkg,
        devDependencies: {
          ...base.pkg.devDependencies,
          alchemy: "2.0.0-beta.999",
        },
      },
    });
    expect(alchemyDrift.some((item) => item.includes("Alchemy package"))).toBe(
      true
    );
  });
});
