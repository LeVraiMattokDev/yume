import { redPng, bluePng } from "./fixtures/images.ts";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HELD_MS, holdFolder } from "./fixtures/hold.ts";
import { branchAhead, changesSince, committedDiff, committedFiles, compareUrl, createWorktree, folderOpeningOf, git, gitCommit, gitDiff, gitDiffBetween, gitDiscard, gitDiscardAll, gitMerge, gitStatus, hasWorktree, lockReason, openingOf, ownWorktree, removeWorktree, restoreWorktree, saveWorktree } from "../src/git.ts";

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
  // A git just stopped may hold its folder a moment longer. On Windows `rmSync` does not try again.
  afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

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

  it("undoes a rename on both sides, in a folder that has the old name or to another case too", async () => {
    for (const to of ["moved.txt", "A.txt", "a.txt/a.txt"]) {
      renameSync(join(repo, "a.txt"), join(repo, "tmp"));
      mkdirSync(dirname(join(repo, to)), { recursive: true });
      renameSync(join(repo, "tmp"), join(repo, to));
      run(repo, "rm", "--quiet", "--cached", "a.txt");
      run(repo, "add", to);
      expect((await gitStatus(repo)).files).toMatchObject([{ path: to, oldPath: "a.txt" }]);
      await gitDiscard(repo, to);
      expect(run(repo, "status", "--porcelain")).toBe("");
      expect(readdirSync(repo).sort()).toEqual([".git", "a.txt", "b.txt", "sub"]);
      expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("one\n");
    }
  });

  it("does not undo a rename or a removal over what took the old name since", async () => {
    const write = (path: string) => {
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), "new work\n");
    };
    const refused = async (path: string, taken: string) => {
      const before = run(repo, "status", "--porcelain", "--ignored");
      await expect(gitDiscard(repo, path)).rejects.toThrow(`${taken} is now where this file was`);
      expect(run(repo, "status", "--porcelain", "--ignored")).toBe(before);
      expect(readFileSync(join(repo, taken), "utf8")).toBe("new work\n");
    };
    const reset = () => {
      for (const path of ["a.txt", "sub"]) rmSync(join(repo, path), { recursive: true, force: true });
      run(repo, "reset", "--quiet", "--hard");
    };
    // Ignored or not, a file or a folder.
    for (const ignored of ["", "a.txt\n"]) {
      writeFileSync(join(repo, ".git", "info", "exclude"), ignored);
      for (const taken of ["a.txt", "a.txt/deep/new.txt"]) {
        run(repo, "mv", "a.txt", "moved.txt");
        write(taken);
        await refused("moved.txt", taken);
        expect(readFileSync(join(repo, "moved.txt"), "utf8")).toBe("one\n");
        reset();
      }
    }
    writeFileSync(join(repo, ".git", "info", "exclude"), "");
    // A file that has the name of its folder.
    run(repo, "mv", "sub/c.txt", "moved.txt");
    rmSync(join(repo, "sub"), { recursive: true, force: true });
    write("sub");
    await refused("moved.txt", "sub");
    reset();
    // A removed file, whose name a folder took.
    rmSync(join(repo, "a.txt"));
    write("a.txt/new.txt");
    await refused("a.txt", "a.txt/new.txt");
  });

  it("does not restore a file removed with git over one made again under its name", async () => {
    run(repo, "rm", "--quiet", "a.txt");
    writeFileSync(join(repo, "a.txt"), "new work\n");
    const index = run(repo, "ls-files", "--stage");
    for (const [ignored, files] of [["", ["D  a.txt", "?? a.txt"]], ["a.txt\n", ["D  a.txt"]]] as const) {
      writeFileSync(join(repo, ".git", "info", "exclude"), ignored);
      expect(run(repo, "status", "--porcelain").split("\n")).toEqual(files);
      await expect(gitDiscard(repo, "a.txt")).rejects.toThrow("a.txt is now where this file was");
      expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("new work\n");
      expect(run(repo, "ls-files", "--stage")).toBe(index);
    }
    rmSync(join(repo, "a.txt"));
    await gitDiscard(repo, "a.txt");
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("one\n");
    expect(run(repo, "status", "--porcelain")).toBe("");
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
    const release = await holdFolder(worktree.path);
    const removed = await removeWorktree(repo, worktree);
    await release();
    writeFileSync(join(worktree.path, "in-use.log"), "x");
    expect(await hasWorktree(worktree)).toBe(false);
    await restoreWorktree(repo, removed);
    expect(await hasWorktree(worktree)).toBe(true);
    const [kept, aside] = readdirSync(join(dir, "worktrees", "p")).sort();
    expect(kept).toBe("work-abcdef");
    expect(existsSync(join(dir, "worktrees", "p", aside!, "in-use.log"))).toBe(true);
  }, HELD_MS);

  it("restores no worktree over a folder made since, unless it is empty", async () => {
    const worktree = await createWorktree({ repo, root: join(dir, "worktrees"), projectName: "p", threadId: "thr_abcdef", title: "work" });
    const removed = await removeWorktree(repo, worktree);
    mkdirSync(worktree.path);
    writeFileSync(join(worktree.path, "mine.txt"), "mine\n");
    await expect(restoreWorktree(repo, removed)).rejects.toThrow(/Something else is now where the worktree of this thread was/);
    expect(readdirSync(join(dir, "worktrees", "p"))).toEqual(["work-abcdef"]);
    expect(readdirSync(worktree.path)).toEqual(["mine.txt"]);
    rmSync(join(worktree.path, "mine.txt"));
    expect((await restoreWorktree(repo, removed)).aside).toBeUndefined();
    expect(await hasWorktree(worktree)).toBe(true);
  });

  it("restores a worktree that Yume was stopped in the middle of making", async () => {
    const worktree = await createWorktree({ repo, root: join(dir, "worktrees"), projectName: "p", threadId: "thr_abcdef", title: "work" });
    const { path } = worktree;
    const inGit = (name: string) => join(repo, ".git", "worktrees", "work-abcdef", name);
    // Before its files were all written: it has no index.
    run(repo, "worktree", "lock", "--reason", lockReason(worktree), path);
    rmSync(inGit("index"));
    rmSync(join(path, "b.txt"));
    await restoreWorktree(repo, worktree);
    expect(run(path, "status", "--porcelain")).toBe("");
    expect(existsSync(inGit("locked"))).toBe(false);

    // Once they were, before its mark: nothing is written again.
    run(repo, "worktree", "lock", "--reason", lockReason(worktree), path);
    rmSync(inGit("yume"));
    writeFileSync(join(path, "b.txt"), "edited\n");
    await restoreWorktree(repo, worktree);
    expect(await ownWorktree(repo, worktree)).not.toBeNull();
    expect(run(path, "status", "--porcelain")).toBe("M b.txt");
    expect(existsSync(inGit("locked"))).toBe(false);
  });

  it("says in the lock of a worktree that Yume is making it", async () => {
    const seen = join(dir, "seen").replaceAll("\\", "/");
    // Runs while git writes the files.
    run(repo, "config", "filter.spy.smudge", `cat "$GIT_DIR/locked" > '${seen}'; cat`);
    writeFileSync(join(repo, ".git", "info", "attributes"), "a.txt filter=spy\n");
    const worktree = await createWorktree({ repo, root: join(dir, "worktrees"), projectName: "p", threadId: "thr_abcdef", title: "work" });
    expect(readFileSync(seen, "utf8").trim()).toBe(lockReason(worktree));
    const removed = await removeWorktree(repo, worktree);
    rmSync(seen);
    await restoreWorktree(repo, removed);
    expect(readFileSync(seen, "utf8").trim()).toBe(lockReason(worktree));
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
    const { files, prefix } = await gitStatus(sub);
    expect(prefix).toBe("sub/");
    // Same files as the actions take: a.txt is not the thread's.
    expect(files.map((f) => [f.path, f.additions])).toEqual([["sub/c.txt", 1], ["sub/new.txt", 3]]);
    expect((await gitDiff(sub, "sub/c.txt")).diff).toContain("+changed");
    expect((await gitDiff(sub, "sub/new.txt")).diff).toContain("+3");
    expect((await gitCommit(sub, "sub work", files.map((f) => f.path))).files).toBe(2);
  });

  it("reports a failed diff instead of returning an empty preview", async () => {
    await expect(gitDiff(repo, "a.txt", { since: "missing-ref" })).rejects.toThrow(/missing-ref/);
  });

  it("shows what changed in a renamed file, not a new one", async () => {
    writeFileSync(join(repo, "long.txt"), "1\n2\n3\n4\n");
    await gitCommit(repo, "long");
    run(repo, "mv", "long.txt", "sub/moved.txt");
    writeFileSync(join(repo, "sub", "moved.txt"), "1\n2\n3\nfour\n");
    const [file] = (await gitStatus(repo)).files;
    expect(file).toMatchObject({ path: "sub/moved.txt", oldPath: "long.txt", status: "renamed", additions: 1, deletions: 1 });
    const only = /rename from long\.txt[^]*\n 3\n-4\n\+four\n$/;
    expect((await gitDiff(repo, "sub/moved.txt", { oldPath: "long.txt" })).diff).toMatch(only);
    // A thread of the subfolder does not see where it comes from.
    expect((await gitDiff(join(repo, "sub"), "sub/moved.txt", { oldPath: "long.txt" })).diff).toContain("+1\n+2");
    await gitCommit(repo, "move");
    expect((await gitDiffBetween(repo, "sub/moved.txt", "HEAD^", "HEAD", { oldPath: "long.txt" })).diff).toMatch(only);
  });

  it("gives both versions of an image, committed or not", async () => {
    const url = (bytes: Buffer) => `data:image/png;base64,${bytes.toString("base64")}`;
    const file = join(repo, "a.png");
    const read = async () => (await gitDiff(repo, "a.png", { images: true })).images;
    writeFileSync(file, redPng);
    expect(await read()).toEqual({ after: url(redPng) });
    await gitCommit(repo, "image");
    writeFileSync(file, bluePng);
    expect(await read()).toEqual({ before: url(redPng), after: url(bluePng) });
    expect((await gitDiff(repo, "a.png")).images).toBeUndefined();
    await gitCommit(repo, "other image");
    expect((await gitDiffBetween(repo, "a.png", "HEAD^", "HEAD", { images: true })).images).toEqual({ before: url(redPng), after: url(bluePng) });
    rmSync(file);
    expect(await read()).toEqual({ before: url(bluePng) });
  });

  it("sniffs each committed version independently of the image extension", async () => {
    const path = "v6f.jpg";
    const file = join(repo, path);
    writeFileSync(file, redPng);
    await gitCommit(repo, "Add mislabeled PNG");
    writeFileSync(file, Buffer.from("\0not an image"));
    await gitCommit(repo, "Replace image with binary data");
    const patch = await gitDiffBetween(repo, path, "HEAD^", "HEAD", { images: true });
    expect(patch.images).toEqual({ before: `data:image/png;base64,${redPng.toString("base64")}`, after: undefined });
  });

  it("limits diffs from the worktree and commits to complete UTF-8 lines", async () => {
    const text = "\u00e9".repeat(413) + "\n";
    const path = "large.txt";
    writeFileSync(join(repo, path), text.repeat(1200) + "end of diff\n");
    const untracked = await gitDiff(repo, path);
    run(repo, "add", path);
    const staged = await gitDiff(repo, path);
    run(repo, "commit", "--quiet", "-m", "large diff");
    const committed = await gitDiffBetween(repo, path, "HEAD^", "HEAD");

    for (const result of [untracked, staged, committed]) {
      expect(result).toMatchObject({ path, binary: false, truncated: true });
      const added = result.diff.split("\n").filter((line) => line.startsWith("+\u00e9"));
      expect(added.length).toBeGreaterThan(400);
      expect(new Set(added)).toEqual(new Set([`+${text.trimEnd()}`]));
      expect(result.diff.endsWith("\n")).toBe(true);
      expect(Buffer.byteLength(result.diff)).toBeLessThanOrEqual(400_000);
      expect(result.diff).not.toContain("end of diff");
    }
  });

  it("commits more files than a command line can hold", async () => {
    const folder = "a-folder-with-a-rather-long-name-like-generated-code-often-has";
    mkdirSync(join(repo, folder));
    for (let i = 0; i < 600; i++) writeFileSync(join(repo, folder, `file-${i}.txt`), "x\n");
    const { files } = await gitStatus(repo);
    expect((await gitCommit(repo, "many files", files.map((f) => f.path))).files).toBe(600);
    expect((await gitStatus(repo)).files).toEqual([]);
  });

  it("commits what an agent moved and removed with git, alone or with the rest", async () => {
    run(repo, "mv", "a.txt", "moved.txt");
    run(repo, "rm", "--quiet", "b.txt");
    expect((await gitCommit(repo, "move", ["moved.txt"])).files).toBe(1);
    expect(run(repo, "show", "--no-renames", "--name-status", "--format=", "HEAD").split("\n")).toEqual(["D\ta.txt", "A\tmoved.txt"]);
    writeFileSync(join(repo, "new.txt"), "new\n");
    expect((await gitCommit(repo, "the rest")).files).toBe(2);
    expect(run(repo, "ls-tree", "--name-only", "HEAD").split("\n")).toEqual(["moved.txt", "new.txt", "sub"]);
    expect(run(repo, "status", "--porcelain")).toBe("");
  });

  it("leaves staged the removal of a file that came from outside the thread's folder", async () => {
    const sub = join(repo, "sub");
    const changes = () => run(repo, "show", "--no-renames", "--name-status", "--format=", "HEAD").split("\n");
    // Picked or with the rest, and whatever took the old name since.
    for (const paths of [["sub/moved.txt"], undefined]) {
      for (const taken of [false, true]) {
        run(repo, "mv", "a.txt", "sub/moved.txt");
        if (taken) writeFileSync(join(repo, "a.txt"), "not picked\n");
        expect((await gitCommit(sub, "move", paths)).files).toBe(1);
        expect(changes()).toEqual(["A\tsub/moved.txt"]);
        expect(run(repo, "status", "--porcelain").split("\n")).toEqual(taken ? ["D  a.txt", "?? a.txt"] : ["D  a.txt"]);
        if (taken) expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("not picked\n");
        run(repo, "reset", "--quiet", "--hard", "HEAD^");
      }
    }
    // Within the folder, both sides go.
    run(repo, "mv", "sub/c.txt", "sub/moved.txt");
    await gitCommit(sub, "move", ["sub/moved.txt"]);
    expect(changes()).toEqual(["D\tsub/c.txt", "A\tsub/moved.txt"]);
    expect(run(repo, "status", "--porcelain")).toBe("");
  });

  it("leaves out a new file that took the name of one that moved, unless it is picked", async () => {
    const committed = (path: string) => run(repo, "show", `HEAD:${path}`);
    const reuse = () => {
      run(repo, "mv", "a.txt", "moved.txt");
      writeFileSync(join(repo, "a.txt"), "not picked\n");
    };
    reuse();
    expect((await gitStatus(repo)).files.map((f) => [f.path, f.oldPath, f.status])).toEqual([["moved.txt", "a.txt", "renamed"], ["a.txt", undefined, "untracked"]]);
    expect((await gitCommit(repo, "move", ["moved.txt"])).files).toBe(1);
    expect(run(repo, "ls-tree", "--name-only", "HEAD").split("\n")).toEqual(["b.txt", "moved.txt", "sub"]);
    expect(committed("moved.txt")).toBe("one");
    expect(run(repo, "status", "--porcelain")).toBe("?? a.txt");

    // The same while something else is staged, which stays so.
    run(repo, "reset", "--quiet", "--hard", "HEAD^");
    reuse();
    writeFileSync(join(repo, "b.txt"), "staged\n");
    run(repo, "add", "b.txt");
    expect((await gitCommit(repo, "move", ["moved.txt"])).files).toBe(1);
    expect(run(repo, "show", "--no-renames", "--name-status", "--format=", "HEAD").split("\n")).toEqual(["D\ta.txt", "A\tmoved.txt"]);
    expect(run(repo, "status", "--porcelain").split("\n")).toEqual(["M  b.txt", "?? a.txt"]);
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("not picked\n");

    run(repo, "reset", "--quiet", "--hard", "HEAD^");
    reuse();
    expect((await gitCommit(repo, "both", ["moved.txt", "a.txt"])).files).toBe(2);
    expect([committed("a.txt"), committed("moved.txt")]).toEqual(["not picked", "one"]);
    expect(run(repo, "status", "--porcelain")).toBe("");
  });

  it("commits a picked clone along with a move whose old name was taken, while something else is staged", async () => {
    run(repo, "clone", "--quiet", ".", "clone");
    run(repo, "mv", "a.txt", "moved.txt");
    writeFileSync(join(repo, "a.txt"), "not picked\n");
    writeFileSync(join(repo, "b.txt"), "staged\n");
    run(repo, "add", "b.txt");
    expect((await gitStatus(repo)).files.map((f) => f.path)).toContain("clone/");
    expect((await gitCommit(repo, "move", ["moved.txt", "clone/"])).files).toBe(2);
    expect(run(repo, "show", "--no-renames", "--name-status", "--format=", "HEAD").split("\n")).toEqual(["D\ta.txt", "A\tclone", "A\tmoved.txt"]);
    expect(run(repo, "status", "--porcelain").split("\n")).toEqual(["M  b.txt", "?? a.txt"]);
  });

  it("never takes an ignored file that has the old name of a picked one", async () => {
    writeFileSync(join(repo, ".gitignore"), "a.txt\n");
    run(repo, "add", ".gitignore");
    run(repo, "commit", "--quiet", "-m", "ignore");
    run(repo, "mv", "a.txt", "example.txt");
    writeFileSync(join(repo, "a.txt"), "secret\n");
    writeFileSync(join(repo, "b.txt"), "staged\n");
    run(repo, "add", "b.txt");
    await gitCommit(repo, "example", ["example.txt"]);
    expect(run(repo, "show", "--no-renames", "--name-status", "--format=", "HEAD").split("\n")).toEqual(["D\ta.txt", "A\texample.txt"]);
  });

  it("does not track again a file taken out with git rm --cached", async () => {
    const changes = () => run(repo, "show", "--no-renames", "--name-status", "--format=", "HEAD").split("\n");
    // Picked, or with everything; alone, or while something else is staged, which stays so.
    for (const paths of [["a.txt"], undefined]) {
      for (const partial of paths ? [false, true] : [false]) {
        run(repo, "rm", "--quiet", "--cached", "a.txt");
        writeFileSync(join(repo, "a.txt"), "edited since\n");
        if (partial) {
          writeFileSync(join(repo, "b.txt"), "staged\n");
          run(repo, "add", "b.txt");
        }
        expect((await gitStatus(repo)).files.filter((f) => f.path === "a.txt")).toEqual([
          { path: "a.txt", status: "deleted", staged: true, additions: 0, deletions: 1 },
        ]);
        const patch = await gitDiff(repo, "a.txt");
        expect(patch.diff).toContain("-one");
        expect(patch.diff).not.toContain("edited since");
        expect((await gitCommit(repo, "untrack", paths)).files).toBe(1);
        expect(changes()).toEqual(["D\ta.txt"]);
        expect(run(repo, "status", "--porcelain").split("\n")).toEqual([...(partial ? ["M  b.txt"] : []), "?? a.txt"]);
        expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("edited since\n");
        run(repo, "reset", "--quiet", "--hard", "HEAD^");
      }
    }
    // Once its removal is committed, it is a new file like any other.
    run(repo, "rm", "--quiet", "--cached", "a.txt");
    await gitCommit(repo, "untrack", ["a.txt"]);
    await gitCommit(repo, "again", ["a.txt"]);
    expect(changes()).toEqual(["A\ta.txt"]);
  });

  it("saves the content of such a file before its worktree goes", async () => {
    const worktree = await createWorktree({ repo, root: join(dir, "wts"), projectName: "p", threadId: "thread123456", title: "Fix it" });
    run(worktree.path, "rm", "--quiet", "--cached", "a.txt");
    writeFileSync(join(worktree.path, "a.txt"), "edited since\n");
    await saveWorktree(worktree, "saved");
    expect(run(worktree.path, "status", "--porcelain")).toBe("");
    expect(run(repo, "show", `${worktree.branch}:a.txt`)).toBe("edited since");
  });

  it("saves without a commit when such a file is still as it was committed", async () => {
    const worktree = await createWorktree({ repo, root: join(dir, "wts"), projectName: "p", threadId: "thread123456", title: "Fix it" });
    const head = run(repo, "rev-parse", "HEAD");
    run(worktree.path, "rm", "--quiet", "--cached", "a.txt");
    await saveWorktree(worktree, "saved");
    expect(run(worktree.path, "status", "--porcelain")).toBe("");
    expect(run(repo, "rev-parse", worktree.branch)).toBe(head);
  });

  it("commits a file that is gone without the new folder that has its name", async () => {
    const changes = () => run(repo, "show", "--no-renames", "--name-status", "--format=", "HEAD").split("\n");
    const undo = () => run(repo, "reset", "--quiet", "--hard", "HEAD^");
    const replace = () => {
      rmSync(join(repo, "a.txt"), { recursive: true });
      mkdirSync(join(repo, "a.txt"));
      writeFileSync(join(repo, "a.txt", "new.txt"), "not picked\n");
    };
    replace();
    expect((await gitStatus(repo)).files.map((f) => [f.path, f.status])).toEqual([["a.txt", "deleted"], ["a.txt/new.txt", "untracked"]]);
    expect((await gitCommit(repo, "gone", ["a.txt"])).files).toBe(1);
    expect(changes()).toEqual(["D\ta.txt"]);
    expect(run(repo, "status", "--porcelain")).toBe("?? a.txt/");

    // The same while something else is staged, which stays so, and once the removal is staged too.
    for (const removed of [false, true]) {
      rmSync(join(repo, "a.txt"), { recursive: true });
      undo();
      replace();
      if (removed) run(repo, "rm", "--quiet", "--cached", "a.txt");
      writeFileSync(join(repo, "b.txt"), "staged\n");
      run(repo, "add", "b.txt");
      await gitCommit(repo, "gone", ["a.txt"]);
      expect(changes()).toEqual(["D\ta.txt"]);
      expect(run(repo, "status", "--porcelain").split("\n")).toEqual(["M  b.txt", "?? a.txt/"]);
    }

    rmSync(join(repo, "a.txt"), { recursive: true });
    undo();
    replace();
    expect((await gitCommit(repo, "both", ["a.txt", "a.txt/new.txt"])).files).toBe(2);
    expect(changes()).toEqual(["D\ta.txt", "A\ta.txt/new.txt"]);

    // And the other way round: a folder that became a file.
    rmSync(join(repo, "sub"), { recursive: true });
    writeFileSync(join(repo, "sub"), "not picked\n");
    await gitCommit(repo, "folder", ["sub/c.txt"]);
    expect(changes()).toEqual(["D\tsub/c.txt"]);
    expect(run(repo, "status", "--porcelain")).toBe("?? sub");
  });

  it("leaves the source of a copy alone", async () => {
    run(repo, "config", "status.renames", "copies");
    const copy = () => {
      writeFileSync(join(repo, "copy.txt"), "one\n");
      writeFileSync(join(repo, "a.txt"), "one\nmore\n");
      run(repo, "add", ".");
    };
    copy();
    expect(run(repo, "status", "--porcelain")).toContain("C  a.txt -> copy.txt");
    await gitDiscard(repo, "copy.txt");
    expect(run(repo, "status", "--porcelain")).toBe("M  a.txt");
    copy();
    await gitCommit(repo, "copy", ["copy.txt"]);
    expect(run(repo, "show", "--no-renames", "--name-status", "--format=", "HEAD")).toBe("A\tcopy.txt");
    expect(run(repo, "status", "--porcelain")).toBe("M  a.txt");
  });

  it("commits a deleted file again after a commit that failed", async () => {
    rmSync(join(repo, "a.txt"));
    writeFileSync(join(repo, "b.txt"), "changed\n");
    run(repo, "config", "commit.gpgsign", "true");
    // The user's default may be SSH signing, which ignores gpg.program.
    run(repo, "config", "gpg.format", "openpgp");
    run(repo, "config", "gpg.openpgp.program", "no-such-program");
    await expect(gitCommit(repo, "x", ["a.txt"])).rejects.toThrow();
    run(repo, "config", "commit.gpgsign", "false");
    expect((await gitCommit(repo, "x", ["a.txt"])).files).toBe(1);
    expect(run(repo, "show", "--name-status", "--format=", "HEAD")).toBe("D\ta.txt");
  });

  it("keeps the staged copy of a new file deleted on disk, including in a partial commit", async () => {
    for (const path of ["a.txt", "gone.txt", "gone-too.txt"]) writeFileSync(join(repo, path), "staged\n");
    run(repo, "add", ".");
    for (const path of ["gone.txt", "gone-too.txt"]) rmSync(join(repo, path));
    writeFileSync(join(repo, "b.txt"), "changed\n");
    expect((await gitDiff(repo, "gone.txt")).diff).toContain("+staged");
    await gitCommit(repo, "b and the staged file", ["b.txt", "gone.txt"]);
    expect(run(repo, "show", "--name-status", "--format=", "HEAD")).toBe("M\tb.txt\nA\tgone.txt");
    expect(run(repo, "show", ":gone-too.txt")).toBe("staged");
    expect(existsSync(join(repo, "gone.txt"))).toBe(false);
    expect((await gitStatus(repo)).files.map((f) => [f.path, f.status])).toEqual([["a.txt", "modified"], ["gone-too.txt", "added"], ["gone.txt", "deleted"]]);
  });

  it("commits a rename that only changes the case, and the end of a merge", async () => {
    run(repo, "mv", "a.txt", "A.txt");
    expect((await gitCommit(repo, "rename")).files).toBe(1);
    expect(run(repo, "ls-tree", "--name-only", "HEAD").split("\n")).toEqual(["A.txt", "b.txt", "sub"]);

    run(repo, "checkout", "--quiet", "-b", "other");
    writeFileSync(join(repo, "b.txt"), "other\n");
    run(repo, "commit", "--quiet", "-am", "other");
    run(repo, "checkout", "--quiet", "main");
    writeFileSync(join(repo, "b.txt"), "main\n");
    run(repo, "commit", "--quiet", "-am", "main");
    // While something else is staged too, which stays so.
    run(repo, "mv", "sub/c.txt", "sub/C.txt");
    writeFileSync(join(repo, "b.txt"), "staged\n");
    run(repo, "add", "b.txt");
    expect((await gitCommit(repo, "rename again", ["sub/C.txt"])).files).toBe(1);
    expect(run(repo, "ls-tree", "--name-only", "HEAD", "sub/")).toBe("sub/C.txt");
    expect(run(repo, "status", "--porcelain")).toBe("M  b.txt");
    run(repo, "reset", "--quiet", "--hard");
    expect(() => run(repo, "merge", "other")).toThrow();
    await expect(gitCommit(repo, "too soon")).rejects.toThrow(/conflicts/);
    writeFileSync(join(repo, "b.txt"), "both\n");
    run(repo, "add", "b.txt");
    await gitCommit(repo, "merged");
    expect(run(repo, "log", "-1", "--format=%s %p").split(" ")).toHaveLength(3);
  });

  it("reports when a git command times out", async () => {
    const start = Date.now();
    await expect(git(repo, ["-c", "alias.wait=!sleep 20", "wait"], { timeoutMs: 1000 })).rejects.toThrow(/did not answer in 1 s/);
    expect(Date.now() - start).toBeLessThan(10_000);
  });

  it("takes away the lock of a git command that times out", async () => {
    writeFileSync(join(repo, ".git", "info", "attributes"), "a.txt filter=slow\n");
    run(repo, "config", "filter.slow.clean", "sleep 20 && cat");
    writeFileSync(join(repo, "a.txt"), "changed\n");
    await expect(git(repo, ["add", "a.txt"], { timeoutMs: 500 })).rejects.toThrow(/git add did not answer/);
    run(repo, "config", "filter.slow.clean", "cat");
    expect((await gitCommit(repo, "x")).files).toBe(1);
  });

  it("says which lock to delete when a git was cut short", async () => {
    writeFileSync(join(repo, ".git", "index.lock"), "");
    writeFileSync(join(repo, "a.txt"), "changed\n");
    await expect(gitCommit(repo, "x")).rejects.toThrow(/none is running, delete .*index\.lock/);
  });

  it.skipIf(process.platform === "win32")("stops a descendant when a git command times out", async () => {
    await expect(git(repo, ["-c", 'alias.wait=!sleep 20 & echo "$!" > child.pid; wait', "wait"], { timeoutMs: 1000 })).rejects.toThrow(/did not answer/);
    const pid = Number(readFileSync(join(repo, "child.pid"), "utf8"));
    expect(pid).toBeGreaterThan(1);
    const running = () => {
      try {
        // An orphan can briefly remain in the process table after it has stopped.
        return !execFileSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).trim().startsWith("Z");
      } catch (error) {
        if ((error as { status?: number }).status !== 1) throw error;
        return false;
      }
    };
    try {
      await expect.poll(running).toBe(false);
    } finally {
      if (running()) process.kill(pid, "SIGKILL");
    }
  });

  it("tells why git refuses a repository", async () => {
    // Git's own switch to act as if the folder were another user's, without the settings of a computer that trusts every folder.
    writeFileSync(join(dir, "gitconfig"), "");
    const env = { GIT_TEST_ASSUME_DIFFERENT_OWNER: "1", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(dir, "gitconfig") };
    const before = { ...process.env };
    Object.assign(process.env, env);
    try {
      expect(await gitStatus(repo)).toMatchObject({ isRepo: false, refusal: expect.stringContaining("dubious ownership") });
      await expect(gitCommit(repo, "x")).rejects.toThrow(/dubious ownership/);
      expect(await gitStatus(dir)).toMatchObject({ isRepo: false, refusal: null });
    } finally {
      for (const name of Object.keys(env)) {
        if (before[name] === undefined) delete process.env[name];
        else process.env[name] = before[name];
      }
    }
  });

  describe.runIf(process.platform === "win32")("on Windows", () => {
    it("never discards files reached through a junction", async () => {
      const outside = join(dir, "outside");
      mkdirSync(outside);
      const sentinel = join(outside, "aux.txt");
      writeFileSync(sentinel, "outside contents\n");
      symlinkSync(outside, join(repo, "linked"), "junction");
      expect(run(repo, "ls-files", "--others", "--exclude-standard")).toContain("linked/aux.txt");
      writeFileSync(join(repo, "a.txt"), "changed\n");

      await gitDiscardAll(repo);

      expect(readFileSync(sentinel, "utf8")).toBe("outside contents\n");
      expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("one\n");
    });

    it("works around the files git cannot read, which `> nul` leaves in Git Bash", async () => {
      const wt = await createWorktree({ repo, root: join(dir, "wts"), projectName: "aux", threadId: "thread123456", title: "Try" });
      writeFileSync(join(wt.path, "nul"), "");
      writeFileSync(join(wt.path, "aux.c"), "x");
      expect((await gitStatus(wt.path)).files).toEqual([]);
      writeFileSync(join(wt.path, "a.txt"), "changed\n");
      expect((await gitCommit(wt.path, "work")).files).toBe(1);
      expect((await gitMerge(repo, wt)).commits).toBe(1);

      await gitDiscardAll(wt.path);
      expect(readdirSync(wt.path).sort()).toEqual([".git", "a.txt", "b.txt", "sub"]);
      writeFileSync(join(wt.path, "nul"), "");
      await removeWorktree(repo, wt);
      expect(existsSync(wt.path)).toBe(false);
    });

    it("leaves the project as it was when a merge meets a file in use", async () => {
      const wt = await createWorktree({ repo, root: join(dir, "wts"), projectName: "p", threadId: "thread123456", title: "Try" });
      for (const path of ["0-new.txt", "a.txt", "b.txt"]) writeFileSync(join(wt.path, path), "from thread\n");
      await gitCommit(wt.path, "work");
      const lock = spawn("powershell.exe", ["-NoProfile", "-Command", `$f = [IO.File]::Open('${join(repo, "b.txt")}', 'Open', 'Read', 'Read'); 'locked'; [Console]::In.ReadLine()`]);
      await new Promise((ok) => lock.stdout.once("data", ok));
      await expect(gitMerge(repo, wt)).rejects.toThrow(/A program has b\.txt open/);
      expect(run(repo, "status", "--porcelain")).toBe("");
      const freed = new Promise((ok) => lock.once("exit", ok));
      lock.stdin.end("\n");
      await freed;
      expect(await gitMerge(repo, wt)).toEqual({ base: "main", commits: 1 });
    });

    it("makes a worktree whose paths are longer than Windows allows", async () => {
      const deep = Array.from({ length: 5 }, (_, i) => `a-folder-with-a-rather-long-name-${i}`).join("/");
      mkdirSync(join(repo, deep), { recursive: true });
      writeFileSync(join(repo, deep, "a.txt"), "deep\n");
      run(repo, "-c", "core.longpaths=true", "add", ".");
      run(repo, "-c", "core.longpaths=true", "commit", "--quiet", "-m", "deep");
      const root = join(dir, "worktrees-in-a-folder-with-a-rather-long-name");
      const wt = await createWorktree({ repo, root, projectName: "p", threadId: "thread123456", title: "A title long enough for a branch" });
      expect(readFileSync(join(wt.path, deep, "a.txt"), "utf8")).toBe("deep\n");
      // Nor does git, run there by an agent, take them for deleted.
      expect(run(wt.path, "status", "--porcelain")).toBe("");
    });

    it("leaves the warnings about line endings out of what went wrong", async () => {
      run(repo, "config", "core.autocrlf", "true");
      run(repo, "config", "commit.gpgsign", "true");
      run(repo, "config", "gpg.format", "openpgp");
      run(repo, "config", "gpg.program", "no-such-program");
      writeFileSync(join(repo, "a.txt"), "changed\n");
      const failure = await gitCommit(repo, "x").catch((err: Error) => err.message);
      expect(failure).toMatch(/failed to write commit object/);
      expect(failure).not.toMatch(/CRLF/);
    });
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

  it("merges nothing while the folder of a worktree without its .git may hide changes", async () => {
    const wt = await createWorktree({ repo, root: join(dir, "wts"), projectName: "p", threadId: "thread123456", title: "Fix it" });
    writeFileSync(join(wt.path, "a.txt"), "from thread\n");
    await gitCommit(wt.path, "thread work");
    writeFileSync(join(wt.path, "b.txt"), "not committed\n");
    const head = run(repo, "rev-parse", "HEAD");
    const dotGit = readFileSync(join(wt.path, ".git"), "utf8");
    // Deleted, or leading nowhere.
    for (const broken of [null, "gitdir: nowhere\n"]) {
      rmSync(join(wt.path, ".git"));
      if (broken) writeFileSync(join(wt.path, ".git"), broken);
      await expect(gitMerge(repo, wt)).rejects.toThrow(/lost its \.git/);
      writeFileSync(join(wt.path, ".git"), dotGit);
    }
    expect(run(repo, "rev-parse", "HEAD")).toBe(head);
    await expect(gitMerge(repo, wt)).rejects.toThrow(/Commit or discard/);

    // Emptied, it hides nothing.
    for (const name of readdirSync(wt.path)) rmSync(join(wt.path, name), { recursive: true });
    expect(await gitMerge(repo, wt)).toEqual({ base: "main", commits: 1 });
  });

  it("merges the branch of a worktree whose removal left files in use", async () => {
    const wt = await createWorktree({ repo, root: join(dir, "wts"), projectName: "p", threadId: "thread123456", title: "Fix it" });
    writeFileSync(join(wt.path, "a.txt"), "from thread\n");
    await gitCommit(wt.path, "thread work");
    const release = await holdFolder(wt.path);
    const removed = await removeWorktree(repo, wt);
    await release();
    writeFileSync(join(wt.path, "in-use.log"), "log\n");
    expect(await gitMerge(repo, removed)).toEqual({ base: "main", commits: 1 });
  }, HELD_MS);

  it("tells what the commits of a worktree changed, until they are merged", async () => {
    const wt = await createWorktree({ repo, root: join(dir, "wts"), projectName: "p", threadId: "thread123456", title: "Fix it" });
    writeFileSync(join(wt.path, "a.txt"), "from thread\n");
    run(wt.path, "mv", "b.txt", "moved.txt");
    await gitCommit(wt.path, "thread work");
    // Neither what the base got since nor what is not committed yet.
    writeFileSync(join(repo, "sub", "c.txt"), "main\n");
    run(repo, "commit", "--quiet", "-am", "main work");
    writeFileSync(join(wt.path, "a.txt"), "again\n");

    expect(await committedFiles(repo, wt)).toMatchObject([
      { path: "a.txt", status: "modified", additions: 1, deletions: 1 },
      { path: "moved.txt", oldPath: "b.txt", status: "renamed" },
    ]);
    expect((await committedDiff(repo, wt, "a.txt")).diff).toContain("-one\n+from thread\n");
    expect((await committedDiff(repo, wt, "moved.txt", { oldPath: "b.txt" })).diff).toContain("rename from b.txt");

    run(wt.path, "checkout", "--quiet", "a.txt");
    await gitMerge(repo, wt);
    expect(await branchAhead(repo, wt)).toBe(0);
    expect(await committedFiles(repo, wt)).toEqual([]);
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

describe("opening a file", () => {
  it("takes the first editor installed", () => {
    expect(openingOf("C:\\a b.ts", true, (name) => name !== "code", "win32")).toEqual({ command: "cursor", args: ["--goto", "C:\\a b.ts"] });
    expect(openingOf("/a.ts", true, () => true, "linux", 12)).toEqual({ command: "code", args: ["--goto", "/a.ts:12"] });
  });

  it("never runs a script when there is no editor", () => {
    const opening = (target: string, isText: boolean, platform: NodeJS.Platform) => {
      const { command, args } = openingOf(target, isText, () => false, platform);
      return [command, ...args].join(" ");
    };
    expect(opening("C:\\a b\\run.bat", true, "win32")).toBe('notepad.exe "C:\\a b\\run.bat"');
    expect(opening("C:\\a b\\setup.exe", false, "win32")).toBe('explorer.exe /select,"C:\\a b\\setup.exe"');
    expect(opening("/a/run.command", true, "darwin")).toBe("open -t /a/run.command");
    expect(opening("/a/app", false, "darwin")).toBe("open -R /a/app");
  });

  it("shows a folder in the file manager of each system", () => {
    const opening = (target: string, platform: NodeJS.Platform) => {
      const { command, args } = folderOpeningOf(target, platform);
      return [command, ...args].join(" ");
    };
    expect(opening("C:\\a b", "win32")).toBe('explorer.exe "C:\\a b"');
    expect(opening("/a b", "darwin")).toBe("open /a b");
    expect(opening("/a b", "linux")).toBe("xdg-open /a b");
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
