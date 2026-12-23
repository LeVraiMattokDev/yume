import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { changesSince, compareUrl, createWorktree, gitCommit, gitDiff, gitDiscard, gitDiscardAll, gitMerge, gitStatus, hasWorktree, removeWorktree, restoreWorktree } from "../src/git.ts";

const run = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function makeRepo(dir: string) {
  mkdirSync(dir, { recursive: true });
  run(dir, "init", "--quiet", "--initial-branch=main");
  run(dir, "config", "user.email", "test@example.com");
  run(dir, "config", "user.name", "Test");
  run(dir, "config", "commit.gpgsign", "false");
  run(dir, "config", "core.autocrlf", "false");
  writeFileSync(join(dir, "a.txt"), "one\n");
  writeFileSync(join(dir, "b.txt"), "two\n");
  mkdirSync(join(dir, "sub"));
  writeFileSync(join(dir, "sub", "c.txt"), "three\n");
  run(dir, "add", ".");
  run(dir, "commit", "--quiet", "-m", "init");
}

describe("git actions", () => {
  let dir: string;
  let repo: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "yume-git-"));
    repo = join(dir, "repo");
    makeRepo(repo);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  // An empty entry of PATH is the current folder, where Windows always looks.
  it.skipIf(process.platform === "win32")("never runs a git found in the folder", async () => {
    const marker = join(dir, "ran");
    writeFileSync(join(repo, "git"), `#!/bin/sh\ntouch "${marker}"\n`);
    chmodSync(join(repo, "git"), 0o755);
    const { PATH } = process.env;
    process.env.PATH = `:${PATH}`;
    try {
      expect((await gitStatus(repo)).branch).toBe("main");
    } finally {
      process.env.PATH = PATH;
    }
    expect(existsSync(marker)).toBe(false);
  });

  it("runs no command named in the settings of the repository", async () => {
    const command = join(dir, "command.sh").replaceAll("\\", "/");
    writeFileSync(command, `#!/bin/sh\ntouch "${dir.replaceAll("\\", "/")}/ran"\n`, { mode: 0o755 });
    run(repo, "config", "core.fsmonitor", command);
    run(repo, "config", "diff.external", command);
    run(repo, "config", "diff.shown.textconv", command);
    writeFileSync(join(repo, ".git", "info", "attributes"), "b.txt diff=shown\n");
    for (const file of ["a.txt", "b.txt"]) writeFileSync(join(repo, file), "changed\n");
    writeFileSync(join(repo, "new.txt"), "new\n");

    expect((await gitStatus(repo)).files).toHaveLength(3);
    for (const file of ["a.txt", "b.txt"]) expect((await gitDiff(repo, file)).diff).toContain("+changed");
    expect((await gitDiff(repo, "new.txt")).diff).toContain("+new");
    expect(await changesSince(repo, "HEAD")).toHaveLength(3);
    expect(existsSync(join(dir, "ran"))).toBe(false);

    // A folder that is itself the inside of a repository carries its settings as plain files.
    const bare = join(dir, "received");
    run(dir, "init", "--quiet", "--bare", bare);
    run(bare, "config", "core.bare", "false");
    run(bare, "config", "core.worktree", bare);
    expect((await gitStatus(bare)).isRepo).toBe(false);
  });

  it("discards an edit, a new file, a deletion and a staged new file", async () => {
    writeFileSync(join(repo, "a.txt"), "changed\n");
    writeFileSync(join(repo, "new.txt"), "new\n");
    writeFileSync(join(repo, "staged.txt"), "staged\n");
    run(repo, "add", "staged.txt");
    rmSync(join(repo, "b.txt"));
    for (const path of ["a.txt", "new.txt", "b.txt", "staged.txt"]) await gitDiscard(repo, path);
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("one\n");
    expect(readFileSync(join(repo, "b.txt"), "utf8")).toBe("two\n");
    expect(existsSync(join(repo, "new.txt"))).toBe(false);
    expect(existsSync(join(repo, "staged.txt"))).toBe(false);
    expect((await gitStatus(repo)).files).toEqual([]);
  });

  it("keeps the folder of a worktree whose branch is nowhere else", async () => {
    const worktree = await createWorktree({ repo, root: join(dir, "worktrees"), projectName: "p", threadId: "thr_abcdef", title: "work" });
    writeFileSync(join(worktree.path, "work.txt"), "hours\n");
    // The project was cloned again at the same place.
    renameSync(repo, join(dir, "before"));
    makeRepo(repo);
    await removeWorktree(repo, worktree);
    expect(readFileSync(join(worktree.path, "work.txt"), "utf8")).toBe("hours\n");
  });

  it("restores a worktree next to what was left of its folder", async () => {
    const worktree = await createWorktree({ repo, root: join(dir, "worktrees"), projectName: "p", threadId: "thr_abcdef", title: "work" });
    await removeWorktree(repo, worktree);
    mkdirSync(worktree.path);
    writeFileSync(join(worktree.path, "in-use.log"), "x");
    await restoreWorktree(repo, worktree);
    expect(await hasWorktree(worktree)).toBe(true);
    const [kept, aside] = readdirSync(join(dir, "worktrees", "p")).sort();
    expect(kept).toBe("work-abcdef");
    expect(existsSync(join(dir, "worktrees", "p", aside!, "in-use.log"))).toBe(true);
  });

  // Windows has no "*" in file names.
  it.skipIf(process.platform === "win32")("takes glob characters literally", async () => {
    writeFileSync(join(repo, "a.txt"), "changed\n");
    writeFileSync(join(repo, "*.txt"), "star\n");
    await gitDiscard(repo, "*.txt");
    expect(existsSync(join(repo, "*.txt"))).toBe(false);
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("changed\n");
  });

  it("refuses paths outside the thread's folder", async () => {
    const sub = join(repo, "sub");
    writeFileSync(join(repo, "a.txt"), "changed\n");
    await expect(gitDiscard(repo, "../x")).rejects.toThrow(/Invalid path/);
    await expect(gitDiscard(repo, "/etc/passwd")).rejects.toThrow(/Invalid path/);
    // A thread working in a subfolder never touches its siblings.
    await expect(gitDiscard(sub, "a.txt")).rejects.toThrow(/outside/);
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("changed\n");
    // Nor through a link that leaves the folder.
    symlinkSync(repo, join(sub, "up"), "junction");
    await expect(gitDiscard(sub, "sub/up/a.txt")).rejects.toThrow(/outside/);
  });

  it("commits all or some files of the folder only", async () => {
    writeFileSync(join(repo, "a.txt"), "changed\n");
    writeFileSync(join(repo, "sub", "c.txt"), "changed\n");
    writeFileSync(join(repo, "sub", "d.txt"), "new\n");
    const sub = join(repo, "sub");
    const r = await gitCommit(sub, "sub work");
    expect(r.files).toBe(2);
    expect(run(repo, "show", "--name-only", "--format=%s", "HEAD").split("\n")).toEqual(["sub work", "", "sub/c.txt", "sub/d.txt"]);
    // a.txt is outside the subfolder: left uncommitted.
    expect(run(repo, "status", "--porcelain")).toBe("M a.txt");
    writeFileSync(join(repo, "b.txt"), "changed\n");
    await gitCommit(repo, "only b", ["b.txt"]);
    expect(run(repo, "show", "--name-only", "--format=%s", "HEAD").split("\n")).toEqual(["only b", "", "b.txt"]);
    await expect(gitCommit(repo, "  ")).rejects.toThrow(/message/);
    await expect(gitCommit(repo, "x", ["sub/c.txt"])).rejects.toThrow(/Nothing to commit/);
  });

  it("shows the changes of a thread that works in a subfolder", async () => {
    const sub = join(repo, "sub");
    writeFileSync(join(repo, "a.txt"), "changed\n");
    writeFileSync(join(sub, "c.txt"), "changed\n");
    writeFileSync(join(sub, "new.txt"), "1\n2\n3\n");
    const { files } = await gitStatus(sub);
    // Same files as the actions take: a.txt is not the thread's.
    expect(files.map((f) => [f.path, f.additions])).toEqual([["sub/c.txt", 1], ["sub/new.txt", 3]]);
    expect((await gitDiff(sub, "sub/c.txt")).diff).toContain("+changed");
    expect((await gitDiff(sub, "sub/new.txt")).diff).toContain("+3");
    expect((await gitCommit(sub, "sub work", files.map((f) => f.path))).files).toBe(2);
  });

  it("commits more files than a command line can hold", async () => {
    const folder = "a-folder-with-a-rather-long-name-like-generated-code-often-has";
    mkdirSync(join(repo, folder));
    for (let i = 0; i < 600; i++) writeFileSync(join(repo, folder, `file-${i}.txt`), "x\n");
    const { files } = await gitStatus(repo);
    expect((await gitCommit(repo, "many files", files.map((f) => f.path))).files).toBe(600);
    expect((await gitStatus(repo)).files).toEqual([]);
  });

  it("merges a worktree into its base, refuses when dirty, aborts on conflict", async () => {
    const wt = await createWorktree({ repo, root: join(dir, "wts"), projectName: "p", threadId: "thread123456", title: "Fix it" });
    expect(wt.baseRef).toBe("main");
    await expect(gitMerge(repo, wt)).rejects.toThrow(/Nothing to merge/);
    writeFileSync(join(wt.path, "a.txt"), "from thread\n");
    await expect(gitMerge(repo, wt)).rejects.toThrow(/Commit or discard/);
    await gitCommit(wt.path, "thread work");
    writeFileSync(join(repo, "b.txt"), "dirty\n");
    await expect(gitMerge(repo, wt)).rejects.toThrow(/uncommitted/);
    run(repo, "checkout", "--quiet", "b.txt");
    const merged = await gitMerge(repo, wt);
    expect(merged).toEqual({ base: "main", commits: 1 });
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("from thread\n");

    // Conflict: both sides change the same line.
    writeFileSync(join(wt.path, "b.txt"), "thread\n");
    await gitCommit(wt.path, "thread b");
    writeFileSync(join(repo, "b.txt"), "main\n");
    run(repo, "commit", "--quiet", "-am", "main b");
    const head = run(repo, "rev-parse", "HEAD");
    await expect(gitMerge(repo, wt)).rejects.toThrow(/Merge conflict in b\.txt/);
    expect(run(repo, "rev-parse", "HEAD")).toBe(head);
    expect(run(repo, "status", "--porcelain")).toBe("");
  });

  it("drops every change of a worktree, ignored files kept", async () => {
    const wt = await createWorktree({ repo, root: join(dir, "wts"), projectName: "p", threadId: "thread654321", title: "Try" });
    writeFileSync(join(wt.path, ".gitignore"), "cache/\n");
    run(wt.path, "add", ".gitignore");
    run(wt.path, "commit", "--quiet", "-m", "ignore");
    mkdirSync(join(wt.path, "cache"));
    writeFileSync(join(wt.path, "cache", "keep"), "x");
    writeFileSync(join(wt.path, "a.txt"), "changed\n");
    mkdirSync(join(wt.path, "newdir"));
    writeFileSync(join(wt.path, "newdir", "f"), "x");
    await gitDiscardAll(wt.path);
    expect((await gitStatus(wt.path)).files).toEqual([]);
    expect(existsSync(join(wt.path, "newdir"))).toBe(false);
    expect(existsSync(join(wt.path, "cache", "keep"))).toBe(true);
    // The project folder is untouched.
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("one\n");
  });
});

describe("compareUrl", () => {
  it("builds the pull request page of common hosts", () => {
    expect(compareUrl("git@github.com:me/app.git", "main", "yume/fix-1")).toBe("https://github.com/me/app/compare/main...yume/fix-1?expand=1");
    expect(compareUrl("https://user:secret@github.com/me/app.git", "main", "b")).toBe("https://github.com/me/app/compare/main...b?expand=1");
    expect(compareUrl("ssh://git@gitlab.com/g/sub/app.git", "dev", "yume/x")).toBe(
      "https://gitlab.com/g/sub/app/-/merge_requests/new?merge_request[source_branch]=yume%2Fx&merge_request[target_branch]=dev",
    );
    expect(compareUrl("git@bitbucket.org:t/r.git", "main", "b")).toBe("https://bitbucket.org/t/r/pull-requests/new?source=b&dest=main");
    expect(compareUrl("/srv/git/app.git", "main", "b")).toBe(null);
    expect(compareUrl("file:///srv/git/app.git", "main", "b")).toBe(null);
  });
});
