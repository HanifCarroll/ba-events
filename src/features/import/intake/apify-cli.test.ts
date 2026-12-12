import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

import { apifyRequest } from "../../../../scripts/instagram-intake.ts";

it("recovers an Actor-only wrapper on a GET, then uses the full CLI for the paid request", async () => {
  const calls: string[][] = [];
  const api = apifyRequest("/private/wrapper", async (args, body) => {
    calls.push([...args, ...(body ? [body] : [])]);
    if (args[0] === "/private/wrapper")
      return {
        ok: false,
        stderr: "Warning: old version\nError: Command api not found\n",
      };
    return { ok: true, stdout: '{"data":{}}' };
  });
  await expect(api("GET", "users/me/limits")).resolves.toEqual({ data: {} });
  await api(
    "POST",
    "actors/synthetic/runs",
    { timeout: 30 },
    { username: ["synthetic"] }
  );
  expect(calls).toEqual([
    ["/private/wrapper", "api", "GET", "users/me/limits"],
    [
      "bunx",
      "--package",
      "apify-cli@1.10.0",
      "apify",
      "api",
      "GET",
      "users/me/limits",
    ],
    [
      "bunx",
      "--package",
      "apify-cli@1.10.0",
      "apify",
      "api",
      "POST",
      "actors/synthetic/runs",
      "-p",
      '{"timeout":30}',
      "-d",
      "-",
      '{"username":["synthetic"]}',
    ],
  ]);
});

it("does not retry a POST or switch credentials for any other GET failure", async () => {
  for (const [method, stderr] of [
    ["POST", "Error: Command api not found"],
    ["GET", "Error: private provider output"],
  ] as const) {
    const calls: string[] = [];
    const api = apifyRequest("/private/wrapper", async ([command]) => {
      calls.push(command);
      return { ok: false, stderr };
    });
    await expect(api(method, "synthetic")).rejects.toThrow(
      `Apify ${method} request failed; check CLI login`
    );
    expect(calls).toEqual(["/private/wrapper"]);
  }
});

function collectInBun(scenario: "profile" | "unfinished") {
  const dir = mkdtempSync(join(tmpdir(), "ba-collect-"));
  try {
    const apify = join(dir, "apify");
    writeFileSync(
      apify,
      `#!/bin/sh
case "$2 $3" in
  'GET actor-runs/synthetic-run') echo '{"data":{"id":"synthetic-run","status":"SUCCEEDED","defaultDatasetId":"synthetic-dataset","usageTotalUsd":0.0023}}';;
  'GET datasets/synthetic-dataset/items') echo '[{"username":"synthetic_venue","latestPosts":[{"id":"synthetic-post","shortCode":"Synthetic","caption":"Synthetic show"}]}]';;
  'GET users/me/limits') echo '{"data":{"limits":{"maxMonthlyUsageUsd":19},"current":{"monthlyUsageUsd":1}}}';;
  *) exit 1;;
esac
`,
      { mode: 0o700 }
    );
    const cli = fileURLToPath(
      new URL("../../../../scripts/instagram-intake.ts", import.meta.url)
    );
    const preload = fileURLToPath(
      new URL("./collect-cli.fixture.ts", import.meta.url)
    );
    const result = spawnSync(
      "bun",
      ["--no-env-file", "--preload", preload, cli, "collect"],
      {
        encoding: "utf8",
        timeout: 5_000,
        env: {
          PATH: process.env.PATH,
          APIFY_CLI_PATH: apify,
          INTAKE_API_URL: "https://synthetic.invalid",
          INTAKE_API_TOKEN: "synthetic-token",
          COLLECT_FIXTURE: scenario,
        },
      }
    );
    if (result.error) throw result.error;
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

it("prints a JSON summary after the profile dataset subprocess closes", () => {
  const result = collectInBun("profile");
  expect(result).toEqual({
    status: 0,
    stdout: expect.stringContaining('"state": "succeeded"'),
    stderr: "",
  });
  expect(JSON.parse(result.stdout)).toMatchObject({
    state: "succeeded",
    charged_usd: 0.0023,
    posts: 1,
    changed: 1,
    failures: [],
  });
});

it("exits nonzero with a stderr diagnostic when collect is left unfinished", () => {
  expect(collectInBun("unfinished")).toEqual({
    status: 1,
    stdout: "",
    stderr:
      "Instagram intake collect did not finish before the event loop emptied\n",
  });
});
