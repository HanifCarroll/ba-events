import { describe, expect, it } from "vitest";

import { decide, REQUIRED_JOBS } from "../.github/scripts/tested-pr.mjs";

const REPO = "HanifCarroll/ba-events";
const MERGE_SHA = "1111111111111111111111111111111111111111";
const HEAD_SHA = "2222222222222222222222222222222222222222";
const PREV_MAIN = "3333333333333333333333333333333333333333";
const TREE_SHA = "4444444444444444444444444444444444444444";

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
    [`/repos/${REPO}/actions/runs?head_sha=${HEAD_SHA}&event=pull_request&status=completed&per_page=100`]:
      {
        workflow_runs: [
          {
            id: 999,
            path: ".github/workflows/ci.yml",
            created_at: "2026-12-30T11:50:00Z",
          },
        ],
      },
    [`/repos/${REPO}/actions/runs/999/jobs?filter=latest&per_page=100`]: {
      jobs: REQUIRED_JOBS.map((name) => ({ name, conclusion: "success" })),
    },
  };
  const table = { ...defaults, ...overrides };
  return async (path: string) => {
    if (!(path in table)) throw new Error(`unexpected API call: ${path}`);
    return table[path];
  };
}

describe("tested-pr reuse decision", () => {
  it("reuses checks when the merged tree matches a PR run whose required jobs all succeeded", async () => {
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

  it("refuses reuse when any required job is missing or failed", async () => {
    const jobs = REQUIRED_JOBS.map((name, idx) => ({
      name,
      conclusion: idx === 0 ? "failure" : "success",
    }));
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
    expect(result.reason).toContain("no completed PR run");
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
    expect(result.reason).toContain("no completed PR run");
  });
});
