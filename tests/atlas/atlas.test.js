import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, vi } from "vitest";

import { captureStates, requestedStates } from "./plan.mjs";
import { scenarios } from "./screens.mjs";

const manifest = JSON.parse(
  readFileSync(new URL("../../atlas/atlas.json", import.meta.url), "utf8")
);
const root = fileURLToPath(new URL("../../", import.meta.url));
const kebab = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function checkIds(entries) {
  const ids = new Set();
  for (const { id } of entries) {
    expect(id).toMatch(kebab);
    expect(id.length).toBeLessThanOrEqual(80);
    expect(ids.has(id), `Duplicate ID: ${id}`).toBe(false);
    ids.add(id);
  }
  return ids;
}

function noCapture(value) {
  if (!value || typeof value !== "object") return true;
  return (
    !Object.hasOwn(value, "capture") && Object.values(value).every(noCapture)
  );
}

function repoPath(path) {
  return (
    typeof path === "string" &&
    path.length <= 1024 &&
    !path.includes("\\") &&
    path
      .split("/")
      .every((segment) => segment && ![".", ".."].includes(segment))
  );
}

function expectPairedImages(state) {
  expect(state.viewport, state.id).toBe("desktop");
  expect(state.image, state.id).toBe(`shots/desktop/${state.id}.png`);
  expect(state.phone?.image, `${state.id} needs a phone image`).toBe(
    `shots/phone/${state.id}.png`
  );
}

const pageExclusions = {
  "/events":
    "Renders the same public event search and discovery list without an independent static screen; legacy /events redirects or lists search.",
  "/register": "Redirects to /login; it renders no independent screen.",
  "/en/free-events-this-week":
    "Uses the same agenda and controls as the English Weekend agenda; home-gratis covers the free selection.",
  "/en/things-to-do-today":
    "Uses the same agenda and controls as agenda-english-page and agenda-today-page.",
  "/en/today":
    "Redirects permanently to /en/things-to-do-today; it renders no independent screen.",
  "/en/this-week": "Uses the same agenda and controls as agenda-english-page.",
  "/en/neighborhoods":
    "Uses the same neighborhood directory template, mini-map, and controls as agenda-neighborhoods (/agenda/barrios).",
  "/en/palermo":
    "Uses the same English neighborhood agenda template and controls as agenda-english-neighborhood-page (/en/san-telmo).",
  "/en/recoleta":
    "Uses the same English neighborhood agenda template and controls as agenda-english-neighborhood-page (/en/san-telmo).",
  "/en/villa-crespo":
    "Uses the same English neighborhood agenda template and controls as agenda-english-neighborhood-page (/en/san-telmo).",
  "/en/la-boca":
    "Uses the same English neighborhood agenda template and controls as agenda-english-neighborhood-page (/en/san-telmo).",
  "/en/puerto-madero":
    "Uses the same English neighborhood agenda template and controls as agenda-english-neighborhood-page (/en/san-telmo).",
  "/en/live-music":
    "Uses the same English discovery agenda template and controls as agenda-english-page.",
  "/en/jazz":
    "Uses the same English discovery agenda template and controls as agenda-english-page.",
  "/en/markets":
    "Uses the same English discovery agenda template and controls as agenda-english-page.",
  "/en/theater":
    "Uses the same English discovery agenda template and controls as agenda-english-page.",
  "/en/art-exhibitions":
    "Uses the same English discovery agenda template and controls as agenda-english-page.",
  "/lugares":
    "Uses the same searchable directory layout and sort controls as agenda-neighborhoods (/agenda/barrios).",
  "/en/venues":
    "Uses the same searchable directory layout and sort controls as /lugares and agenda-neighborhoods (/agenda/barrios).",
  "/guia/teatro-independiente-buenos-aires":
    "Uses the same Spanish guide template (capsules, table, venue cards, sources) as guide-music-page.",
  "/guia/agenda-cultural-gratis-buenos-aires":
    "Uses the same Spanish guide template (capsules, table, venue cards, sources) as guide-music-page.",
  "/en/guides/independent-theater-buenos-aires":
    "Uses the same English guide template (capsules, table, venue cards, sources) as guide-music-english-page.",
  "/en/guides/free-culture-buenos-aires":
    "Uses the same English guide template (capsules, table, venue cards, sources) as guide-music-english-page.",
};

