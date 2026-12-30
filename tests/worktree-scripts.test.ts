import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

const repoRoot = resolve(import.meta.dirname, "..");
const pruneScript = join(repoRoot, "scripts/prune-worktrees.sh");
const newWorktreeScript = join(repoRoot, "scripts/new-worktree.sh");

function git(cwd: string, args: string[]) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function makeTempRepo() {
  const base = mkdtempSync(join(tmpdir(), "ba-wt-test-"));
  const remote = join(base, "origin.git");
  const repo = join(base, "repo");
  git(base, ["init", "--bare", remote]);
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-b", "main"]);
  git(repo, ["config", "user.email", "test@example.test"]);
  git(repo, ["config", "user.name", "Test User"]);
  writeFileSync(join(repo, "README.md"), "hello\n");
  writeFileSync(
    join(repo, ".gitignore"),
    ".worktrees/\n.env\n.env.*\n!.env.example\n.dev.vars\n.dev.vars.*\n"
  );
  git(repo, ["add", "README.md", ".gitignore"]);
  git(repo, ["commit", "-m", "initial"]);
  git(repo, ["remote", "add", "origin", remote]);
  git(repo, ["push", "-u", "origin", "main"]);
  return { base, repo, remote };
}

describe("worktree scripts", () => {
  it("keeps dirty/untracked (even with showUntrackedFiles=no), nested, env-bearing, locked, and unmerged worktrees while pruning clean merged ones", () => {
    const { base, repo } = makeTempRepo();
    try {
      const worktreesDir = join(repo, ".worktrees");
      mkdirSync(worktreesDir, { recursive: true });

      const cleanWt = join(worktreesDir, "clean-merged");
      git(repo, [
        "worktree",
        "add",
        "-b",
        "feat/clean",
        cleanWt,
        "origin/main",
      ]);

      const untrackedWt = join(worktreesDir, "untracked-merged");
      git(repo, [
        "worktree",
        "add",
        "-b",
        "feat/untracked",
        untrackedWt,
        "origin/main",
      ]);
      writeFileSync(join(untrackedWt, "unsaved.txt"), "keep me\n");
      git(repo, ["config", "status.showUntrackedFiles", "no"]);

      const parentWt = join(worktreesDir, "parent-merged");
      git(repo, [
        "worktree",
        "add",
        "-b",
        "feat/parent",
        parentWt,
        "origin/main",
      ]);
      const nestedWt = join(parentWt, ".worktrees", "nested-unmerged");
      mkdirSync(join(parentWt, ".worktrees"), { recursive: true });
      git(repo, [
        "worktree",
        "add",
        "-b",
        "feat/nested",
        nestedWt,
        "origin/main",
      ]);
      writeFileSync(join(nestedWt, "nested.txt"), "unmerged\n");
      git(nestedWt, ["add", "nested.txt"]);
      git(nestedWt, ["commit", "-m", "nested work"]);

      const envWt = join(worktreesDir, "env-merged");
      git(repo, ["worktree", "add", "-b", "feat/env", envWt, "origin/main"]);
      writeFileSync(join(envWt, ".env"), "LOCAL_SECRET=1\n");

      const upperEnvWt = join(worktreesDir, "upper-env-merged");
      git(repo, [
        "worktree",
        "add",
        "-b",
        "feat/upper-env",
        upperEnvWt,
        "origin/main",
      ]);
      writeFileSync(join(upperEnvWt, ".ENV"), "UPPER_SECRET=1\n");

      const configEnvWt = join(worktreesDir, "config-env-merged");
      git(repo, [
        "worktree",
        "add",
        "-b",
        "feat/config-env",
        configEnvWt,
        "origin/main",
      ]);
      mkdirSync(join(configEnvWt, "config"), { recursive: true });
      writeFileSync(join(configEnvWt, "config/.ENV"), "CONFIG_SECRET=1\n");

      const mixedDevVarsWt = join(worktreesDir, "mixed-dev-vars-merged");
      git(repo, [
        "worktree",
        "add",
        "-b",
        "feat/mixed-dev-vars",
        mixedDevVarsWt,
        "origin/main",
      ]);
      writeFileSync(join(mixedDevVarsWt, ".Dev.Vars"), "MIXED_SECRET=1\n");

      const devVarsWt = join(worktreesDir, "dev-vars-merged");
      git(repo, [
        "worktree",
        "add",
        "-b",
        "feat/dev-vars",
        devVarsWt,
        "origin/main",
      ]);
      mkdirSync(join(devVarsWt, "packages/local"), { recursive: true });
      writeFileSync(
        join(devVarsWt, "packages/local/.dev.vars"),
        "DEV_VARS_SECRET=1\n"
      );

      const cleanParentWt = join(worktreesDir, "parent-clean-child");
      git(repo, [
        "worktree",
        "add",
        "-b",
        "feat/parent-clean",
        cleanParentWt,
        "origin/main",
      ]);
      const cleanNestedWt = join(cleanParentWt, ".worktrees", "nested-clean");
      mkdirSync(join(cleanParentWt, ".worktrees"), { recursive: true });
      git(repo, [
        "worktree",
        "add",
        "-b",
        "feat/nested-clean",
        cleanNestedWt,
        "origin/main",
      ]);

      const lockedWt = join(worktreesDir, "locked-merged");
      git(repo, [
        "worktree",
        "add",
        "-b",
        "feat/locked",
        lockedWt,
        "origin/main",
      ]);
      git(repo, ["worktree", "lock", lockedWt]);

      const unmergedWt = join(worktreesDir, "unmerged");
      git(repo, [
        "worktree",
        "add",
        "-b",
        "feat/unmerged",
        unmergedWt,
        "origin/main",
      ]);
      writeFileSync(join(unmergedWt, "wip.txt"), "commit\n");
      git(unmergedWt, ["add", "wip.txt"]);
      git(unmergedWt, ["commit", "-m", "wip"]);

      const run = spawnSync("/bin/bash", [pruneScript], {
        cwd: repo,
        encoding: "utf8",
      });
      expect(run.status, run.stderr + run.stdout).toBe(0);
      expect(existsSync(repo)).toBe(true);
      expect(existsSync(cleanWt)).toBe(false);
      expect(existsSync(untrackedWt)).toBe(true);
      expect(existsSync(join(untrackedWt, "unsaved.txt"))).toBe(true);
      expect(existsSync(parentWt)).toBe(true);
      expect(existsSync(nestedWt)).toBe(true);
      expect(existsSync(join(nestedWt, "nested.txt"))).toBe(true);
      expect(existsSync(envWt)).toBe(true);
      expect(existsSync(join(envWt, ".env"))).toBe(true);
      expect(existsSync(upperEnvWt)).toBe(true);
      expect(existsSync(join(upperEnvWt, ".ENV"))).toBe(true);
      expect(existsSync(configEnvWt)).toBe(true);
      expect(existsSync(join(configEnvWt, "config/.ENV"))).toBe(true);
      expect(existsSync(mixedDevVarsWt)).toBe(true);
      expect(existsSync(join(mixedDevVarsWt, ".Dev.Vars"))).toBe(true);
      expect(existsSync(devVarsWt)).toBe(true);
      expect(existsSync(join(devVarsWt, "packages/local/.dev.vars"))).toBe(
        true
      );
      expect(run.stdout).toContain(
        "contains local env file packages/local/.dev.vars"
      );
      expect(existsSync(cleanParentWt)).toBe(true);
      expect(existsSync(cleanNestedWt)).toBe(true);
      expect(existsSync(lockedWt)).toBe(true);
      expect(existsSync(unmergedWt)).toBe(true);
      expect(run.stdout).toContain("Summary: 1 removed, 10 kept.");
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("fails closed and keeps worktrees when scanning for local env files fails", () => {
    const { base, repo } = makeTempRepo();
    try {
      const worktreesDir = join(repo, ".worktrees");
      mkdirSync(worktreesDir, { recursive: true });

      const cleanWt = join(worktreesDir, "clean-merged");
      git(repo, [
        "worktree",
        "add",
        "-b",
        "feat/clean",
        cleanWt,
        "origin/main",
      ]);

      const envWt = join(worktreesDir, "env-merged");
      git(repo, ["worktree", "add", "-b", "feat/env", envWt, "origin/main"]);
      writeFileSync(join(envWt, ".env"), "LOCAL_SECRET=1\n");

      const binDir = join(base, "bin");
      mkdirSync(binDir, { recursive: true });
      const stubFind = join(binDir, "find");
      writeFileSync(stubFind, "#!/bin/sh\nexit 1\n");
      chmodSync(stubFind, 0o755);

      const run = spawnSync("/bin/bash", [pruneScript], {
        cwd: repo,
        encoding: "utf8",
        env: { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ""}` },
      });
      expect(run.status, run.stderr + run.stdout).toBe(0);
      expect(existsSync(cleanWt)).toBe(true);
      expect(existsSync(envWt)).toBe(true);
      expect(existsSync(join(envWt, ".env"))).toBe(true);
      expect(run.stdout).toContain("could not scan for local env files");
      expect(run.stdout).toContain("Summary: 0 removed, 2 kept.");
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("rejects dot slugs and creates worktrees without tracking origin/main", () => {
    const { base, repo } = makeTempRepo();
    try {
      for (const badSlug of [".", "..", ".hidden", "-flag"]) {
        const res = spawnSync(
          "/bin/bash",
          [newWorktreeScript, badSlug, "feat/valid"],
          { cwd: repo, encoding: "utf8" }
        );
        expect(res.status, badSlug).not.toBe(0);
        expect(res.stderr).toContain("Invalid worktree slug");
      }

      const binDir = join(base, "bin");
      mkdirSync(binDir, { recursive: true });
      const stubBun = join(binDir, "bun");
      writeFileSync(stubBun, "#!/bin/sh\nexit 0\n");
      chmodSync(stubBun, 0o755);

      const ok = spawnSync(
        "/bin/bash",
        [newWorktreeScript, "feature-one", "feat/feature-one"],
        {
          cwd: repo,
          encoding: "utf8",
          env: { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ""}` },
        }
      );
      expect(ok.status, ok.stderr + ok.stdout).toBe(0);
      expect(existsSync(join(repo, ".worktrees/feature-one"))).toBe(true);
      const upstream = spawnSync(
        "git",
        ["-C", repo, "config", "--get", "branch.feat/feature-one.merge"],
        { encoding: "utf8" }
      );
      expect(upstream.status).not.toBe(0);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
