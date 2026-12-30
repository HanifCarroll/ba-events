import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { parse as parseYaml } from "yaml";

const EFFECT_CORE_PACKAGES = [
  "effect",
  "@effect/platform-cloudflare",
  "@effect/platform-bun",
  "@effect/platform-node",
  "@effect/sql-d1",
  "@effect/vitest",
];

const PLAYWRIGHT_IMAGE_BASE_RE = /^mcr\.microsoft\.com\/playwright(?:$|:|@)/;
const PLAYWRIGHT_IMAGE_RE =
  /^mcr\.microsoft\.com\/playwright:v(\d+\.\d+\.\d+)(?:-[A-Za-z0-9._-]+)?(?:@sha256:[0-9a-f]+)?$/;

function parseWorkflowYaml(label, source, issues) {
  let doc;
  try {
    doc = parseYaml(source ?? "");
  } catch (error) {
    issues.push(
      `${label} failed to parse as YAML: ${error instanceof Error ? error.message : String(error)}.`
    );
    return null;
  }
  if (
    !doc ||
    typeof doc !== "object" ||
    !doc.jobs ||
    typeof doc.jobs !== "object"
  ) {
    issues.push(`${label} is missing top-level jobs mapping.`);
    return null;
  }
  return doc;
}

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

function inspectWorkflowBunPins(label, doc, pkgBun, issues) {
  let pinCount = 0;
  for (const [jobId, job] of Object.entries(doc.jobs)) {
    const steps = Array.isArray(job?.steps) ? job.steps : [];
    for (const step of steps) {
      if (!step || typeof step !== "object") continue;
      const usesSetupBun =
        typeof step.uses === "string" &&
        step.uses.startsWith("oven-sh/setup-bun");
      const withMap =
        step.with && typeof step.with === "object" ? step.with : undefined;
      const hasBunVersionKey =
        withMap !== undefined && Object.hasOwn(withMap, "bun-version");
      if (!usesSetupBun && !hasBunVersionKey) continue;

      pinCount++;
      const raw = withMap?.["bun-version"];
      const version =
        raw === undefined || raw === null ? "" : String(raw).trim();
      if (!version) {
        issues.push(
          `${label} job "${jobId}" setup-bun step is missing bun-version.`
        );
      } else if (version !== pkgBun) {
        issues.push(
          `Bun version drift: package.json=${pkgBun}, ${label} (${jobId})=${version}.`
        );
      }
    }
  }
  if (pinCount === 0) {
    issues.push(`${label} is missing active bun-version pins.`);
  }
}

function inspectWorkflowPlaywrightImages(
  label,
  doc,
  pkgPlaywright,
  issues,
  { required }
) {
  let imageCount = 0;
  for (const [jobId, job] of Object.entries(doc.jobs)) {
    const images = [];
    if (typeof job?.container === "string") {
      images.push(job.container);
    } else if (typeof job?.container?.image === "string") {
      images.push(job.container.image);
    }
    if (job?.services && typeof job.services === "object") {
      for (const service of Object.values(job.services)) {
        if (typeof service === "string") {
          images.push(service);
        } else if (typeof service?.image === "string") {
          images.push(service.image);
        }
      }
    }

    for (const image of images) {
      if (!PLAYWRIGHT_IMAGE_BASE_RE.test(image)) continue;
      imageCount++;
      const match = PLAYWRIGHT_IMAGE_RE.exec(image);
      if (!match) {
        issues.push(
          `${label} job "${jobId}" uses unparseable Playwright container image: ${image}.`
        );
      } else if (match[1] !== pkgPlaywright) {
        issues.push(
          `Playwright version drift: package.json=${pkgPlaywright}, ${label} (${jobId})=${match[1]} (${image}).`
        );
      }
    }
  }
  if (required && imageCount === 0) {
    issues.push(
      `${label} is missing active mcr.microsoft.com/playwright container image tag.`
    );
  }
}

/** Validates version alignment across package.json, mise.toml, and CI workflow config. */
export function checkDependencyAlignment({
  pkg,
  miseToml,
  ciYaml,
  generativeYaml,
}) {
  const issues = [];
  const ciDoc = parseWorkflowYaml(".github/workflows/ci.yml", ciYaml, issues);
  const generativeDoc = parseWorkflowYaml(
    ".github/workflows/generative.yml",
    generativeYaml,
    issues
  );

  // 1. Bun version in package.json matches mise.toml and every active setup-bun pin in workflows.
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
  if (pkgBun) {
    if (ciDoc) {
      inspectWorkflowBunPins(".github/workflows/ci.yml", ciDoc, pkgBun, issues);
    }
    if (generativeDoc) {
      inspectWorkflowBunPins(
        ".github/workflows/generative.yml",
        generativeDoc,
        pkgBun,
        issues
      );
    }
  }

  // 2. Playwright dependency matches every active CI/generative container or service image tag.
  const pkgPlaywright = pkg.dependencies?.playwright;
  if (!pkgPlaywright) {
    issues.push("package.json is missing dependencies.playwright.");
  } else {
    if (ciDoc) {
      inspectWorkflowPlaywrightImages(
        ".github/workflows/ci.yml",
        ciDoc,
        pkgPlaywright,
        issues,
        { required: true }
      );
    }
    if (generativeDoc) {
      inspectWorkflowPlaywrightImages(
        ".github/workflows/generative.yml",
        generativeDoc,
        pkgPlaywright,
        issues,
        { required: false }
      );
    }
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
  const generativeYaml = readFileSync(
    resolve(root, ".github/workflows/generative.yml"),
    "utf8"
  );
  const issues = checkDependencyAlignment({
    pkg,
    miseToml,
    ciYaml,
    generativeYaml,
  });
  if (issues.length > 0) {
    for (const issue of issues) console.error(`DRIFT: ${issue}`);
    process.exit(1);
  }
  console.log(
    "deps:check OK (Bun, Playwright, Effect core, @effect/ui previews, and Alchemy are aligned)."
  );
}
