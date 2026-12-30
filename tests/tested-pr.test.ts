import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  decide,
  expectedPrRunTitle,
  REQUIRED_JOBS,
} from "../.github/scripts/tested-pr.mjs";

const REPO = "HanifCarroll/ba-events";
const MERGE_SHA = "1111111111111111111111111111111111111111";
const HEAD_SHA = "2222222222222222222222222222222222222222";
const PREV_MAIN = "3333333333333333333333333333333333333333";
const TREE_SHA = "4444444444444444444444444444444444444444";

const RUNS_URL = `/repos/${REPO}/actions/runs?head_sha=${HEAD_SHA}&event=pull_request&per_page=100`;

// Models GitHub's real post-merge payload where workflow_run.pull_requests is empty
// and trigger-time ownership survives in display_title via run-name.
const matchingRun = (overrides: Record<string, unknown> = {}) => ({
  id: 999,
  path: ".github/workflows/ci.yml",
  status: "completed",
  conclusion: "success",
  created_at: "2026-12-30T11:50:00Z",
  display_title: expectedPrRunTitle(300, "main"),
  pull_requests: [],
  ...overrides,
});

const allPassingJobs = () =>
  REQUIRED_JOBS.map((name) => ({ name, conclusion: "success" }));

function makeApi(overrides: Record<string, unknown> = {}) {
  const defaults: Record<string, unknown> = {
    [`/repos/${REPO}/commits/${MERGE_SHA}/pulls`]: [
      {
        number: 300,
        merged_at: "2026-12-30T12:00:00Z",
        merge_commit_sha: MERGE_SHA,
        base: { ref: "main" },
        head: { sha: HEAD_SHA },
      },
    ],
    [`/repos/${REPO}/commits/${MERGE_SHA}`]: {
      commit: { tree: { sha: TREE_SHA } },
      parents: [{ sha: PREV_MAIN }],
    },
    [`/repos/${REPO}/commits/${HEAD_SHA}`]: {
      commit: { tree: { sha: TREE_SHA } },
    },
    [`/repos/${REPO}/compare/${PREV_MAIN}...${HEAD_SHA}`]: {
      status: "ahead",
    },
    [`/repos/${REPO}/issues/300/timeline?per_page=100&page=1`]: [],
    [RUNS_URL]: {
      workflow_runs: [matchingRun()],
    },
    [`/repos/${REPO}/actions/runs/999/jobs?filter=latest&per_page=100`]: {
      jobs: allPassingJobs(),
    },
  };
  const table = { ...defaults, ...overrides };
  return async (reqPath: string) => {
    if (!(reqPath in table)) throw new Error(`unexpected API call: ${reqPath}`);
    return table[reqPath];
  };
}

function evalBoolExpr(source: string): boolean {
  const tokens =
    source.match(/[=]==|!==|&&|\|\||[()!]|true|false|"(?:[^"\\]|\\.)*"/g) ?? [];
  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const parseAtom = (): string | boolean => {
    const tok = consume();
    if (tok === "true") return true;
    if (tok === "false") return false;
    if (tok?.startsWith('"')) return JSON.parse(tok) as string;
    throw new Error(`unexpected token: ${tok}`);
  };
  const parsePrimary = (): boolean => {
    if (peek() === "!") {
      consume();
      return !parsePrimary();
    }
    if (peek() === "(") {
      consume();
      const val = parseOr();
      if (consume() !== ")") throw new Error("expected closing paren");
      return val;
    }
    const left = parseAtom();
    const op = peek();
    if (op === "===" || op === "!==") {
      consume();
      const right = parseAtom();
      return op === "===" ? left === right : left !== right;
    }
    return Boolean(left);
  };
  const parseAnd = (): boolean => {
    let val = parsePrimary();
    while (peek() === "&&") {
      consume();
      const rhs = parsePrimary();
      val &&= rhs;
    }
    return val;
  };
  const parseOr = (): boolean => {
    let val = parseAnd();
    while (peek() === "||") {
      consume();
      const rhs = parseAnd();
      val ||= rhs;
    }
    return val;
  };
  const result = parseOr();
  if (pos !== tokens.length) {
    throw new Error(`unexpected trailing token: ${tokens[pos]}`);
  }
  return result;
}

