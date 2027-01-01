import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, join, win32 } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Thread } from "@yume/protocol";
import { parseLeftRight, remoteOf, repoAddress } from "../src/git.ts";
import { ghFailure, PARENT_KEPT_MS, pickPullRequest, toChecks, toPullRequest } from "../src/pull-request.ts";
import { startDaemon, type TestDaemon } from "./fixtures/daemon.ts";

const windows = process.platform === "win32";
const run = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const write = (cwd: string, name: string, text: string) => writeFileSync(join(cwd, name), text);
const commit = (cwd: string, subject: string) => {
  run(cwd, "add", "-A");
  run(cwd, "commit", "-qm", subject, "--allow-empty");
  return run(cwd, "rev-parse", "HEAD");
};

/** What `gh pr view --json` really answers, cut to the fields Yume asks for. */
const answer = {
  number: 42,
  title: "feat: remember the open tab",
  url: "https://github.com/acme/app/pull/42",
  state: "OPEN",
  isDraft: false,
  reviewDecision: "",
  latestReviews: [] as { state: string }[],
  mergeable: "MERGEABLE",
  baseRefName: "main",
  headRefOid: "c".repeat(40),
  additions: 12,
  deletions: 3,
  changedFiles: 2,
  statusCheckRollup: [] as object[],
};

