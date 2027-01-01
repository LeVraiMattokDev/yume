/**
 * A thread some way into its work, in the demo that `with-demo.mjs` runs: a branch with commits, one of them not
 * pushed, edits since, a base that moved on, and a pull request whose checks are running. The commits are real. The
 * remote is an address nobody answers at, and the pull request is what `demo-gh.mjs` says of it.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const BRANCH_THREAD = "Readable durations in replies";
const MINUTE = 60_000;

const FORMAT = `import { formatDuration } from "../../../../src/duration.ts";

/** Time a reply took, or is taking so far. */
export function replyTime(startedAt: number, endedAt: number | null, now = Date.now()): string {
  return formatDuration((endedAt ?? now) - startedAt);
}
`;
const FORMAT_LATER = `import { formatDuration } from "../../../../src/duration.ts";

/** Time a reply took, or is taking so far. A clock set back never shows less than a second. */
export function replyTime(startedAt: number, endedAt: number | null, now = Date.now()): string {
  const elapsed = Math.max(1000, (endedAt ?? now) - startedAt);
  return formatDuration(elapsed);
}
`;
const TEST = `import { expect, it } from "vitest";
import { replyTime } from "./reply-duration.ts";

it("counts up while the agent replies", () => {
  expect(replyTime(0, null, 200_000)).toBe("3 min 20 s");
});

it("stays put once it is over", () => {
  expect(replyTime(0, 60_000, 900_000)).toBe("1 min");
});
`;

/** Opens the thread in `page`, an app connected to the demo. */
export async function openBranchThread(page) {
  const { id, cwd, branch } = await page.evaluate(async (title) => {
    const { call, getState, selectThread } = await import("/src/state/store.ts");
    const { id: projectId } = getState().projects.find((p) => p.name === "yume");
    const made = await call("threads.create", { projectId, providerId: "mock", model: "moon", mode: "auto-accept-edits", title, worktreeTitle: title, workspace: "worktree" });
    await selectThread(made.id);
    await call("threads.send", { threadId: made.id, text: "Show how long a reply took the way people say durations: 3 min 20 s" });
    for (const status of ["running", "idle"]) {
      while (getState().threads.find((x) => x.id === made.id)?.status !== status) await new Promise((r) => setTimeout(r, 50));
    }
    return { id: made.id, cwd: made.cwd, branch: made.worktree.branch };
  }, BRANCH_THREAD);

  const now = Date.now();
  const project = process.env.YUME_DEMO_PROJECT;
  const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
  const commit = (dir, minutesAgo, subject) => {
    git(dir, "add", "--all");
    const date = new Date(now - minutesAgo * MINUTE).toISOString();
    execFileSync("git", ["commit", "--quiet", "--allow-empty", "-m", subject], { cwd: dir, env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
  };
  const write = (path, text) => {
    const file = join(cwd, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  };

  commit(cwd, 52, "feat(duration): write durations the way people say them");
  write("apps/desktop/src/lib/reply-duration.ts", FORMAT);
  commit(cwd, 38, "feat(message): show how long a reply took");
  write("apps/desktop/src/lib/reply-duration.test.ts", TEST);
  commit(cwd, 21, "test(message): cover a reply still in progress");
  const features = join(cwd, "docs/FEATURES.md");
  writeFileSync(features, `${readFileSync(features, "utf8").trimEnd()}\n\nReplies say how long they took in words, such as "3 min 20 s".\n`);
  commit(cwd, 6, "docs(features): mention reply durations");
  write("apps/desktop/src/lib/reply-duration.ts", FORMAT_LATER);
  write("docs/durations.md", "# Durations\n\nThe two largest units, zeros left out.\n");
  commit(project, 15, "fix(sidebar): keep the selected thread in view");

  const run = (workflowName, name, minutes, conclusion = "SUCCESS") => ({
    workflowName, name, conclusion, status: conclusion ? "COMPLETED" : "IN_PROGRESS",
    detailsUrl: `https://github.com/example/yume/actions/runs/${encodeURIComponent(`${workflowName}-${name}`)}`,
    startedAt: new Date(now - 12 * MINUTE).toISOString(),
    completedAt: conclusion ? new Date(now - (12 - minutes) * MINUTE).toISOString() : undefined,
  });
  const pull = {
    number: 128, title: "feat(message): show how long a reply took, the way people say it", url: "https://github.com/example/yume/pull/128",
    state: "OPEN", isDraft: false, reviewDecision: "APPROVED", latestReviews: [{ state: "APPROVED" }], mergeable: "MERGEABLE",
    baseRefName: "main", headRefOid: git(cwd, "rev-parse", "HEAD~1"), additions: 54, deletions: 0, changedFiles: 4,
    statusCheckRollup: [
      run("CI", "Windows", 6.4, "FAILURE"), run("CI", "macOS", 0, ""), run("CI", "Linux", 4.2), run("CI", "Typecheck", 1.1),
      run("CI", "Commit subjects", 0.2), run("Mobile", "Android", 7.5), run("Nightly", "Publish", 0, "SKIPPED"),
    ],
  };
  writeFileSync(process.env.YUME_DEMO_PULLS, JSON.stringify({ [branch]: pull }));
  // Last: the app asks for the pull request as soon as it sees the remote.
  git(project, "remote", "add", "origin", "https://github.com/example/yume.git");
  git(project, "update-ref", `refs/remotes/origin/${branch}`, `${branch}~1`);
  git(project, "config", `branch.${branch}.remote`, "origin");
  git(project, "config", `branch.${branch}.merge`, `refs/heads/${branch}`);
  return { id, cwd, branch };
}