function evalDeployIf(
  rawExpr: string,
  env: {
    cancelled: boolean;
    event_name: string;
    ref: string;
    testedPrResult: string;
    reuse: string;
    secretsResult: string;
    staticResult: string;
    testsResult: string;
    tearResult: string;
    buildResult: string;
  }
): boolean {
  const expr = rawExpr
    .replace(/^\$\{\{\s*/, "")
    .replace(/\s*\}\}$/, "")
    .replaceAll("!cancelled()", String(!env.cancelled))
    .replaceAll("github.event_name", JSON.stringify(env.event_name))
    .replaceAll("github.ref", JSON.stringify(env.ref))
    .replaceAll("needs.tested-pr.result", JSON.stringify(env.testedPrResult))
    .replaceAll("needs.tested-pr.outputs.reuse", JSON.stringify(env.reuse))
    .replaceAll("needs.secrets.result", JSON.stringify(env.secretsResult))
    .replaceAll("needs.static.result", JSON.stringify(env.staticResult))
    .replaceAll("needs.tests.result", JSON.stringify(env.testsResult))
    .replaceAll("needs.tear.result", JSON.stringify(env.tearResult))
    .replaceAll("needs.build-and-smoke.result", JSON.stringify(env.buildResult))
    .replaceAll("==", "===")
    .replaceAll("!=", "!==")
    .replaceAll("'", '"');
  return evalBoolExpr(expr);
}

