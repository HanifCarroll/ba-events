import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const EFFECT_CORE_PACKAGES = [
  "effect",
  "@effect/platform-cloudflare",
  "@effect/platform-bun",
  "@effect/platform-node",
  "@effect/sql-d1",
  "@effect/vitest",
];

function collectDeclaredSpecs(pkg, names) {
  const sections = ["dependencies", "devDependencies", "overrides"];
  const found = new Map();
  for (const name of names) {
    for (const section of sections) {
      const value = pkg[section]?.[name];
      if (typeof value === "string") {
        found.set(`${section}:${name}`, value);
      }
    }
  }
  return found;
}

/** Validates version alignment across package.json, mise.toml, and CI workflow config. */
export function checkDependencyAlignment({ pkg, miseToml, ciYaml }) {
  const issues = [];

  // 1. Bun version in package.json matches mise.toml.
  const pkgBun = /^bun@(.+)$/.exec(pkg.packageManager ?? "")?.[1];
  const miseBun = /^\s*bun\s*=\s*"([^"]+)"/m.exec(miseToml ?? "")?.[1];
  if (!pkgBun) {
    issues.push("package.json is missing packageManager bun@<version>.");
  } else if (!miseBun) {
    issues.push("mise.toml is missing [tools] bun version.");
  } else if (pkgBun !== miseBun) {
    issues.push(
      `Bun version drift: package.json=${pkgBun}, mise.toml=${miseBun}.`
    );
  }

  // 2. Playwright dependency matches the CI container image tag.
  const pkgPlaywright = pkg.dependencies?.playwright;
  const ciPlaywright = /mcr\.microsoft\.com\/playwright:v([^-\s]+)-noble/.exec(
    ciYaml ?? ""
  )?.[1];
  if (!pkgPlaywright) {
    issues.push("package.json is missing dependencies.playwright.");
  } else if (!ciPlaywright) {
    issues.push(
      ".github/workflows/ci.yml is missing mcr.microsoft.com/playwright container tag."
    );
  } else if (pkgPlaywright !== ciPlaywright) {
    issues.push(
      `Playwright version drift: package.json=${pkgPlaywright}, ci.yml=${ciPlaywright}.`
    );
  }

  // 3. Core Effect packages share one exact version.
  const effectSpecs = collectDeclaredSpecs(pkg, EFFECT_CORE_PACKAGES);
  const effectVersions = new Set(effectSpecs.values());
  if (effectVersions.size > 1) {
    const detail = [...effectSpecs.entries()]
      .map(([k, v]) => `${k}=${v}`)
      .join(", ");
    issues.push(`Core Effect package version drift: ${detail}.`);
  }

  // 4. @effect/ui* pkg.pr.new preview URLs share one commit hash.
  const uiPackages = ["@effect/ui", "@effect/ui-kit", "@effect/ui-devtools"];
  const uiSpecs = collectDeclaredSpecs(pkg, uiPackages);
  const uiCommits = new Set();
  for (const [label, spec] of uiSpecs.entries()) {
    const commit = /@([0-9a-f]{7,40})$/.exec(spec)?.[1];
    if (!commit) {
      issues.push(`Unexpected @effect/ui spec format: ${label}=${spec}.`);
    } else {
      uiCommits.add(commit);
    }
  }
  if (uiCommits.size > 1) {
    const detail = [...uiSpecs.entries()]
      .map(([k, v]) => `${k}=${v}`)
      .join(", ");
    issues.push(`@effect/ui preview commit drift: ${detail}.`);
  }

  // 5. Alchemy packages share one exact version.
  const alchemyPackages = [
    "alchemy",
    "@alchemy.run/cloudflare",
    "@alchemy.run/frontend-frameworks",
  ];
  const alchemySpecs = collectDeclaredSpecs(pkg, alchemyPackages);
  const alchemyVersions = new Set(alchemySpecs.values());
  if (alchemyVersions.size > 1) {
    const detail = [...alchemySpecs.entries()]
      .map(([k, v]) => `${k}=${v}`)
      .join(", ");
    issues.push(`Alchemy package version drift: ${detail}.`);
  }

  return issues;
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  const root = process.cwd();
  const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
  const miseToml = readFileSync(resolve(root, "mise.toml"), "utf8");
  const ciYaml = readFileSync(
    resolve(root, ".github/workflows/ci.yml"),
    "utf8"
  );
  const issues = checkDependencyAlignment({ pkg, miseToml, ciYaml });
  if (issues.length > 0) {
    for (const issue of issues) console.error(`DRIFT: ${issue}`);
    process.exit(1);
  }
  console.log(
    "deps:check OK (Bun, Playwright, Effect core, @effect/ui previews, and Alchemy are aligned)."
  );
}
