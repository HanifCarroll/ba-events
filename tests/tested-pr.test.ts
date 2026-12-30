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
  run_started_at: "2026-12-30T11:50:05Z",
  updated_at: "2026-12-30T11:52:00Z",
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

type DeployEnv = {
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
};

type ExprNode = (env: DeployEnv) => string | boolean;

function compileDeployIf(rawExpr: string): (env: DeployEnv) => boolean {
  const source = rawExpr.replace(/^\$\{\{\s*/, "").replace(/\s*\}\}$/, "");
  const tokens =
    source.match(
      /[=]=|!=|&&|\|\||[()!]|true|false|'[^']*'|needs\.[a-z-]+\.(?:outputs\.)?[a-z]+|github\.[a-z_]+|cancelled\(\)/g
    ) ?? [];
  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const lookupVar = (name: string): ExprNode => {
    switch (name) {
      case "cancelled()":
        return (env) => env.cancelled;
      case "github.event_name":
        return (env) => env.event_name;
      case "github.ref":
        return (env) => env.ref;
      case "needs.tested-pr.result":
        return (env) => env.testedPrResult;
      case "needs.tested-pr.outputs.reuse":
        return (env) => env.reuse;
      case "needs.secrets.result":
        return (env) => env.secretsResult;
      case "needs.static.result":
        return (env) => env.staticResult;
      case "needs.tests.result":
        return (env) => env.testsResult;
      case "needs.tear.result":
        return (env) => env.tearResult;
      case "needs.build-and-smoke.result":
        return (env) => env.buildResult;
      default:
        throw new Error(`unexpected expression identifier: ${name}`);
    }
  };

  const parseAtom = (): ExprNode => {
    const tok = consume();
    if (tok === undefined) throw new Error("unexpected end of expression");
    if (tok === "true") return () => true;
    if (tok === "false") return () => false;
    if (tok.startsWith("'") && tok.endsWith("'")) {
      const literal = tok.slice(1, -1);
      return () => literal;
    }
    return lookupVar(tok);
  };

  const parsePrimary = (): ExprNode => {
    if (peek() === "!") {
      consume();
      const inner = parsePrimary();
      return (env) => !inner(env);
    }
    if (peek() === "(") {
      consume();
      const inner = parseOr();
      if (consume() !== ")") throw new Error("expected closing paren");
      return inner;
    }
    const left = parseAtom();
    const op = peek();
    if (op === "==" || op === "!=") {
      consume();
      const right = parseAtom();
      return op === "=="
        ? (env) => left(env) === right(env)
        : (env) => left(env) !== right(env);
    }
    return (env) => Boolean(left(env));
  };

  const parseAnd = (): ExprNode => {
    const parts: ExprNode[] = [parsePrimary()];
    while (peek() === "&&") {
      consume();
      parts.push(parsePrimary());
    }
    if (parts.length === 1) return parts[0]!;
    return (env) => parts.every((part) => Boolean(part(env)));
  };

  const parseOr = (): ExprNode => {
    const parts: ExprNode[] = [parseAnd()];
    while (peek() === "||") {
      consume();
      parts.push(parseAnd());
    }
    if (parts.length === 1) return parts[0]!;
    return (env) => parts.some((part) => Boolean(part(env)));
  };

  const root = parseOr();
  if (pos !== tokens.length) {
    throw new Error(`unexpected trailing token: ${tokens[pos]}`);
  }
  return (env) => Boolean(root(env));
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

  it("refuses reuse when an older matching run is retried after a newer pass and is pending, failed, or cancelled", async () => {
    for (const retry of [
      {
        status: "queued",
        conclusion: null,
        run_started_at: "2026-12-30T11:58:00Z",
        updated_at: "2026-12-30T11:58:00Z",
        expected: "status queued",
      },
      {
        status: "in_progress",
        conclusion: null,
        run_started_at: "2026-12-30T11:58:00Z",
        updated_at: "2026-12-30T11:58:05Z",
        expected: "status in_progress",
      },
      {
        status: "completed",
        conclusion: "failure",
        run_started_at: "2026-12-30T11:58:00Z",
        updated_at: "2026-12-30T11:59:00Z",
        expected: "conclusion failure",
      },
      {
        status: "completed",
        conclusion: "cancelled",
        run_started_at: "2026-12-30T11:58:00Z",
        updated_at: "2026-12-30T11:59:00Z",
        expected: "conclusion cancelled",
      },
    ]) {
      const result = await decide({
        api: makeApi({
          [RUNS_URL]: {
            workflow_runs: [
              matchingRun({
                id: 1000,
                created_at: "2026-12-30T11:50:00Z",
                run_started_at: "2026-12-30T11:50:05Z",
                updated_at: "2026-12-30T11:52:00Z",
              }),
              matchingRun({
                id: 900,
                created_at: "2026-12-30T11:40:00Z",
                status: retry.status,
                conclusion: retry.conclusion,
                run_started_at: retry.run_started_at,
                updated_at: retry.updated_at,
              }),
            ],
          },
          [`/repos/${REPO}/actions/runs/1000/jobs?filter=latest&per_page=100`]:
            {
              jobs: allPassingJobs(),
            },
        }),
        repo: REPO,
        sha: MERGE_SHA,
      });
      expect(result.reuse).toBe(false);
      expect(result.reason).toContain("run 900");
      expect(result.reason).toContain(retry.expected);
    }
  });

  it("refuses reuse when a competing failed or cancelled run has ambiguous ordering", async () => {
    const cases: Array<{
      name: string;
      competitor: Record<string, unknown>;
      expectedConclusion: string;
    }> = [
      {
        name: "failed with run_started_at omitted",
        competitor: {
          id: 900,
          created_at: "2026-12-30T11:40:00Z",
          run_started_at: undefined,
          updated_at: "2026-12-30T11:59:00Z",
          conclusion: "failure",
        },
        expectedConclusion: "failure",
      },
      {
        name: "cancelled with run_started_at null",
        competitor: {
          id: 900,
          created_at: "2026-12-30T11:40:00Z",
          run_started_at: null,
          updated_at: "2026-12-30T11:59:00Z",
          conclusion: "cancelled",
        },
        expectedConclusion: "cancelled",
      },
      {
        name: "earlier run_started_at but updated_at after latest started",
        competitor: {
          id: 900,
          created_at: "2026-12-30T11:40:00Z",
          run_started_at: "2026-12-30T11:40:05Z",
          updated_at: "2026-12-30T11:50:05Z",
          conclusion: "failure",
        },
        expectedConclusion: "failure",
      },
    ];

    for (const tc of cases) {
      const result = await decide({
        api: makeApi({
          [RUNS_URL]: {
            workflow_runs: [
              matchingRun({
                id: 1000,
                created_at: "2026-12-30T11:50:00Z",
                run_started_at: "2026-12-30T11:50:05Z",
                updated_at: "2026-12-30T11:52:00Z",
              }),
              matchingRun(tc.competitor),
            ],
          },
          [`/repos/${REPO}/actions/runs/1000/jobs?filter=latest&per_page=100`]:
            {
              jobs: allPassingJobs(),
            },
        }),
        repo: REPO,
        sha: MERGE_SHA,
      });
      expect(result.reuse, tc.name).toBe(false);
      expect(result.reason, tc.name).toContain("run 900");
      expect(result.reason, tc.name).toContain(tc.expectedConclusion);
    }
  });

  it("reuses the latest passing run when an earlier failed run finished before it started", async () => {
    const result = await decide({
      api: makeApi({
        [RUNS_URL]: {
          workflow_runs: [
            matchingRun({
              id: 900,
              created_at: "2026-12-30T11:40:00Z",
              run_started_at: "2026-12-30T11:40:05Z",
              updated_at: "2026-12-30T11:42:00Z",
              conclusion: "failure",
            }),
            matchingRun({
              id: 1000,
              created_at: "2026-12-30T11:50:00Z",
              run_started_at: "2026-12-30T11:50:05Z",
              updated_at: "2026-12-30T11:52:00Z",
              conclusion: "success",
            }),
          ],
        },
        [`/repos/${REPO}/actions/runs/1000/jobs?filter=latest&per_page=100`]: {
          jobs: allPassingJobs(),
        },
      }),
      repo: REPO,
      sha: MERGE_SHA,
    });
    expect(result.reuse).toBe(true);
    expect(result.reason).toContain("run 1000");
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

  it("evaluates the exact ci.yml deploy if predicate across all 12,288 job/reuse combinations plus cancellation, event, and ref", () => {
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
    const evalDeployIf = compileDeployIf(ifMatch![1]!.trim());

    const base: DeployEnv = {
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

    const jobStates = ["success", "skipped", "failure", "cancelled"];
    const reuseStates = ["true", "false", ""];
    let evaluated = 0;
    const mismatches: string[] = [];

    for (const testedPrResult of jobStates) {
      for (const secretsResult of jobStates) {
        for (const reuse of reuseStates) {
          for (const staticResult of jobStates) {
            for (const testsResult of jobStates) {
              for (const tearResult of jobStates) {
                for (const buildResult of jobStates) {
                  const env: DeployEnv = {
                    ...base,
                    testedPrResult,
                    secretsResult,
                    reuse,
                    staticResult,
                    testsResult,
                    tearResult,
                    buildResult,
                  };
                  const checks = [
                    staticResult,
                    testsResult,
                    tearResult,
                    buildResult,
                  ];
                  const expected =
                    testedPrResult === "success" &&
                    secretsResult === "success" &&
                    ((reuse === "true" &&
                      checks.every((state) => state === "skipped")) ||
                      (reuse !== "true" &&
                        checks.every((state) => state === "success")));
                  evaluated += 1;
                  if (evalDeployIf(env) !== expected) {
                    mismatches.push(JSON.stringify(env));
                  }
                }
              }
            }
          }
        }
      }
    }

    expect(evaluated).toBe(12_288);
    expect(mismatches).toEqual([]);

    // Explicit guards for cancellation, non-push event, and non-main ref.
    const freshSuccess: DeployEnv = {
      ...base,
      reuse: "false",
      staticResult: "success",
      testsResult: "success",
      tearResult: "success",
      buildResult: "success",
    };
    for (const valid of [base, freshSuccess]) {
      expect(evalDeployIf({ ...valid, cancelled: true })).toBe(false);
      expect(evalDeployIf({ ...valid, event_name: "pull_request" })).toBe(
        false
      );
      expect(evalDeployIf({ ...valid, ref: "refs/heads/other" })).toBe(false);
    }
  });
});