describe("tested-pr reuse decision", () => {
  it("reuses checks when pull_requests is empty post-merge and display_title matches PR #300 targeting main", async () => {
    const result = await decide({
      api: makeApi(),
      repo: REPO,
      sha: MERGE_SHA,
    });
    expect(result.reuse).toBe(true);
    expect(result.reason).toContain("#300");
  });

  it("refuses reuse for a direct push with no merged PR", async () => {
    const result = await decide({
      api: makeApi({
        [`/repos/${REPO}/commits/${MERGE_SHA}/pulls`]: [],
      }),
      repo: REPO,
      sha: MERGE_SHA,
    });
    expect(result.reuse).toBe(false);
    expect(result.reason).toContain("no merged pull request");
  });

  it("refuses reuse when the merged commit tree differs from the tested PR head", async () => {
    const result = await decide({
      api: makeApi({
        [`/repos/${REPO}/commits/${HEAD_SHA}`]: {
          commit: { tree: { sha: "5555555555555555555555555555555555555555" } },
        },
      }),
      repo: REPO,
      sha: MERGE_SHA,
    });
    expect(result.reuse).toBe(false);
    expect(result.reason).toContain("different tree");
  });

  it("refuses reuse when the PR head did not contain previous main", async () => {
    const result = await decide({
      api: makeApi({
        [`/repos/${REPO}/compare/${PREV_MAIN}...${HEAD_SHA}`]: {
          status: "diverged",
        },
      }),
      repo: REPO,
      sha: MERGE_SHA,
    });
    expect(result.reuse).toBe(false);
    expect(result.reason).toContain("did not contain previous main");
  });

  it("refuses reuse when display_title belongs to another PR, another base branch, or is missing", async () => {
    for (const title of [
      expectedPrRunTitle(301, "main"),
      expectedPrRunTitle(300, "feature"),
      "Some commit title",
      "",
      undefined,
    ]) {
      const result = await decide({
        api: makeApi({
          [RUNS_URL]: {
            workflow_runs: [matchingRun({ display_title: title })],
          },
        }),
        repo: REPO,
        sha: MERGE_SHA,
      });
      expect(result.reuse).toBe(false);
      expect(result.reason).toContain("no PR #300 run");
    }
  });

  it("refuses reuse when a newer queued or in-progress matching run supersedes an older pass", async () => {
    for (const status of ["queued", "in_progress"]) {
      const result = await decide({
        api: makeApi({
          [RUNS_URL]: {
            workflow_runs: [
              matchingRun({
                id: 999,
                created_at: "2026-12-30T11:50:00Z",
              }),
              matchingRun({
                id: 1000,
                status,
                conclusion: null,
                created_at: "2026-12-30T11:55:00Z",
              }),
            ],
          },
        }),
        repo: REPO,
        sha: MERGE_SHA,
      });
      expect(result.reuse).toBe(false);
      expect(result.reason).toContain(`status ${status}`);
    }
  });

  it("refuses reuse when the latest matching run was cancelled even if all jobs succeeded", async () => {
    const result = await decide({
      api: makeApi({
        [RUNS_URL]: {
          workflow_runs: [matchingRun({ conclusion: "cancelled" })],
        },
      }),
      repo: REPO,
      sha: MERGE_SHA,
    });
    expect(result.reuse).toBe(false);
    expect(result.reason).toContain("conclusion cancelled");
  });

  it("refuses reuse when a newer failed run supersedes an older passing run", async () => {
    const result = await decide({
      api: makeApi({
        [RUNS_URL]: {
          workflow_runs: [
            matchingRun({
              id: 999,
              conclusion: "success",
              created_at: "2026-12-30T11:50:00Z",
            }),
            matchingRun({
              id: 1000,
              conclusion: "failure",
              created_at: "2026-12-30T11:55:00Z",
            }),
          ],
        },
      }),
      repo: REPO,
      sha: MERGE_SHA,
    });
    expect(result.reuse).toBe(false);
    expect(result.reason).toContain("run 1000");
    expect(result.reason).toContain("conclusion failure");
  });

  it("refuses reuse when any required job failed or is omitted", async () => {
    const failed = allPassingJobs().map((job, idx) =>
      idx === 0 ? { ...job, conclusion: "failure" } : job
    );
    const omitted = allPassingJobs().slice(1);
    for (const jobs of [failed, omitted]) {
      const result = await decide({
        api: makeApi({
          [`/repos/${REPO}/actions/runs/999/jobs?filter=latest&per_page=100`]: {
            jobs,
          },
        }),
        repo: REPO,
        sha: MERGE_SHA,
      });
      expect(result.reuse).toBe(false);
      expect(result.reason).toContain("missing passing jobs");
    }
  });

  it("refuses reuse when the PR base branch changed after the completed CI run", async () => {
    const result = await decide({
      api: makeApi({
        [`/repos/${REPO}/issues/300/timeline?per_page=100&page=1`]: [
          { event: "base_ref_changed", created_at: "2026-12-30T11:55:00Z" },
        ],
      }),
      repo: REPO,
      sha: MERGE_SHA,
    });
    expect(result.reuse).toBe(false);
    expect(result.reason).toContain("no PR #300 run");
  });

  it("evaluates the exact ci.yml deploy if predicate across reuse, fresh, skipped, failed, and cancelled states", () => {
    const workflowPath = path.resolve(
      import.meta.dirname,
      "../.github/workflows/ci.yml"
    );
    const yml = readFileSync(workflowPath, "utf8");
    expect(yml).not.toContain("paths-ignore:");
    expect(yml).not.toContain("always()");
    expect(yml).toContain("run-name:");
    expect(yml).toContain("CI PR #{0} -> {1}");

    const deploySection = yml.slice(yml.indexOf("\n  deploy:\n"));
    const ifMatch = deploySection.match(/if:\s*>-\n([\s\S]*?)\n\s{4}runs-on:/);
    expect(ifMatch?.[1]).toBeTruthy();
    const rawExpr = ifMatch![1]!.trim();

    const base = {
      cancelled: false,
      event_name: "push",
      ref: "refs/heads/main",
      testedPrResult: "success",
      reuse: "true",
      secretsResult: "success",
      staticResult: "skipped",
      testsResult: "skipped",
      tearResult: "skipped",
      buildResult: "skipped",
    };

    // Valid reuse path.
    expect(evalDeployIf(rawExpr, base)).toBe(true);
    // Valid fresh-check path.
    expect(
      evalDeployIf(rawExpr, {
        ...base,
        reuse: "false",
        staticResult: "success",
        testsResult: "success",
        tearResult: "success",
        buildResult: "success",
      })
    ).toBe(true);
    // Workflow cancelled, wrong event, wrong ref, failed tested-pr, failed secrets.
    expect(evalDeployIf(rawExpr, { ...base, cancelled: true })).toBe(false);
    expect(evalDeployIf(rawExpr, { ...base, event_name: "pull_request" })).toBe(
      false
    );
    expect(evalDeployIf(rawExpr, { ...base, ref: "refs/heads/other" })).toBe(
      false
    );
    expect(evalDeployIf(rawExpr, { ...base, testedPrResult: "failure" })).toBe(
      false
    );
    expect(evalDeployIf(rawExpr, { ...base, secretsResult: "failure" })).toBe(
      false
    );
    // Skipped checks must NEVER deploy unless reuse == 'true' and ALL 4 skipped.
    for (const key of [
      "staticResult",
      "testsResult",
      "tearResult",
      "buildResult",
    ] as const) {
      expect(
        evalDeployIf(rawExpr, {
          ...base,
          reuse: "false",
          staticResult: "success",
          testsResult: "success",
          tearResult: "success",
          buildResult: "success",
          [key]: "skipped",
        })
      ).toBe(false);
      expect(
        evalDeployIf(rawExpr, {
          ...base,
          reuse: "true",
          [key]: "failure",
        })
      ).toBe(false);
      expect(
        evalDeployIf(rawExpr, {
          ...base,
          reuse: "true",
          [key]: "success",
        })
      ).toBe(false);
    }
  });
});