describe("parsing", () => {
  it("reads which side of a branch is ahead", () => {
    expect(parseLeftRight("2\t5\n")).toEqual({ behind: 2, ahead: 5 });
    expect(parseLeftRight("0\t0\r\n")).toEqual({ behind: 0, ahead: 0 });
    expect(parseLeftRight("1\t2\r\n")).toEqual({ behind: 1, ahead: 2 });
    for (const bad of ["", "3", "fatal: bad revision", "1 2 3"]) expect(parseLeftRight(bad)).toBeNull();
  });

  it("finds the owner of a repository in the address of its remote", () => {
    for (const url of ["https://github.com/acme/app.git", "https://user:secret@github.com/acme/app", "git@github.com:acme/app.git", "ssh://git@github.com:22/acme/app.git/"]) {
      expect(repoAddress(url), url).toEqual({ host: "github.com", path: "acme/app" });
    }
    for (const url of ["/srv/app.git", "file:///srv/app.git", "../app", ""]) expect(repoAddress(url), url).toBeNull();
  });

  it.each([
    "C:\\work\\app.git",
    "C:/work/app.git",
    "c:\\Work/app.git",
    "D:\\repos\\my app.git",
    "\\\\server\\share\\app.git",
    "//server/share/app.git",
    win32.join("C:\\work", "my app.git"),
  ])("does not take a local Windows path for a host: %s", (url) => {
    expect(repoAddress(url), url).toBeNull();
  });

  it("takes the open pull request, else the latest, and never the one of a fork", () => {
    const pr = (number: number, state: string, owner: string | null, name = "app") => ({
      number, state,
      headRepositoryOwner: owner === null ? null : { login: owner },
      headRepository: owner === null ? null : { name, nameWithOwner: `${owner}/${name}` },
    });
    expect(pickPullRequest([pr(7, "MERGED", "acme"), pr(5, "OPEN", "Acme"), pr(9, "OPEN", "stranger")], "acme/app")).toBe(5);
    expect(pickPullRequest([pr(7, "CLOSED", "acme"), pr(8, "MERGED", "acme")], "acme/app")).toBe(8);
    // Same owner, another repository: the name tells them apart.
    expect(pickPullRequest([pr(4, "OPEN", "acme", "other")], "acme/app")).toBeNull();
    // The fork is gone: nobody knows whose branch it was.
    expect(pickPullRequest([pr(9, "OPEN", "stranger"), pr(10, "OPEN", null)], "acme/app")).toBeNull();
    expect(pickPullRequest([], "acme/app")).toBeNull();
  });

  it("reads the state and the reviews of a pull request", () => {
    const state = (patch: object) => toPullRequest({ ...answer, ...patch }).state;
    expect([state({}), state({ isDraft: true }), state({ state: "MERGED" }), state({ state: "CLOSED", isDraft: true })]).toEqual(["open", "draft", "merged", "closed"]);
    const review = (reviewDecision: string, ...states: string[]) => toPullRequest({ ...answer, reviewDecision, latestReviews: states.map((s) => ({ state: s })) }).review;
    expect(review("")).toBeNull();
    expect(review("", "COMMENTED")).toBeNull();
    expect(review("REVIEW_REQUIRED")).toBe("required");
    expect(review("REVIEW_REQUIRED", "APPROVED")).toBe("required");
    expect(review("APPROVED")).toBe("approved");
    // No rule asks for reviews, GitHub decides nothing: the reviewers do.
    expect(review("", "APPROVED")).toBe("approved");
    expect(review("", "APPROVED", "CHANGES_REQUESTED")).toBe("changes-requested");
    const conflicts = (patch: object) => toPullRequest({ ...answer, mergeable: "CONFLICTING", ...patch }).conflicts;
    expect([conflicts({}), conflicts({ state: "MERGED" }), conflicts({ mergeable: "UNKNOWN" })]).toEqual([true, false, false]);
  });

  it("reads check runs and commit statuses, what failed first", () => {
    const run = (name: string, conclusion: string, patch: object = {}) => ({
      workflowName: "CI", name, status: "COMPLETED", conclusion, detailsUrl: `https://github.com/acme/app/runs/${name}`,
      startedAt: "2026-12-31T10:00:00Z", completedAt: "2026-12-31T10:01:30Z", ...patch,
    });
    const checks = toChecks([
      run("build", "SUCCESS"),
      run("docs", "SKIPPED"),
      run("lint", "", { status: "IN_PROGRESS", completedAt: "0001-01-01T00:00:00Z" }),
      run("test", "TIMED_OUT"),
      { context: "deploy", state: "PENDING", targetUrl: "https://deploy.example.com/1" },
      { context: "license", state: "ERROR" },
    ]);
    expect(checks.map((c) => [c.name, c.state])).toEqual([["test", "failed"], ["license", "failed"], ["lint", "running"], ["deploy", "running"], ["build", "passed"], ["docs", "skipped"]]);
    expect(checks[0]).toEqual({ name: "test", group: "CI", state: "failed", url: "https://github.com/acme/app/runs/test", durationMs: 90_000 });
    expect(checks.find((c) => c.name === "lint")).not.toHaveProperty("durationMs");
  });

  it("only opens web pages, and keeps sequential same-name jobs that have distinct pages", () => {
    const job = (startedAt: string, completedAt: string, conclusion: string, url: string) => ({
      workflowName: "CI", name: "test", status: "COMPLETED", conclusion, startedAt, completedAt, detailsUrl: url,
    });
    const checks = toChecks([
      job("2026-12-31T11:00:00Z", "2026-12-31T11:01:00Z", "SUCCESS", "https://github.com/acme/app/runs/2"),
      job("2026-12-31T10:00:00Z", "2026-12-31T10:01:00Z", "FAILURE", "https://github.com/acme/app/runs/1"),
    ]);
    expect(checks.map((c) => c.state)).toEqual(["failed", "passed"]);
    expect(toChecks([{ workflowName: "CI", name: "test", detailsUrl: "javascript:alert(1)" }])[0]).not.toHaveProperty("url");
    // The same name in another workflow is another check.
    expect(toChecks([{ workflowName: "CI", name: "test" }, { workflowName: "Nightly", name: "test" }])).toHaveLength(2);
  });

  it("keeps same-name checks that share a page, even when a later one passed", () => {
    const same = {
      workflowName: "CI", name: "test", status: "COMPLETED", detailsUrl: "https://ci.example/job",
    };
    expect(toChecks([
      { ...same, conclusion: "FAILURE", startedAt: "2026-12-31T10:00:00Z", completedAt: "2026-12-31T10:01:00Z" },
      { ...same, conclusion: "SUCCESS", startedAt: "2026-12-31T11:00:00Z", completedAt: "2026-12-31T11:01:00Z" },
    ]).map((c) => c.state)).toEqual(["failed", "passed"]);
    expect(toChecks([
      { ...same, conclusion: "FAILURE", databaseId: 1, startedAt: "2026-12-31T10:00:00Z", completedAt: "2026-12-31T10:01:00Z" },
      { ...same, conclusion: "SUCCESS", databaseId: 2, startedAt: "2026-12-31T10:00:00Z", completedAt: "2026-12-31T10:01:00Z" },
    ])).toHaveLength(2);
  });

  it("keeps two checks of the same name when one failed and one passed", () => {
    const checks = toChecks([
      { workflowName: "CI", name: "test", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: "https://github.com/acme/app/runs/fail", startedAt: "2026-12-31T10:00:00Z", completedAt: "2026-12-31T10:05:00Z" },
      { workflowName: "CI", name: "test", status: "COMPLETED", conclusion: "SUCCESS", detailsUrl: "https://github.com/acme/app/runs/pass", startedAt: "2026-12-31T10:01:00Z", completedAt: "2026-12-31T10:04:00Z" },
    ]);
    expect(checks.map((c) => c.state)).toEqual(["failed", "passed"]);
    // Without a page of their own, two checks of the same name stay distinct too.
    expect(toChecks([
      { workflowName: "CI", name: "test", status: "COMPLETED", conclusion: "FAILURE" },
      { workflowName: "CI", name: "test", status: "COMPLETED", conclusion: "SUCCESS" },
    ])).toHaveLength(2);
    // A shared page must not let a later pass hide a different check that failed.
    const shared = toChecks([
      { workflowName: "CI", name: "Windows", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: "https://github.com/example/yume/actions/runs/7", startedAt: "2026-12-31T10:00:00Z", completedAt: "2026-12-31T10:06:00Z" },
      { workflowName: "Mobile", name: "Android", status: "COMPLETED", conclusion: "SUCCESS", detailsUrl: "https://github.com/example/yume/actions/runs/7", startedAt: "2026-12-31T10:00:00Z", completedAt: "2026-12-31T10:07:00Z" },
    ]);
    expect(shared.map((c) => [c.name, c.state])).toEqual([["Windows", "failed"], ["Android", "passed"]]);
  });

  it("keeps only the latest re-run of the same check", () => {
    const checks = toChecks([
      { workflowName: "CI", name: "test", status: "COMPLETED", conclusion: "FAILURE", runAttempt: 1, detailsUrl: "https://github.com/acme/app/actions/runs/10/job/1", startedAt: "2026-12-31T10:00:00Z", completedAt: "2026-12-31T10:01:00Z" },
      { workflowName: "CI", name: "test", status: "COMPLETED", conclusion: "SUCCESS", runAttempt: 2, detailsUrl: "https://github.com/acme/app/actions/runs/10/job/2", startedAt: "2026-12-31T11:00:00Z", completedAt: "2026-12-31T11:01:00Z" },
    ]);
    expect(checks).toEqual([{ name: "test", group: "CI", state: "passed", url: "https://github.com/acme/app/actions/runs/10/job/2", durationMs: 60_000 }]);
  });

  it("keeps distinct jobs of the same attempt, even when they share a name", () => {
    const checks = toChecks([
      { workflowName: "CI", name: "test", status: "COMPLETED", conclusion: "FAILURE", runAttempt: 1, detailsUrl: "https://github.com/acme/app/actions/runs/10/job/1", startedAt: "2026-12-31T10:00:00Z", completedAt: "2026-12-31T10:01:00Z" },
      { workflowName: "CI", name: "test", status: "COMPLETED", conclusion: "SUCCESS", runAttempt: 1, detailsUrl: "https://github.com/acme/app/actions/runs/10/job/2", startedAt: "2026-12-31T10:06:00Z", completedAt: "2026-12-31T10:07:00Z" },
    ]);
    expect(checks.map((c) => c.state)).toEqual(["failed", "passed"]);
  });

  it("shows a queued newer attempt instead of the failed first attempt", () => {
    const checks = toChecks([
      { workflowName: "CI", name: "test", status: "COMPLETED", conclusion: "FAILURE", runAttempt: 1, detailsUrl: "https://github.com/acme/app/actions/runs/10/job/1", startedAt: "2026-12-31T10:00:00Z", completedAt: "2026-12-31T10:01:00Z" },
      { workflowName: "CI", name: "test", status: "QUEUED", runAttempt: 2, detailsUrl: "https://github.com/acme/app/actions/runs/10/job/2" },
    ]);
    expect(checks).toEqual([{ name: "test", group: "CI", state: "running", url: "https://github.com/acme/app/actions/runs/10/job/2" }]);
  });

  it("keeps an earlier same-name failure when only one job of that attempt is re-run", () => {
    const checks = toChecks([
      { workflowName: "CI", name: "test", status: "COMPLETED", conclusion: "FAILURE", runAttempt: 1, detailsUrl: "https://github.com/acme/app/actions/runs/10/job/1", startedAt: "2026-12-31T10:00:00Z", completedAt: "2026-12-31T10:01:00Z" },
      { workflowName: "CI", name: "test", status: "COMPLETED", conclusion: "FAILURE", runAttempt: 1, detailsUrl: "https://github.com/acme/app/actions/runs/10/job/2", startedAt: "2026-12-31T10:02:00Z", completedAt: "2026-12-31T10:03:00Z" },
      { workflowName: "CI", name: "test", status: "COMPLETED", conclusion: "SUCCESS", runAttempt: 2, detailsUrl: "https://github.com/acme/app/actions/runs/10/job/3", startedAt: "2026-12-31T11:00:00Z", completedAt: "2026-12-31T11:01:00Z" },
    ]);
    expect(checks.map((c) => c.state)).toEqual(["failed", "failed", "passed"]);
  });

  it("keeps differently named checks that point at the same Actions job page", () => {
    const checks = toChecks([
      { workflowName: "CI", name: "build", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: "https://github.com/acme/app/actions/runs/10/job/1", startedAt: "2026-12-31T10:00:00Z", completedAt: "2026-12-31T10:01:00Z" },
      { workflowName: "CI", name: "lint", status: "COMPLETED", conclusion: "SUCCESS", detailsUrl: "https://github.com/acme/app/actions/runs/10/job/1", startedAt: "2026-12-31T10:02:00Z", completedAt: "2026-12-31T10:03:00Z" },
    ]);
    expect(checks.map((c) => [c.name, c.state])).toEqual([["build", "failed"], ["lint", "passed"]]);
  });

  it("does not treat an Actions path on another host as a GitHub run", () => {
    const checks = toChecks([
      { workflowName: "CI", name: "test", status: "COMPLETED", conclusion: "FAILURE", runAttempt: 1, detailsUrl: "https://evil.example/acme/app/actions/runs/10/job/1", startedAt: "2026-12-31T10:00:00Z", completedAt: "2026-12-31T10:01:00Z" },
      { workflowName: "CI", name: "test", status: "COMPLETED", conclusion: "SUCCESS", runAttempt: 2, detailsUrl: "https://evil.example/acme/app/actions/runs/10/job/2", startedAt: "2026-12-31T11:00:00Z", completedAt: "2026-12-31T11:01:00Z" },
    ]);
    expect(checks.map((c) => c.state)).toEqual(["failed", "passed"]);
  });

  it("tells why gh has no answer", () => {
    const why = (code: number, stderr: string) => ghFailure(code, stderr).state;
    expect(why(4, "To get started with GitHub CLI, please run:  gh auth login")).toBe("signed-out");
    expect(why(1, "HTTP 401: Bad credentials (https://api.github.com/graphql)\nTry authenticating with:  gh auth login")).toBe("signed-out");
    expect(why(1, "none of the git remotes configured for this repository point to a known GitHub host. To tell gh about a new GitHub host, please use `gh auth login`")).toBe("unsupported");
    expect(why(1, "error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com")).toBe("offline");
    // Stopped for taking too long: it said nothing.
    expect(why(1, "")).toBe("offline");
    expect(ghFailure(1, "GraphQL: API rate limit exceeded\nmore")).toEqual({ state: "failed", reason: "GraphQL: API rate limit exceeded" });
  });
});