function parseEffectUiRoutes(routePaths) {
  return routePaths
    .filter((routePath) => routePath !== "/*")
    .map((routePath) => {
      const normalized = routePath.replace(/:([a-zA-Z0-9_]+)/g, "[$1]");
      const parts = normalized.split("/").filter(Boolean);
      return {
        route: normalized,
        parts,
        parameters: parts.filter((part) => part.startsWith("[")).length,
      };
    })
    .sort((a, b) => a.parameters - b.parameters);
}

function readEffectUiRoutePaths(routesFile) {
  const source = readFileSync(routesFile, "utf8");
  const routePaths = Array.from(
    source.matchAll(/Route\.make\("([^"]+)"/g),
    (match) => match[1]
  );
  for (const redirect of ["/en/today", "/register"]) {
    if (!routePaths.includes(redirect)) routePaths.push(redirect);
  }
  return routePaths;
}

function uncoveredPages(routePaths, states, exclusions = {}) {
  const routes = parseEffectUiRoutes(routePaths);
  const covered = new Set();
  for (const { route } of states) {
    for (const displayPath of route.split(", ")) {
      const parts = displayPath
        .replace(/ \(\w+\)$/, "")
        .split("?")[0]
        .split("/")
        .filter(Boolean);
      const match = routes.find(
        (page) =>
          page.parts.length === parts.length &&
          page.parts.every(
            (part, index) => part === parts[index] || /^\[[^\]]+\]$/.test(part)
          )
      );
      if (match) covered.add(match.route);
    }
  }
  for (const [route, reason] of Object.entries(exclusions)) {
    expect(
      routes.some((page) => page.route === route),
      `Stale Atlas route exclusion: ${route}`
    ).toBe(true);
    expect(
      reason.trim(),
      `Missing Atlas route exclusion reason: ${route}`
    ).not.toBe("");
    covered.add(route);
  }
  return routes
    .map(({ route }) => route)
    .filter((route) => !covered.has(route))
    .sort();
}

test("Atlas states have valid image paths and existing source paths", () => {
  expect(manifest.version).toBe(1);
  expect(manifest.app.id).toBe("ba-events");
  expect(manifest.app.name).toBe("BA Eventos");
  expect(noCapture(manifest)).toBe(true);
  const areas = checkIds(manifest.areas);
  checkIds(manifest.states);
  for (const state of manifest.states) {
    expect(areas.has(state.area), state.id).toBe(true);
    expectPairedImages(state);
    expect(Array.isArray(state.sources), state.id).toBe(true);
    expect(state.sources.length, state.id).toBeGreaterThan(0);
    expect(state.sources.length, state.id).toBeLessThanOrEqual(100);
    for (const path of state.sources) {
      expect(repoPath(path), `${state.id}: ${path}`).toBe(true);
      expect(
        existsSync(resolve(root, path)),
        `${state.id}: missing source ${path}`
      ).toBe(true);
    }
  }
});

test("a laptop state without a phone image fails the viewport check", () => {
  const { phone: _phone, ...laptopOnly } = manifest.states.find(
    ({ id }) => id === "home"
  );
  expect(() => expectPairedImages(laptopOnly)).toThrow(
    "home needs a phone image"
  );
});

test("each user-facing page route has an Atlas state or an explicit reason for exclusion", () => {
  const routes = readEffectUiRoutePaths(
    resolve(root, "src/effect-ui/routes.ts")
  );
  expect(uncoveredPages(routes, manifest.states, pageExclusions)).toEqual([]);
});

