// Decide whether a push to main can reuse the checks its pull request already passed.
import { appendFileSync } from "node:fs";

export const REQUIRED_JOBS = [
  "Static checks",
  "Unit and D1 tests (1/3)",
  "Unit and D1 tests (2/3)",
  "Unit and D1 tests (3/3)",
  "Tear DO concurrency (chat-delivery)",
  "Tear DO concurrency (telegram-inbox)",
  "Tear DO concurrency (chat-delivery-client-system)",
  "Build and browser smoke",
  "Secret scan",
];
const WORKFLOW_PATH = ".github/workflows/ci.yml";
const BASE_CHANGES = new Set([
  "base_ref_changed",
  "automatic_base_change_succeeded",
]);

export function expectedPrRunTitle(prNumber, baseRef = "main") {
  return `CI PR #${prNumber} -> ${baseRef}`;
}

async function lastBaseChange(api, repo, number) {
  let last = "";
  for (let page = 1; ; page += 1) {
    const events = await api(
      `/repos/${repo}/issues/${number}/timeline?per_page=100&page=${page}`
    );
    for (const event of events) {
      if (BASE_CHANGES.has(event.event) && event.created_at > last) {
        last = event.created_at;
      }
    }
    if (events.length < 100) return last;
  }
}

function runBelongsToPr(run, prNumber) {
  // GitHub clears workflow_run.pull_requests once a PR closes/merges, so bind
  // ownership using the immutable trigger-time run-name (display_title).
  return run.display_title === expectedPrRunTitle(prNumber, "main");
}

function runActivityAt(run) {
  return run.run_started_at && run.run_started_at > run.created_at
    ? run.run_started_at
    : run.created_at;
}

export async function decide({ api, repo, sha }) {
  const pulls = await api(`/repos/${repo}/commits/${sha}/pulls`);
  const pr = pulls.find(
    (pull) =>
      pull.merged_at &&
      pull.merge_commit_sha === sha &&
      pull.base?.ref === "main"
  );
  if (!pr) {
    return {
      reuse: false,
      reason: `no merged pull request has ${sha} as its merge commit`,
    };
  }
  const head = pr.head.sha;
  const [merged, tested] = await Promise.all([
    api(`/repos/${repo}/commits/${sha}`),
    api(`/repos/${repo}/commits/${head}`),
  ]);
  if (merged.commit.tree.sha !== tested.commit.tree.sha) {
    return {
      reuse: false,
      reason: `#${pr.number} head ${head} has a different tree from ${sha}`,
    };
  }
  const previousMain = merged.parents[0]?.sha;
  const compare =
    previousMain &&
    (await api(`/repos/${repo}/compare/${previousMain}...${head}`));
  if (!compare || !["ahead", "identical"].includes(compare.status)) {
    return {
      reuse: false,
      reason: `#${pr.number} head ${head} did not contain previous main ${previousMain}`,
    };
  }
  const baseChangedAt = await lastBaseChange(api, repo, pr.number);
  // Omit status=completed so newer queued or in-progress runs (including retries
  // of older runs) are not hidden behind an older passing run on the same head SHA.
  const { workflow_runs: runs } = await api(
    `/repos/${repo}/actions/runs?head_sha=${head}&event=pull_request&per_page=100`
  );
  const matching = runs
    .filter(
      (r) =>
        r.path === WORKFLOW_PATH &&
        r.created_at > baseChangedAt &&
        runBelongsToPr(r, pr.number)
    )
    .sort((a, b) => {
      const aActivity = runActivityAt(a);
      const bActivity = runActivityAt(b);
      if (aActivity !== bActivity) {
        return aActivity < bActivity ? 1 : -1;
      }
      const aUpdated = a.updated_at ?? "";
      const bUpdated = b.updated_at ?? "";
      if (aUpdated !== bUpdated) {
        return aUpdated < bUpdated ? 1 : -1;
      }
      return (b.id ?? 0) - (a.id ?? 0);
    });

  const pending = matching.find((r) => r.status !== "completed");
  if (pending) {
    return {
      reuse: false,
      reason: `matching PR #${pr.number} run ${pending.id} has status ${pending.status ?? "unknown"}`,
    };
  }

  const latest = matching[0];
  if (!latest) {
    return {
      reuse: false,
      reason: `no PR #${pr.number} run on head ${head} targeting main`,
    };
  }
  if (latest.conclusion !== "success") {
    return {
      reuse: false,
      reason: `latest PR #${pr.number} run ${latest.id} has status ${latest.status ?? "unknown"} and conclusion ${latest.conclusion ?? "unknown"}`,
    };
  }

  const latestActivity = runActivityAt(latest);
  const competingFailure = matching.find(
    (r) =>
      r.id !== latest.id &&
      r.conclusion !== "success" &&
      (!r.run_started_at ||
        !latest.run_started_at ||
        (r.updated_at && r.updated_at >= latestActivity))
  );
  if (competingFailure) {
    return {
      reuse: false,
      reason: `competing PR #${pr.number} run ${competingFailure.id} concluded with ${competingFailure.conclusion ?? "unknown"} and ordering relative to run ${latest.id} is ambiguous`,
    };
  }

  const { jobs } = await api(
    `/repos/${repo}/actions/runs/${latest.id}/jobs?filter=latest&per_page=100`
  );
  const missing = REQUIRED_JOBS.filter(
    (name) =>
      !jobs.some((job) => job.name === name && job.conclusion === "success")
  );
  if (missing.length > 0) {
    return {
      reuse: false,
      reason: `latest PR #${pr.number} run ${latest.id} is missing passing jobs: ${missing.join(", ")}`,
    };
  }

  return {
    reuse: true,
    reason: `#${pr.number} run ${latest.id} passed all ${REQUIRED_JOBS.length} required jobs on ${head}`,
  };
}

function githubApi(env) {
  const token = env.GH_TOKEN || env.GITHUB_TOKEN;
  return async (path) => {
    const response = await fetch(`${env.GITHUB_API_URL}${path}`, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
      },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      throw new Error(`GitHub API ${path} returned ${response.status}`);
    }
    return response.json();
  };
}

if (import.meta.main) {
  const { GITHUB_REPOSITORY, GITHUB_SHA, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } =
    process.env;
  let result;
  try {
    result = await decide({
      api: githubApi(process.env),
      repo: GITHUB_REPOSITORY,
      sha: GITHUB_SHA,
    });
  } catch (error) {
    result = {
      reuse: false,
      reason: `could not check the pull request: ${error.message}`,
    };
  }
  const line = result.reuse
    ? `Reusing pull request checks: ${result.reason}.`
    : `Running every check: ${result.reason}.`;
  console.log(line);
  if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `reuse=${result.reuse}\n`);
  if (GITHUB_STEP_SUMMARY) {
    appendFileSync(GITHUB_STEP_SUMMARY, `## Pull request checks\n\n${line}\n`);
  }
}
