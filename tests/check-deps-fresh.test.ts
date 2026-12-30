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
    generativeYaml: readFileSync(
      path.join(repoRoot, ".github/workflows/generative.yml"),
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

    const ciBunDrift = checkDependencyAlignment({
      ...base,
      ciYaml: base.ciYaml.replace("bun-version: 1.3.14", "bun-version: 1.2.0"),
    });
    expect(ciBunDrift.some((item) => item.includes("1.2.0"))).toBe(true);

    const inlineCiBunDrift = checkDependencyAlignment({
      ...base,
      ciYaml: base.ciYaml.replace(
        /with:\n(\s+)bun-version: 1\.3\.14/,
        "with: { bun-version: 1.2.0 }"
      ),
    });
    expect(inlineCiBunDrift.some((item) => item.includes("1.2.0"))).toBe(true);

    const generativeBunDrift = checkDependencyAlignment({
      ...base,
      generativeYaml: base.generativeYaml.replace(
        "bun-version: 1.3.14",
        "bun-version: 1.2.0"
      ),
    });
    expect(
      generativeBunDrift.some(
        (item) => item.includes("generative.yml") && item.includes("1.2.0")
      )
    ).toBe(true);

    const inlineGenerativeBunDrift = checkDependencyAlignment({
      ...base,
      generativeYaml: base.generativeYaml.replace(
        /with:\n(\s+)bun-version: 1\.3\.14/,
        "with: { bun-version: 1.2.0 }"
      ),
    });
    expect(
      inlineGenerativeBunDrift.some(
        (item) => item.includes("generative.yml") && item.includes("1.2.0")
      )
    ).toBe(true);

    const missingCiBun = checkDependencyAlignment({
      ...base,
      ciYaml: base.ciYaml.replaceAll("bun-version: 1.3.14", "bun-removed: 1"),
    });
    expect(
      missingCiBun.some((item) => item.includes("missing bun-version"))
    ).toBe(true);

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

    const jammyPwDrift = checkDependencyAlignment({
      ...base,
      ciYaml: `${base.ciYaml}\n  extra-browser:\n    runs-on: ubuntu-24.04\n    container: mcr.microsoft.com/playwright:v1.56.0-jammy\n    steps: []\n`,
    });
    expect(jammyPwDrift.some((item) => item.includes("v1.56.0-jammy"))).toBe(
      true
    );

    const generativeContainerPwDrift = checkDependencyAlignment({
      ...base,
      generativeYaml: `${base.generativeYaml}\n  extra-browser:\n    runs-on: ubuntu-24.04\n    container: mcr.microsoft.com/playwright:v1.56.0-jammy\n    steps: []\n`,
    });
    expect(
      generativeContainerPwDrift.some(
        (item) =>
          item.includes("generative.yml") && item.includes("v1.56.0-jammy")
      )
    ).toBe(true);

    const generativeServicePwDrift = checkDependencyAlignment({
      ...base,
      generativeYaml: `${base.generativeYaml}\n  extra-service:\n    runs-on: ubuntu-24.04\n    services:\n      pw:\n        image: mcr.microsoft.com/playwright:v1.56.0-oracular\n    steps: []\n`,
    });
    expect(
      generativeServicePwDrift.some(
        (item) =>
          item.includes("generative.yml") && item.includes("v1.56.0-oracular")
      )
    ).toBe(true);

    const untaggedServicePw = checkDependencyAlignment({
      ...base,
      ciYaml: `${base.ciYaml}\n  extra-untagged:\n    runs-on: ubuntu-24.04\n    services:\n      pw:\n        image: mcr.microsoft.com/playwright\n    steps: []\n`,
    });
    expect(
      untaggedServicePw.some(
        (item) =>
          item.includes("unparseable Playwright container image") &&
          item.includes("mcr.microsoft.com/playwright")
      )
    ).toBe(true);

    const commentedPwDrift = checkDependencyAlignment({
      ...base,
      ciYaml: base.ciYaml.replace(
        /(\s*)image:\s*(mcr\.microsoft\.com\/playwright:v[^-\s]+-noble)/,
        "$1# image: $2\n$1image: mcr.microsoft.com/playwright:v9.9.9-noble"
      ),
    });
    expect(commentedPwDrift.some((item) => item.includes("9.9.9"))).toBe(true);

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