test("a new Effect UI route without a map entry or exclusion is reported", () => {
  const routes = ["/new-page", "/agenda/:slug", "/agenda/barrios"];
  expect(uncoveredPages(routes, [{ route: "/agenda/barrios" }])).toEqual([
    "/agenda/[slug]",
    "/new-page",
  ]);
  expect(
    uncoveredPages(routes, [
      { route: "/agenda/barrios" },
      { route: "/agenda/hoy" },
    ])
  ).toEqual(["/new-page"]);
});

test("Atlas flows have valid shapes, unique IDs, and continuous steps with valid references", () => {
  const states = checkIds(manifest.states);
  const areas = checkIds(manifest.areas);
  checkIds(manifest.flows);
  for (const flow of manifest.flows) {
    const { id, area, steps, branches } = flow;
    expect(Object.keys(flow).sort(), id).toEqual([
      "area",
      "branches",
      "goal",
      "id",
      "name",
      "steps",
    ]);
    expect(Array.isArray(steps), `${id}: steps`).toBe(true);
    expect(Array.isArray(branches), `${id}: branches`).toBe(true);
    expect(areas.has(area), id).toBe(true);
    expect(steps.length, id).toBeGreaterThan(0);
    for (const [index, step] of steps.entries()) {
      expect(Object.keys(step).sort(), `${id}: steps[${index}]`).toEqual([
        "action",
        "from",
        "to",
      ]);
      if (index > 0) expect(step.from, id).toBe(steps[index - 1].to);
    }
    for (const [index, branch] of branches.entries()) {
      expect(Object.keys(branch).sort(), `${id}: branches[${index}]`).toEqual([
        "action",
        "from",
        "kind",
        "to",
      ]);
      expect(["alt", "error", "empty"], id).toContain(branch.kind);
    }
    for (const { from, to, action } of [...steps, ...branches]) {
      expect(states.has(from), `${id}: ${from}`).toBe(true);
      expect(states.has(to), `${id}: ${to}`).toBe(true);
      expect(action.trim(), id).not.toBe("");
    }
  }
});

test("manifest states and callable capture steps match in both directions without duplicates", () => {
  const entries = scenarios.flatMap(({ steps }) => Object.entries(steps));
  expect(entries.map(([id]) => id).sort()).toEqual(
    manifest.states.map(({ id }) => id).sort()
  );
  for (const [id, step] of entries) expect(typeof step, id).toBe("function");
});

test("saved-upcoming requires the selected tab and the featured card on /saved", async () => {
  const step = scenarios.find(({ steps }) =>
    Object.hasOwn(steps, "saved-upcoming")
  ).steps["saved-upcoming"];
  const clickSaved = vi.fn();
  const menu = { getByRole: () => ({ click: clickSaved }) };
  const waitForTab = vi.fn();
  const card = {};
  const heading = {};
  const filterCards = vi.fn(() => card);
  const main = {
    getByRole: vi.fn((role) =>
      role === "button" ? { waitFor: waitForTab } : { filter: filterCards }
    ),
  };
  const p = {
    getByRole: vi.fn((role) =>
      role === "dialog" ? menu : role === "main" ? main : heading
    ),
    waitForURL: vi.fn(),
  };

  expect(await step({ p })).toBe(card);
  expect(clickSaved).toHaveBeenCalledBefore(p.waitForURL);
  expect(p.waitForURL).toHaveBeenCalledBefore(waitForTab);
  expect(main.getByRole).toHaveBeenCalledWith("button", {
    name: /^Próximos\s*1$/,
    pressed: true,
  });
  expect(main.getByRole).toHaveBeenCalledWith("article");
  expect(filterCards).toHaveBeenCalledWith({ has: heading });
  const [isSavedPage] = p.waitForURL.mock.calls[0];
  expect(isSavedPage(new URL("https://example.test/events/fixture"))).toBe(
    false
  );
  expect(isSavedPage(new URL("https://example.test/saved"))).toBe(true);
  expect(waitForTab).toHaveBeenCalledWith({ state: "visible" });
  waitForTab.mockRejectedValueOnce(new Error("Upcoming tab not selected"));
  await expect(step({ p })).rejects.toThrow("Upcoming tab not selected");
});