describe("over the WebSocket", () => {
  let daemon: TestDaemon;
  let client: Awaited<ReturnType<TestDaemon["connect"]>>;
  let repo: string;
  let projectId: string;
  let bin: string;
  const path = process.env.PATH;

  const thread = (workspace: "worktree" | "root") => client.call("threads.create", { projectId, providerId: "mock", workspace, title: "Open tab" });
  const overview = (t: Thread) => client.call("git.overview", { threadId: t.id });
  const pullRequest = (t: Thread, refresh = true) => client.call("git.pullRequestStatus", { threadId: t.id, refresh });

  /** A `gh` that notes what it is asked and answers what the test says. */
  const fakeGh = (list: object[] | null, view: object = answer, fail?: { code: number; stderr: string }, parent: object | null = null, lists?: Record<string, object[]>, views?: Record<string, object>) => {
    write(bin, "answers.json", JSON.stringify({ list, view, fail, parent, lists, views }));
    write(bin, "asked.txt", "");
    write(bin, "gh.mjs", `
      import { appendFileSync, readFileSync } from "node:fs";
      const args = process.argv.slice(2);
      const { list, view, fail, parent, lists, views } = JSON.parse(readFileSync(new URL("answers.json", import.meta.url), "utf8"));
      appendFileSync(new URL("asked.txt", import.meta.url), JSON.stringify(args) + "\\n");
      if (fail) { process.stderr.write(fail.stderr); process.exit(fail.code); }
      if (args[0] === "repo") { process.stdout.write(JSON.stringify({ parent })); process.exit(0); }
      if (args[0] === "pr" && args[1] === "list") {
        const head = args.find((arg) => arg.startsWith("--head="))?.slice("--head=".length) ?? "";
        process.stderr.write(head.includes(":") ? 'invalid argument: "<owner>:<branch>" syntax not supported' : "unknown command: pr list");
        process.exit(1);
      }
      if (args[0] === "pr" && args[1] === "view") {
        process.stdout.write(JSON.stringify(views?.[args[2]] ?? view));
        process.exit(0);
      }
      if (args[0] !== "api") { process.stderr.write("unknown command: " + args.join(" ")); process.exit(1); }
      const host = args.find((arg) => arg.startsWith("--hostname="))?.slice("--hostname=".length) ?? "github.com";
      const endpoint = args.find((arg) => arg.startsWith("repos/")) ?? "";
      const path = endpoint.replace(/^repos\\//, "").replace(/\\/pulls$/, "");
      const repo = path ? host + "/" + path : "";
      const chosen = lists?.[repo] ?? list;
      const rest = (pr) => pr?.head ? pr : {
        number: pr.number,
        state: String(pr.state).toLowerCase() === "open" ? "open" : "closed",
        head: { repo: pr.headRepository ? { name: pr.headRepository.name, full_name: pr.headRepository.nameWithOwner, owner: { login: pr.headRepositoryOwner?.login } } : null },
      };
      process.stdout.write(JSON.stringify((chosen ?? []).map(rest)));
    `);
    if (windows) write(bin, "gh.cmd", `@"${process.execPath}" "%~dp0gh.mjs" %*\r\n`);
    else writeFileSync(join(bin, "gh"), `#!/bin/sh\nexec "${process.execPath}" "${bin}/gh.mjs" "$@"\n`, { mode: 0o755 });
  };
  const asked = () => readFileSync(join(bin, "asked.txt"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as string[]);

  beforeEach(async () => {
    daemon = await startDaemon();
    client = await daemon.connect();
    repo = join(daemon.dir, "test repo");
    bin = join(daemon.dir, "bin");
    mkdirSync(bin);
    process.env.PATH = bin + delimiter + path;
    run(daemon.dir, "init", "-q", "-b", "main", repo);
    for (const [key, value] of [["user.name", "Test Author"], ["user.email", "test@example.com"], ["commit.gpgsign", "false"], ["core.autocrlf", "false"]] as const) run(repo, "config", key, value);
    write(repo, "a.txt", "one\n");
    commit(repo, "First");
    projectId = (await client.call("projects.create", { name: "Overview", path: repo })).id;
  });
  afterEach(async () => {
    process.env.PATH = path;
    client.ws.close();
    await daemon.stop();
  });

  it("compares a worktree with its base, on both sides, and lists only its own commits", async () => {
    const t = await thread("worktree");
    const start = run(repo, "rev-parse", "HEAD");
    expect(await overview(t)).toMatchObject({ branch: t.worktree!.branch, head: start, base: { ref: "main", head: start, ahead: 0, behind: 0 }, commits: [{ subject: "First" }] });

    write(t.cwd, "b.txt", "two\n");
    commit(t.cwd, "Second | with \"marks\"");
    const head = commit(t.cwd, "Third");
    const baseHead = commit(repo, "Elsewhere");
    const now = await overview(t);
    expect(now).toMatchObject({ head, base: { ref: "main", head: baseHead, ahead: 2, behind: 1 } });
    expect(now.commits.map((c) => c.subject)).toEqual(["Third", "Second | with \"marks\""]);
  });

  it("keeps working when the base is gone, and for a worktree that was archived", async () => {
    const t = await thread("worktree");
    commit(t.cwd, "Mine");
    run(repo, "switch", "-qc", "other");
    run(repo, "branch", "-D", "main");
    expect(await overview(t)).toMatchObject({ base: null, commits: [{ subject: "Mine" }, { subject: "First" }] });
    run(repo, "branch", "main", "HEAD");
    await client.call("threads.settle", { threadId: t.id, removeWorktree: true });
    expect(await overview(t)).toMatchObject({ branch: t.worktree!.branch, base: { ahead: 1, behind: 0 }, commits: [{ subject: "Mine" }] });
  });

  it("compares a thread in the project folder with the default branch of the remote", async () => {
    const t = await thread("root");
    expect(await overview(t)).toMatchObject({ branch: "main", base: null, commits: [{ subject: "First" }] });
    run(repo, "update-ref", "refs/remotes/origin/trunk", "HEAD");
    run(repo, "remote", "add", "origin", "https://github.com/acme/app.git");
    run(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
    run(repo, "switch", "-qc", "topic");
    commit(repo, "Topic");
    expect(await overview(t)).toMatchObject({ branch: "topic", base: { ref: "origin/trunk", ahead: 1, behind: 0 }, commits: [{ subject: "Topic" }] });
    run(repo, "switch", "-q", "--detach");
    expect(await overview(t)).toMatchObject({ branch: null, base: { ahead: 1 } });
    run(repo, "switch", "-q", "--orphan", "empty");
    expect(await overview(t)).toEqual({ branch: "empty", head: null, base: null, commits: [] });
    // Nothing in common with the remote: no counts, its own commits only.
    commit(repo, "Alone");
    expect(await overview(t)).toMatchObject({ base: null, commits: [{ subject: "Alone" }] });
  });

  it("says plainly that a folder is not a repository", async () => {
    const plain = join(daemon.dir, "plain");
    mkdirSync(plain);
    const { id } = await client.call("projects.create", { name: "Plain", path: plain });
    const t = await client.call("threads.create", { projectId: id, providerId: "mock", workspace: "root" });
    expect(await client.call("git.status", { threadId: t.id })).toMatchObject({ isRepo: false, files: [] });
    await expect(overview(t)).rejects.toThrow("not a git repository");
  });

  it("follows the remote a branch is pushed to", async () => {
    expect(await remoteOf(repo, "main")).toBeNull();
    run(repo, "remote", "add", "upstream", "https://github.com/acme/app.git");
    expect((await remoteOf(repo, "main"))?.name).toBe("upstream");
    run(repo, "remote", "add", "origin", "git@github.com:me/app.git");
    expect(await remoteOf(repo, "main")).toEqual({ name: "origin", url: "git@github.com:me/app.git" });
    run(repo, "config", "branch.main.remote", "upstream");
    expect((await remoteOf(repo, "main"))?.name).toBe("upstream");
    run(repo, "config", "branch.main.pushRemote", "origin");
    expect((await remoteOf(repo, "main"))?.name).toBe("origin");
    // `gh pr checkout` of a fork leaves the address itself there.
    run(repo, "config", "branch.main.pushRemote", "https://github.com/friend/app.git");
    expect((await remoteOf(repo, "main"))?.url).toBe("https://github.com/friend/app.git");
  });

  it("finds the pull request of the branch, and passes the name of a branch as one argument", async () => {
    const t = await thread("root");
    run(repo, "remote", "add", "origin", "https://github.com/acme/app.git");
    const branch = "topic-$(touch${IFS}pwned)&'x'";
    run(repo, "switch", "-qc", branch);
    fakeGh([{ number: 42, state: "OPEN", headRepositoryOwner: { login: "acme" }, headRepository: { name: "app", nameWithOwner: "acme/app" } }]);
    const report = await pullRequest(t);
    expect(report).toMatchObject({ state: "found", pullRequest: { number: 42, title: answer.title, state: "open", review: null, checks: [] } });
    const list = asked().find((args) => args[0] === "api");
    const view = asked().find((args) => args[0] === "pr" && args[1] === "view");
    expect(list).toEqual([
      "api", "--hostname=github.com", "--method=GET", "repos/acme/app/pulls",
      "-f", `head=acme:${branch}`, "-f", "state=all", "-f", "per_page=100",
    ]);
    expect(view!.slice(0, 3)).toEqual(["pr", "view", "42"]);
    expect(view).toContain("--repo=github.com/acme/app");
    // Asked again at once, GitHub is left alone. A refresh goes back to it.
    await pullRequest(t, false);
    expect(asked().filter((args) => args[0] === "api" || (args[0] === "pr" && args[1] === "view"))).toHaveLength(2);
    await pullRequest(t, true);
    expect(asked().filter((args) => args[0] === "api" || (args[0] === "pr" && args[1] === "view"))).toHaveLength(4);
  });

  it("degrades without a remote, GitHub, a pull request, an account or a network", async () => {
    const t = await thread("root");
    fakeGh([]);
    expect(await pullRequest(t)).toEqual({ state: "no-remote" });
    run(repo, "remote", "add", "origin", join(daemon.dir, "elsewhere.git"));
    expect(await pullRequest(t)).toEqual({ state: "unsupported" });
    run(repo, "remote", "set-url", "origin", "https://gitlab.com/acme/app.git");
    expect(await pullRequest(t)).toEqual({ state: "unsupported" });
    expect(asked()).toEqual([]);

    run(repo, "remote", "set-url", "origin", "https://github.com/acme/app.git");
    expect(await pullRequest(t)).toEqual({ state: "none" });
    fakeGh(null, {}, { code: 4, stderr: "To get started with GitHub CLI, please run:  gh auth login" });
    expect(await pullRequest(t)).toEqual({ state: "signed-out" });
    fakeGh(null, {}, { code: 1, stderr: "error connecting to api.github.com" });
    expect(await pullRequest(t)).toEqual({ state: "offline" });
    fakeGh(null);
    write(bin, "gh.mjs", "process.stdout.write('<html>')");
    expect(await pullRequest(t)).toMatchObject({ state: "failed" });
  });

  it("lists only the commits of a project opened in a subfolder, even when the branch is ahead", async () => {
    const folder = join(repo, "my app");
    mkdirSync(folder);
    write(folder, "inside.txt", "in\n");
    write(repo, "outside.txt", "out\n");
    commit(repo, "Both");
    const { id: project } = await client.call("projects.create", { name: "App", path: folder });
    const t = await client.call("threads.create", { projectId: project, providerId: "mock", workspace: "root", title: "Sub" });
    run(repo, "update-ref", "refs/remotes/origin/main", "HEAD");
    run(repo, "remote", "add", "origin", "https://github.com/acme/app.git");
    run(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
    run(repo, "switch", "-qc", "topic");
    write(folder, "inside.txt", "changed\n");
    commit(repo, "Inside");
    write(repo, "outside.txt", "elsewhere\n");
    commit(repo, "Outside");
    const now = await overview(t);
    expect(now.commits.map((c) => c.subject)).toEqual(["Inside"]);
    expect(now.base).toMatchObject({ ahead: 1 });
    const files = await client.call("git.commitFiles", { threadId: t.id, commit: now.commits[0]!.hash });
    expect(files.map((f) => f.path)).toEqual(["my app/inside.txt"]);
  });

  it("lists the committed files of a root thread on a feature branch", async () => {
    const t = await thread("root");
    run(repo, "update-ref", "refs/remotes/origin/main", "HEAD");
    run(repo, "remote", "add", "origin", "https://github.com/acme/app.git");
    run(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
    run(repo, "switch", "-qc", "topic");
    write(repo, "topic.txt", "topic\n");
    commit(repo, "Topic");
    const branch = await client.call("git.branch", { threadId: t.id });
    expect(branch).toMatchObject({ branch: "topic", ahead: 1, base: "origin/main" });
    expect(branch.files?.map((f) => f.path)).toEqual(["topic.txt"]);
    const patch = await client.call("git.diff", { threadId: t.id, committed: true, path: "topic.txt" });
    expect(patch.diff).toContain("+topic");
  });

  it("asks gh for the repository of the remote the branch uses, even with another remote of the same owner", async () => {
    const t = await thread("root");
    run(repo, "remote", "add", "origin", "https://github.com/acme/app.git");
    run(repo, "remote", "add", "upstream", "https://github.com/acme/other.git");
    run(repo, "switch", "-qc", "topic");
    fakeGh([
      { number: 7, state: "OPEN", headRepositoryOwner: { login: "acme" }, headRepository: { name: "other", nameWithOwner: "acme/other" } },
      { number: 3, state: "OPEN", headRepositoryOwner: { login: "fork" }, headRepository: { name: "app", nameWithOwner: "fork/app" } },
      { number: 42, state: "OPEN", headRepositoryOwner: { login: "acme" }, headRepository: { name: "app", nameWithOwner: "acme/app" } },
    ]);
    expect(await pullRequest(t)).toMatchObject({ state: "found", pullRequest: { number: 42 } });
    expect(asked().find((args) => args[0] === "api")).toContain("repos/acme/app/pulls");
    run(repo, "config", "branch.topic.remote", "upstream");
    fakeGh([{ number: 9, state: "OPEN", headRepositoryOwner: { login: "acme" }, headRepository: { name: "other", nameWithOwner: "acme/other" } }], { ...answer, number: 9, url: "https://github.com/acme/other/pull/9" });
    expect(await pullRequest(t)).toMatchObject({ state: "found", pullRequest: { number: 9 } });
    expect(asked().find((args) => args[0] === "api")).toContain("repos/acme/other/pulls");
    expect(asked().find((args) => args[0] === "pr" && args[1] === "view")).toContain("--repo=github.com/acme/other");
  });

  it("asks the fork parent only once, including when the repository is not a fork", async () => {
    const t = await thread("root");
    run(repo, "remote", "add", "origin", "https://github.com/acme/app.git");
    run(repo, "switch", "-qc", "topic");
    fakeGh([{ number: 42, state: "OPEN", headRepositoryOwner: { login: "acme" }, headRepository: { name: "app", nameWithOwner: "acme/app" } }]);
    expect(await pullRequest(t)).toMatchObject({ state: "found", pullRequest: { number: 42 } });
    expect(asked().filter((args) => args[0] === "repo")).toHaveLength(1);
    expect(await pullRequest(t, true)).toMatchObject({ state: "found", pullRequest: { number: 42 } });
    expect(asked().filter((args) => args[0] === "repo")).toHaveLength(1);
  });

  it("looks the fork parent up again after the cache expires", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const t = await thread("root");
      run(repo, "remote", "add", "origin", "https://github.com/acme/app.git");
      run(repo, "switch", "-qc", "topic");
      fakeGh([{ number: 42, state: "OPEN", headRepositoryOwner: { login: "acme" }, headRepository: { name: "app", nameWithOwner: "acme/app" } }]);
      expect(await pullRequest(t)).toMatchObject({ state: "found", pullRequest: { number: 42 } });
      expect(asked().filter((args) => args[0] === "repo")).toHaveLength(1);
      expect(await pullRequest(t, true)).toMatchObject({ state: "found", pullRequest: { number: 42 } });
      expect(asked().filter((args) => args[0] === "repo")).toHaveLength(1);
      vi.setSystemTime(Date.now() + PARENT_KEPT_MS);
      expect(await pullRequest(t, true)).toMatchObject({ state: "found", pullRequest: { number: 42 } });
      expect(asked().filter((args) => args[0] === "repo")).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores an upstream remote on another host, and falls back to the head repository", async () => {
    const t = await thread("root");
    run(repo, "remote", "add", "origin", "https://github.com/me/app.git");
    run(repo, "remote", "add", "upstream", "https://gitlab.com/acme/app.git");
    run(repo, "switch", "-qc", "topic");
    fakeGh([{ number: 42, state: "OPEN", headRepositoryOwner: { login: "me" }, headRepository: { name: "app", nameWithOwner: "me/app" } }]);
    expect(await pullRequest(t)).toMatchObject({ state: "found", pullRequest: { number: 42 } });
    expect(asked().find((args) => args[0] === "api")).toContain("repos/me/app/pulls");

    run(repo, "remote", "set-url", "upstream", "https://github.com/acme/app.git");
    fakeGh(null, answer, undefined, null, {
      "github.com/acme/app": [{ number: 7, state: "OPEN", headRepositoryOwner: { login: "other" }, headRepository: { name: "app", nameWithOwner: "other/app" } }],
      "github.com/me/app": [{ number: 42, state: "OPEN", headRepositoryOwner: { login: "me" }, headRepository: { name: "app", nameWithOwner: "me/app" } }],
    });
    expect(await pullRequest(t, true)).toMatchObject({ state: "found", pullRequest: { number: 42 } });
    expect(asked().filter((args) => args[0] === "api").map((args) => args.find((arg) => arg.startsWith("repos/")))).toEqual([
      "repos/acme/app/pulls",
      "repos/me/app/pulls",
    ]);
  });

  it("prefers an open pull request on the fork when upstream only has a merged one", async () => {
    const t = await thread("root");
    run(repo, "remote", "add", "origin", "https://github.com/me/app.git");
    run(repo, "remote", "add", "upstream", "https://github.com/acme/app.git");
    run(repo, "switch", "-qc", "topic");
    fakeGh(null, answer, undefined, null, {
      "github.com/acme/app": [{ number: 7, state: "MERGED", headRepositoryOwner: { login: "me" }, headRepository: { name: "app", nameWithOwner: "me/app" } }],
      "github.com/me/app": [{ number: 42, state: "OPEN", headRepositoryOwner: { login: "me" }, headRepository: { name: "app", nameWithOwner: "me/app" } }],
    }, {
      "7": { ...answer, number: 7, state: "MERGED", url: "https://github.com/acme/app/pull/7" },
      "42": answer,
    });
    expect(await pullRequest(t)).toMatchObject({ state: "found", pullRequest: { number: 42, state: "open" } });
    expect(asked().filter((args) => args[0] === "api").map((args) => args.find((arg) => arg.startsWith("repos/")))).toEqual([
      "repos/acme/app/pulls",
      "repos/me/app/pulls",
    ]);
  });

  it("lets two windows share one GitHub read", async () => {
    const t = await thread("root");
    run(repo, "remote", "add", "origin", "https://github.com/acme/app.git");
    fakeGh([{ number: 42, state: "OPEN", headRepositoryOwner: { login: "acme" }, headRepository: { name: "app", nameWithOwner: "acme/app" } }]);
    write(bin, "gh.mjs", `
      import { appendFileSync, readFileSync } from "node:fs";
      const args = process.argv.slice(2);
      const { list, view } = JSON.parse(readFileSync(new URL("answers.json", import.meta.url), "utf8"));
      appendFileSync(new URL("asked.txt", import.meta.url), JSON.stringify(args) + "\\n");
      await new Promise((r) => setTimeout(r, 200));
      if (args[0] === "repo") { process.stdout.write(JSON.stringify({ parent: null })); process.exit(0); }
      if (args[0] === "pr" && args[1] === "list") { process.stderr.write("unknown command: pr list"); process.exit(1); }
      if (args[0] !== "api" && !(args[0] === "pr" && args[1] === "view")) { process.stderr.write("unknown command"); process.exit(1); }
      const rest = (pr) => ({
        number: pr.number,
        state: String(pr.state).toLowerCase() === "open" ? "open" : "closed",
        head: { repo: pr.headRepository ? { name: pr.headRepository.name, full_name: pr.headRepository.nameWithOwner, owner: { login: pr.headRepositoryOwner?.login } } : null },
      });
      process.stdout.write(JSON.stringify(args[0] === "api" ? list.map(rest) : view));
    `);
    const [a, b] = await Promise.all([pullRequest(t, true), pullRequest(t, true)]);
    expect(a).toMatchObject({ state: "found" });
    expect(b).toEqual(a);
    expect(asked().filter((args) => args[0] === "api")).toHaveLength(1);
    expect(asked().filter((args) => args[0] === "pr" && args[1] === "view")).toHaveLength(1);
  });

  it("reads a repository whose path has spaces, and passes the branch name to gh as one argument", async () => {
    expect(repo.includes(" ")).toBe(true);
    const t = await thread("worktree");
    expect(await overview(t)).toMatchObject({ branch: t.worktree!.branch, commits: [{ subject: "First" }] });
    const root = await thread("root");
    run(repo, "remote", "add", "origin", "https://github.com/acme/app.git");
    const branch = "feat/open-tab";
    run(repo, "switch", "-qc", branch);
    fakeGh([{ number: 42, state: "OPEN", headRepositoryOwner: { login: "acme" }, headRepository: { name: "app", nameWithOwner: "acme/app" } }]);
    expect(await pullRequest(root)).toMatchObject({ state: "found", pullRequest: { number: 42 } });
    expect(asked().find((args) => args[0] === "api")).toContain(`head=acme:${branch}`);
  });

  it("keeps a monorepo project's committed files and patches inside that folder", async () => {
    const folder = join(repo, "my app");
    mkdirSync(folder);
    write(folder, "inside.txt", "in\n");
    write(repo, "outside.txt", "out\n");
    commit(repo, "Both");
    const { id: project } = await client.call("projects.create", { name: "App", path: folder });
    const t = await client.call("threads.create", { projectId: project, providerId: "mock", workspace: "root", title: "Sub" });
    run(repo, "update-ref", "refs/remotes/origin/main", "HEAD");
    run(repo, "remote", "add", "origin", "https://github.com/acme/app.git");
    run(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
    run(repo, "switch", "-qc", "topic");
    write(repo, "outside.txt", "only outside\n");
    commit(repo, "Outside only");
    expect((await client.call("git.branch", { threadId: t.id })).files ?? []).toEqual([]);
    await expect(client.call("git.diff", { threadId: t.id, committed: true, path: "outside.txt" })).rejects.toThrow();

    write(folder, "inside.txt", "changed\n");
    commit(repo, "Inside");
    expect((await client.call("git.branch", { threadId: t.id })).files?.map((f) => f.path)).toEqual(["my app/inside.txt"]);
    await expect(client.call("git.diff", { threadId: t.id, committed: true, path: "my app/inside.txt", oldPath: "outside.txt" })).rejects.toThrow();
    expect((await client.call("git.diff", { threadId: t.id, committed: true, path: "my app/inside.txt" })).diff).toContain("+changed");

    run(repo, "mv", "outside.txt", "my app/moved-in.txt");
    commit(repo, "Move in");
    const movedIn = (await client.call("git.branch", { threadId: t.id })).files ?? [];
    expect(movedIn.find((f) => f.path === "my app/moved-in.txt")).toMatchObject({ status: "added" });
    expect(movedIn.find((f) => f.path === "my app/moved-in.txt")).not.toHaveProperty("oldPath");
    await expect(client.call("git.diff", { threadId: t.id, committed: true, path: "my app/moved-in.txt", oldPath: "outside.txt" })).rejects.toThrow();

    run(repo, "mv", "my app/inside.txt", "outside-again.txt");
    commit(repo, "Move out");
    const movedOut = (await client.call("git.branch", { threadId: t.id })).files ?? [];
    expect(movedOut.find((f) => f.path === "my app/inside.txt")).toMatchObject({ status: "deleted" });
    expect(movedOut.some((f) => f.path === "outside-again.txt")).toBe(false);
  });

  it("counts ahead with a literal pathspec when the project folder has brackets", async () => {
    const folder = join(repo, "app [v1]");
    mkdirSync(folder);
    write(folder, "file.txt", "one\n");
    commit(repo, "Brackets");
    const { id: project } = await client.call("projects.create", { name: "Brackets", path: folder });
    const t = await client.call("threads.create", { projectId: project, providerId: "mock", workspace: "root", title: "Brackets" });
    run(repo, "update-ref", "refs/remotes/origin/main", "HEAD");
    run(repo, "remote", "add", "origin", "https://github.com/acme/app.git");
    run(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
    run(repo, "switch", "-qc", "topic");
    write(folder, "file.txt", "two\n");
    commit(repo, "Inside brackets");
    expect(await overview(t)).toMatchObject({ base: { ahead: 1 }, commits: [{ subject: "Inside brackets" }] });
  });

  it("finds a fork's pull request on the upstream repository", async () => {
    const t = await thread("root");
    run(repo, "remote", "add", "origin", "https://github.com/me/app.git");
    run(repo, "remote", "add", "upstream", "https://github.com/acme/app.git");
    run(repo, "switch", "-qc", "topic");
    fakeGh([{ number: 42, state: "OPEN", headRepositoryOwner: { login: "me" }, headRepository: { name: "app", nameWithOwner: "me/app" } }]);
    expect(await pullRequest(t)).toMatchObject({ state: "found", pullRequest: { number: 42 } });
    expect(asked().find((args) => args[0] === "api")).toEqual([
      "api", "--hostname=github.com", "--method=GET", "repos/acme/app/pulls",
      "-f", "head=me:topic", "-f", "state=all", "-f", "per_page=100",
    ]);
  });

  it("uses the push URL as the head repository when fetch and push differ", async () => {
    const t = await thread("root");
    run(repo, "remote", "add", "origin", "https://github.com/acme/app.git");
    run(repo, "remote", "set-url", "--push", "origin", "https://github.com/me/app.git");
    run(repo, "switch", "-qc", "topic");
    fakeGh([{ number: 42, state: "OPEN", headRepositoryOwner: { login: "me" }, headRepository: { name: "app", nameWithOwner: "me/app" } }]);
    expect(await pullRequest(t)).toMatchObject({ state: "found", pullRequest: { number: 42 } });
    expect(asked().find((args) => args[0] === "api")).toEqual([
      "api", "--hostname=github.com", "--method=GET", "repos/acme/app/pulls",
      "-f", "head=me:topic", "-f", "state=all", "-f", "per_page=100",
    ]);
  });

  it.skipIf(windows)("degrades without the GitHub CLI", async () => {
    const t = await thread("root");
    run(repo, "remote", "add", "origin", "https://github.com/acme/app.git");
    // Only git is left on the PATH.
    const git = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    execFileSync("ln", ["-s", git, join(bin, "git")]);
    rmSync(join(bin, "gh"), { force: true });
    process.env.PATH = bin;
    expect(await pullRequest(t)).toEqual({ state: "no-cli" });
  });
});
