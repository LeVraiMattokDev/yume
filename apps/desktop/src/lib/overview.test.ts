import { describe, expect, it } from "vitest";
import type { CheckState, GitLogEntry, PullRequest, PullRequestCheck, PullRequestReport } from "@yume/protocol";
import { countChecks, ownFolder, pullRequestDelay, pushState, readFolded, splitChecks, toggleFolded, unpushed } from "./overview.ts";

const check = (name: string, state: CheckState): PullRequestCheck => ({ name, state });
const storage = (saved: Record<string, string> = {}) => ({
  saved,
  getItem: (key: string) => saved[key] ?? null,
  setItem: (key: string, value: string) => void (saved[key] = value),
});

describe("sections", () => {
  it("are all open at first, then stay as they were left", () => {
    const disk = storage();
    expect(readFolded(disk).size).toBe(0);
    const folded = toggleFolded(toggleFolded(readFolded(disk), "commits", disk), "session", disk);
    expect([...readFolded(disk)]).toEqual(["commits", "session"]);
    toggleFolded(folded, "commits", disk);
    expect([...readFolded(disk)]).toEqual(["session"]);
  });

  it("ignore what cannot be read, and names that no longer exist", () => {
    for (const bad of ["{", "3", "null", '{"commits":true}']) expect(readFolded(storage({ "yume.overviewFolded": bad })).size).toBe(0);
    expect([...readFolded(storage({ "yume.overviewFolded": '["gone","changes"]' }))]).toEqual(["changes"]);
  });
});

describe("git", () => {
  const git = { branch: "feature", upstream: "origin/feature", ahead: 0, behind: 0 };

  it("says where the branch stands with its remote", () => {
    expect(pushState(git)).toEqual({ kind: "pushed" });
    expect(pushState({ ...git, ahead: 2, behind: 1 })).toEqual({ kind: "apart", ahead: 2, behind: 1 });
    expect(pushState({ ...git, upstream: null })).toEqual({ kind: "local" });
    expect(pushState({ ...git, branch: null, upstream: null })).toBeNull();
  });

  it("marks the commits that only exist here", () => {
    const commits = Array.from({ length: 3 }, (_, i): GitLogEntry => ({ hash: String(i), author: "a", subject: "s", timestamp: 0 }));
    const base = { ref: "main", head: "x", ahead: 3, behind: 0 };
    expect(unpushed({ kind: "pushed" }, { base, commits })).toBe(0);
    expect(unpushed({ kind: "apart", ahead: 1, behind: 0 }, { base, commits })).toBe(1);
    expect(unpushed({ kind: "apart", ahead: 40, behind: 0 }, { base, commits })).toBe(3);
    expect(unpushed({ kind: "local" }, { base, commits })).toBe(3);
    // No base to compare with: nothing tells which ones are its own.
    expect(unpushed({ kind: "local" }, { base: null, commits })).toBe(0);
    expect(unpushed(null, { base, commits })).toBe(0);
  });

  it("does not take the project folder for a removed worktree", () => {
    const worktree = { path: "/w", branch: "b", baseRef: "main" };
    expect(ownFolder({ worktree: null, cwd: "/p" })).toBe(true);
    expect(ownFolder({ worktree, cwd: "/w" })).toBe(true);
    expect(ownFolder({ worktree, cwd: "/p" })).toBe(false);
  });
});

describe("checks", () => {
  const checks = [check("a", "failed"), check("b", "passed"), check("c", "running"), check("d", "skipped"), check("e", "passed")];

  it("are counted by state", () => {
    expect(countChecks(checks)).toEqual({ failed: 1, running: 1, passed: 2, skipped: 1 });
    expect(countChecks([])).toEqual({ failed: 0, running: 0, passed: 0, skipped: 0 });
  });

  it("show first what needs attention", () => {
    const { shown, rest } = splitChecks(checks);
    expect(shown.map((c) => c.name)).toEqual(["a", "c"]);
    expect(rest.map((c) => c.name)).toEqual(["b", "d", "e"]);
    expect(splitChecks([check("b", "passed")])).toEqual({ shown: [], rest: [check("b", "passed")] });
  });
});

describe("pullRequestDelay", () => {
  const found = (patch: Partial<PullRequest>): PullRequestReport => ({
    state: "found",
    pullRequest: {
      number: 1, title: "t", url: "https://github.com/a/b/pull/1", state: "open", review: null, conflicts: false, base: "main",
      head: "h", additions: 0, deletions: 0, files: 0, checks: [], ...patch,
    },
  });
  const local = { head: "h", pushed: true };

  it("asks again soon only while something is about to change", () => {
    const calm = pullRequestDelay(found({ checks: [check("a", "passed")] }), local);
    expect(pullRequestDelay(found({ checks: [check("a", "running")] }), local)).toBeLessThan(calm);
    expect(pullRequestDelay(found({}), { head: "newer", pushed: true })).toBeLessThan(calm);
    // Not pushed: GitHub cannot know about it, however often it is asked.
    expect(pullRequestDelay(found({}), { head: "newer", pushed: false })).toBe(calm);
  });

  it("hardly asks once it is over, or when only the user can change it", () => {
    const calm = pullRequestDelay(found({}), local);
    expect(pullRequestDelay(found({ state: "merged", checks: [check("a", "running")] }), local)).toBeGreaterThan(calm);
    for (const state of ["no-cli", "signed-out", "no-remote", "unsupported"] as const) expect(pullRequestDelay({ state }, local)).toBeGreaterThan(calm);
    for (const state of ["none", "offline"] as const) expect(pullRequestDelay({ state }, local)).toBe(calm);
  });
});