test("chat-pending accepts a new conversation URL that carries the language", async () => {
  const step = scenarios.find(({ steps }) =>
    Object.hasOwn(steps, "chat-pending")
  ).steps["chat-pending"];
  const stop = {};
  const control = { click: vi.fn(), fill: vi.fn() };
  const composer = { getByRole: () => control };
  const p = {
    getByRole: () => ({ getByRole: () => stop }),
    locator: () => composer,
    waitForLoadState: vi.fn(),
    waitForURL: vi.fn(),
  };

  expect(await step({ p, go: vi.fn() })).toBe(stop);
  const [isConversation] = p.waitForURL.mock.calls[0];
  for (const path of ["/chat/abc", "/chat/abc?lang=es"])
    expect(isConversation(new URL(path, "https://example.test")), path).toBe(
      true
    );
  for (const path of ["/chat", "/chat?lang=es", "/?next=/chat/abc"])
    expect(isConversation(new URL(path, "https://example.test")), path).toBe(
      false
    );
});

test("the capture plan selects only requested states and reports unknown IDs", () => {
  const { states, unknown } = requestedStates(
    manifest,
    "home,not-mapped,home,chat-new"
  );
  expect(states.map(({ id }) => id)).toEqual(["home", "chat-new"]);
  expect(unknown).toEqual([{ id: "not-mapped", reason: "unknown state" }]);
  expect(requestedStates(manifest).states).toEqual(manifest.states);
});

test("the entry point reports an unknown-only selection without a build or browser", () => {
  const out = mkdtempSync(join(tmpdir(), "ba-events-atlas-test-"));
  try {
    const run = spawnSync(
      "bash",
      ["atlas/capture.sh", "--out", out, "--only", "not-mapped"],
      {
        cwd: root,
        env: { ...process.env, ATLAS_ENV_DIR: out },
        encoding: "utf8",
        timeout: 5000,
      }
    );
    expect(run.status, run.stderr).toBe(2);
    expect(run.stdout).toBe("");
    expect(JSON.parse(readFileSync(join(out, "result.json"), "utf8"))).toEqual({
      commit: expect.stringMatching(/^[a-f0-9]{40}$/),
      captured: [],
      failed: [{ id: "not-mapped", reason: "unknown state" }],
    });
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("a failed viewport is retried once independently without redoing successful images", async () => {
  const { states } = requestedStates(manifest, "home,home-glossary");
  const calls = [];
  const failures = await captureStates(
    states,
    scenarios,
    async (_scenario, viewport, wanted) => {
      calls.push([viewport, [...wanted.keys()]]);
      if (viewport === "desktop" && wanted.size === 2)
        return new Map([["home", "initial failure"]]);
      if (viewport === "phone")
        return new Map([["home-glossary", "test timeout"]]);
      return new Map();
    }
  );
  expect(calls).toEqual([
    ["desktop", ["home", "home-glossary"]],
    ["desktop", ["home"]],
    ["phone", ["home", "home-glossary"]],
    ["phone", ["home-glossary"]],
    ["phone", ["home-glossary"]],
  ]);
  expect([...failures]).toEqual([["home-glossary", "phone: test timeout"]]);
});

test("Atlas capture keeps a screen that passes on its second retry", async () => {
  const { states } = requestedStates(manifest, "home");
  let attempts = 0;
  const failures = await captureStates(
    states,
    scenarios,
    async (_scenario, viewport, wanted) => {
      if (viewport !== "desktop") return new Map();
      attempts += 1;
      return attempts < 3 ? new Map([["home", "timed out"]]) : new Map();
    }
  );
  expect(attempts).toBe(3);
  expect([...failures]).toEqual([]);
});

test("skip-install and skip-build fail fast and preserve existing capture outputs when dependencies are incomplete", () => {
  const scratch = mkdtempSync(join(tmpdir(), "ba-events-atlas-preserve-"));
  const repo = join(scratch, "repo");
  const out = join(scratch, "out");
  try {
    mkdirSync(join(repo, "atlas"), { recursive: true });
    mkdirSync(join(repo, "tests/atlas"), { recursive: true });
    mkdirSync(join(repo, "node_modules"), { recursive: true });
    mkdirSync(join(repo, "dist/server"), { recursive: true });
    mkdirSync(join(repo, "dist/client"), { recursive: true });
    cpSync(join(root, "atlas/capture.sh"), join(repo, "atlas/capture.sh"));
    cpSync(join(root, "atlas/atlas.json"), join(repo, "atlas/atlas.json"));
    cpSync(join(root, "tests/atlas"), join(repo, "tests/atlas"), {
      recursive: true,
    });
    writeFileSync(join(repo, "dist/server/index.js"), "export default {};\n");

    const shotPath = join(out, "shots/desktop/home.png");
    mkdirSync(join(out, "shots/desktop"), { recursive: true });
    writeFileSync(shotPath, "previous-shot");
    const resultPath = join(out, "result.json");
    writeFileSync(resultPath, '{"previous":true}\n');

    spawnSync("git", ["init", "-b", "main"], { cwd: repo });
    spawnSync("git", ["config", "user.email", "test@example.test"], {
      cwd: repo,
    });
    spawnSync("git", ["config", "user.name", "Test"], { cwd: repo });
    spawnSync("git", ["add", "atlas", "tests"], { cwd: repo });
    spawnSync("git", ["commit", "-m", "fixture"], { cwd: repo });

    const run = spawnSync(
      "bash",
      [
        "atlas/capture.sh",
        "--out",
        out,
        "--only",
        "home",
        "--skip-install",
        "--skip-build",
      ],
      {
        cwd: repo,
        env: { ...process.env, ATLAS_ENV_DIR: out },
        encoding: "utf8",
        timeout: 15_000,
      }
    );
    expect(run.status).not.toBe(0);
    expect(readFileSync(shotPath, "utf8")).toBe("previous-shot");
    expect(readFileSync(resultPath, "utf8")).toBe('{"previous":true}\n');

    // Direct capture.mjs invocation also preserves previous outputs if playwright cannot import.
    const direct = spawnSync("node", ["tests/atlas/capture.mjs"], {
      cwd: repo,
      env: {
        ...process.env,
        ATLAS_OUT: out,
        ATLAS_ONLY: "home",
        ATLAS_COMMIT: "0".repeat(40),
        ATLAS_CERT: join(scratch, "missing-cert.pem"),
      },
      encoding: "utf8",
      timeout: 15_000,
    });
    expect(direct.status).not.toBe(0);
    expect(readFileSync(shotPath, "utf8")).toBe("previous-shot");
    expect(readFileSync(resultPath, "utf8")).toBe('{"previous":true}\n');
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("Atlas capture preserves previous outputs when local app setup fails after poster generation", () => {
  const scratch = mkdtempSync(join(tmpdir(), "ba-events-atlas-post-posters-"));
  const repo = join(scratch, "repo");
  const out = join(scratch, "out");
  try {
    mkdirSync(join(repo, "atlas"), { recursive: true });
    mkdirSync(join(repo, "tests/atlas"), { recursive: true });
    mkdirSync(join(repo, "node_modules/playwright"), { recursive: true });
    cpSync(join(root, "atlas/atlas.json"), join(repo, "atlas/atlas.json"));
    cpSync(join(root, "tests/atlas"), join(repo, "tests/atlas"), {
      recursive: true,
    });

    writeFileSync(
      join(repo, "node_modules/playwright/package.json"),
      JSON.stringify({
        name: "playwright",
        type: "module",
        exports: "./index.mjs",
      })
    );
    writeFileSync(
      join(repo, "node_modules/playwright/index.mjs"),
      "export const chromium = { launch: async () => ({ close: async () => {} }) };\n"
    );
    writeFileSync(
      join(repo, "tests/atlas/local-app.mjs"),
      [
        'export const ids = { featured: "f" };',
        "export const mockChat = async () => () => {};",
        'export const posters = async () => { console.error("POSTERS_OK"); return []; };',
        'export const withLocalApp = async () => { throw new Error("simulated D1 setup failure"); };',
      ].join("\n") + "\n"
    );

    const certPath = join(scratch, "cert.pem");
    const keyPath = join(scratch, "key.pem");
    spawnSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=127.0.0.1",
        "-keyout",
        keyPath,
        "-out",
        certPath,
      ],
      { stdio: "ignore" }
    );

    const shotPath = join(out, "shots/desktop/home.png");
    mkdirSync(join(out, "shots/desktop"), { recursive: true });
    writeFileSync(shotPath, "previous-shot");
    const resultPath = join(out, "result.json");
    writeFileSync(resultPath, '{"previous":true}\n');

    spawnSync("git", ["init", "-b", "main"], { cwd: repo });
    spawnSync("git", ["config", "user.email", "test@example.test"], {
      cwd: repo,
    });
    spawnSync("git", ["config", "user.name", "Test"], { cwd: repo });
    spawnSync("git", ["add", "atlas", "tests"], { cwd: repo });
    spawnSync("git", ["commit", "-m", "fixture"], { cwd: repo });

    const run = spawnSync("node", ["tests/atlas/capture.mjs"], {
      cwd: repo,
      env: {
        ...process.env,
        ATLAS_OUT: out,
        ATLAS_ONLY: "home",
        ATLAS_COMMIT: "0".repeat(40),
        ATLAS_CERT: certPath,
      },
      encoding: "utf8",
      timeout: 15_000,
    });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("POSTERS_OK");
    expect(readFileSync(shotPath, "utf8")).toBe("previous-shot");
    expect(readFileSync(resultPath, "utf8")).toBe('{"previous":true}\n');
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("Atlas capture rolls back publication cleanly when writing the second viewport image fails", () => {
  const scratch = mkdtempSync(join(tmpdir(), "ba-events-atlas-publish-fail-"));
  const repo = join(scratch, "repo");
  const out = join(scratch, "out");
  const desktopDir = join(out, "shots/desktop");
  const phoneDir = join(out, "shots/phone");
  try {
    mkdirSync(join(repo, "atlas"), { recursive: true });
    mkdirSync(join(repo, "tests/atlas"), { recursive: true });
    mkdirSync(join(repo, "node_modules/playwright"), { recursive: true });
    cpSync(join(root, "atlas/atlas.json"), join(repo, "atlas/atlas.json"));
    cpSync(join(root, "tests/atlas"), join(repo, "tests/atlas"), {
      recursive: true,
    });

    writeFileSync(
      join(repo, "node_modules/playwright/package.json"),
      JSON.stringify({
        name: "playwright",
        type: "module",
        exports: "./index.mjs",
      })
    );
    writeFileSync(
      join(repo, "node_modules/playwright/index.mjs"),
      [
        "const page = { setDefaultTimeout() {} };",
        "const context = { addInitScript: async () => {}, routeWebSocket: async () => {}, route: async () => {}, newPage: async () => page, close: async () => {} };",
        "export const chromium = { launch: async () => ({ newContext: async () => context, close: async () => {} }) };",
      ].join("\n") + "\n"
    );
    writeFileSync(
      join(repo, "tests/atlas/local-app.mjs"),
      [
        'export const ids = { featured: "f" };',
        "export const mockChat = async () => () => {};",
        "export const posters = async () => [];",
        'export const withLocalApp = async (_f, _x, fn) => fn({ origin: "https://127.0.0.1:1", mail: {}, db: {} });',
      ].join("\n") + "\n"
    );
    writeFileSync(
      join(repo, "tests/atlas/screenshot.mjs"),
      [
        "export class PresentationError extends Error {}",
        "export const viewports = { desktop: { viewport: { width: 1440, height: 900 } }, phone: { viewport: { width: 390, height: 844 } } };",
        'export const screenshot = async (_p, viewport) => Buffer.from("new-" + viewport);',
      ].join("\n") + "\n"
    );
    writeFileSync(
      join(repo, "tests/atlas/screens.mjs"),
      [
        "const proof = { waitFor: async () => {}, isVisible: async () => true };",
        'export const scenarios = [{ fixture: "default", steps: { home: async () => proof } }];',
      ].join("\n") + "\n"
    );

    const certPath = join(scratch, "cert.pem");
    const keyPath = join(scratch, "key.pem");
    spawnSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=127.0.0.1",
        "-keyout",
        keyPath,
        "-out",
        certPath,
      ],
      { stdio: "ignore" }
    );

    mkdirSync(desktopDir, { recursive: true });
    mkdirSync(phoneDir, { recursive: true });
    const desktopShot = join(desktopDir, "home.png");
    const phoneShot = join(phoneDir, "home.png");
    const resultPath = join(out, "result.json");
    writeFileSync(desktopShot, "previous-desktop");
    writeFileSync(phoneShot, "previous-phone");
    writeFileSync(resultPath, '{"previous":true}\n');
    chmodSync(phoneDir, 0o555);

    spawnSync("git", ["init", "-b", "main"], { cwd: repo });
    spawnSync("git", ["config", "user.email", "test@example.test"], {
      cwd: repo,
    });
    spawnSync("git", ["config", "user.name", "Test"], { cwd: repo });
    spawnSync("git", ["add", "atlas", "tests"], { cwd: repo });
    spawnSync("git", ["commit", "-m", "fixture"], { cwd: repo });

    const run = spawnSync("node", ["tests/atlas/capture.mjs"], {
      cwd: repo,
      env: {
        ...process.env,
        ATLAS_OUT: out,
        ATLAS_ONLY: "home",
        ATLAS_COMMIT: "0".repeat(40),
        ATLAS_CERT: certPath,
      },
      encoding: "utf8",
      timeout: 15_000,
    });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("Atlas: captured desktop/home");
    expect(run.stderr).toContain("Atlas: captured phone/home");
    expect(readFileSync(desktopShot, "utf8")).toBe("previous-desktop");
    expect(readFileSync(phoneShot, "utf8")).toBe("previous-phone");
    expect(readFileSync(resultPath, "utf8")).toBe('{"previous":true}\n');
    expect(readdirSync(desktopDir)).toEqual(["home.png"]);
  } finally {
    chmodSync(phoneDir, 0o755);
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("Atlas capture rolls back publication when a failed state's prior screenshot cannot be inspected", () => {
  const scratch = mkdtempSync(join(tmpdir(), "ba-events-atlas-stat-fail-"));
  const repo = join(scratch, "repo");
  const out = join(scratch, "out");
  const desktopDir = join(out, "shots/desktop");
  const phoneDir = join(out, "shots/phone");
  try {
    mkdirSync(join(repo, "atlas"), { recursive: true });
    mkdirSync(join(repo, "tests/atlas"), { recursive: true });
    mkdirSync(join(repo, "node_modules/playwright"), { recursive: true });
    cpSync(join(root, "atlas/atlas.json"), join(repo, "atlas/atlas.json"));
    cpSync(join(root, "tests/atlas"), join(repo, "tests/atlas"), {
      recursive: true,
    });

    writeFileSync(
      join(repo, "node_modules/playwright/package.json"),
      JSON.stringify({
        name: "playwright",
        type: "module",
        exports: "./index.mjs",
      })
    );
    writeFileSync(
      join(repo, "node_modules/playwright/index.mjs"),
      [
        "const page = { setDefaultTimeout() {} };",
        "const context = { addInitScript: async () => {}, routeWebSocket: async () => {}, route: async () => {}, newPage: async () => page, close: async () => {} };",
        "export const chromium = { launch: async () => ({ newContext: async () => context, close: async () => {} }) };",
      ].join("\n") + "\n"
    );
    writeFileSync(
      join(repo, "tests/atlas/local-app.mjs"),
      [
        'export const ids = { featured: "f" };',
        "export const mockChat = async () => () => {};",
        "export const posters = async () => [];",
        'export const withLocalApp = async (_f, _x, fn) => fn({ origin: "https://127.0.0.1:1", mail: {}, db: {} });',
      ].join("\n") + "\n"
    );
    writeFileSync(
      join(repo, "tests/atlas/screenshot.mjs"),
      [
        "export class PresentationError extends Error {}",
        "export const viewports = { desktop: { viewport: { width: 1440, height: 900 } }, phone: { viewport: { width: 390, height: 844 } } };",
        'export const screenshot = async (_p, viewport) => Buffer.from("new-" + viewport);',
      ].join("\n") + "\n"
    );
    writeFileSync(
      join(repo, "tests/atlas/screens.mjs"),
      [
        'import { PresentationError } from "./screenshot.mjs";',
        'export const scenarios = [{ fixture: "default", steps: { home: async () => { throw new PresentationError("boom"); } } }];',
      ].join("\n") + "\n"
    );

    const certPath = join(scratch, "cert.pem");
    const keyPath = join(scratch, "key.pem");
    spawnSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=127.0.0.1",
        "-keyout",
        keyPath,
        "-out",
        certPath,
      ],
      { stdio: "ignore" }
    );

    mkdirSync(desktopDir, { recursive: true });
    mkdirSync(phoneDir, { recursive: true });
    const desktopShot = join(desktopDir, "home.png");
    const phoneShot = join(phoneDir, "home.png");
    const resultPath = join(out, "result.json");
    writeFileSync(desktopShot, "previous-desktop");
    writeFileSync(phoneShot, "previous-phone");
    writeFileSync(resultPath, '{"previous":true}\n');
    chmodSync(phoneDir, 0o000);

    spawnSync("git", ["init", "-b", "main"], { cwd: repo });
    spawnSync("git", ["config", "user.email", "test@example.test"], {
      cwd: repo,
    });
    spawnSync("git", ["config", "user.name", "Test"], { cwd: repo });
    spawnSync("git", ["add", "atlas", "tests"], { cwd: repo });
    spawnSync("git", ["commit", "-m", "fixture"], { cwd: repo });

    const run = spawnSync("node", ["tests/atlas/capture.mjs"], {
      cwd: repo,
      env: {
        ...process.env,
        ATLAS_OUT: out,
        ATLAS_ONLY: "home",
        ATLAS_COMMIT: "0".repeat(40),
        ATLAS_CERT: certPath,
      },
      encoding: "utf8",
      timeout: 15_000,
    });
    chmodSync(phoneDir, 0o755);
    expect(run.status).toBe(1);
    expect(readFileSync(desktopShot, "utf8")).toBe("previous-desktop");
    expect(readFileSync(phoneShot, "utf8")).toBe("previous-phone");
    expect(readFileSync(resultPath, "utf8")).toBe('{"previous":true}\n');
    expect(readdirSync(out).sort()).toEqual(["result.json", "shots"]);
    expect(readdirSync(desktopDir)).toEqual(["home.png"]);
    expect(readdirSync(phoneDir)).toEqual(["home.png"]);
  } finally {
    chmodSync(phoneDir, 0o755);
    rmSync(scratch, { recursive: true, force: true });
  }
});
