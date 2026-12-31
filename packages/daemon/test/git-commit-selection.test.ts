import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { gitCommit, gitDiff, gitStatus } from "../src/git.ts";

describe("selected Git changes", () => {
  let repo: string;
  const run = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const write = (name: string, value: string) => writeFileSync(join(repo, name), value + "\n");
  const state = () => ({ head: run("rev-parse", "HEAD"), index: readFileSync(join(repo, ".git", "index")) });
  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "yume-selection-"));
    run("init", "-q", "-b", "main");
    run("config", "user.name", "Test");
    run("config", "user.email", "test@example.com");
    run("config", "commit.gpgsign", "false");
    run("config", "core.autocrlf", "false");
    write("other", "original");
  });
  afterEach(() => rmSync(repo, { recursive: true, force: true }));

  it("still checks a same-size edit made in the index timestamp tick", async () => {
    run("config", "core.trustctime", "false");
    run("config", "core.checkStat", "minimal");
    const time = 1700000000;
    const edit = (value: string) => {
      write("a", value);
      utimesSync(join(repo, "a"), time, time);
    };
    edit("one");
    run("add", "-A");
    run("commit", "-qm", "Initial");
    utimesSync(join(repo, ".git", "index"), time, time);
    edit("two");
    expect((await gitStatus(repo)).files.map((f) => f.path)).toEqual(["a"]);
    await gitCommit(repo, "Second", ["a"]);
    expect(run("show", "HEAD:a")).toBe("two");
  });

  it("uses the staged bytes for an image and refuses to discard either copy when saving a worktree", async () => {
    const file = join(repo, "image.png");
    const original = Buffer.from([0, 1, 2]);
    const staged = Buffer.from([0, 3, 4]);
    writeFileSync(file, original);
    run("add", "-A");
    run("commit", "-qm", "Initial");
    writeFileSync(file, staged);
    run("add", "image.png");
    writeFileSync(file, original);
    const before = state();
    expect((await gitDiff(repo, "image.png", { images: true })).images).toEqual({
      before: `data:image/png;base64,${original.toString("base64")}`,
      after: `data:image/png;base64,${staged.toString("base64")}`,
    });
    await expect(gitCommit(repo, "Save everything", undefined, { everything: true })).rejects.toThrow(/only in the index/);
    expect(state()).toEqual(before);
    expect(readFileSync(file)).toEqual(original);
  });

  it("can pick a staged file deleted from disk for the very first commit", async () => {
    write("new", "staged");
    run("add", "-A");
    rmSync(join(repo, "new"));
    expect((await gitDiff(repo, "new")).diff).toContain("+staged");
    expect(await gitCommit(repo, "Initial", ["new"])).toMatchObject({ files: 1 });
    expect(run("show", "HEAD:new")).toBe("staged");
    expect(existsSync(join(repo, "new"))).toBe(false);
    expect(run("diff", "--cached", "--name-only")).toBe("other");
  });

  it.each(["alone", "partial"])("shows and commits a staged edit when the disk has returned to HEAD (%s)", async (kind) => {
    write("edit", "initial");
    run("add", "-A");
    run("commit", "-qm", "Initial");
    write("edit", "staged");
    run("add", "edit");
    write("edit", "initial");
    if (kind === "partial") {
      write("other", "unrelated");
      run("add", "other");
    }
    const before = state();
    expect((await gitStatus(repo)).files).toContainEqual({ path: "edit", staged: true, status: "modified", additions: 1, deletions: 1 });
    const patch = await gitDiff(repo, "edit");
    expect(patch.diff).toContain("-initial\n+staged");
    expect(patch.beforeCommit).toBe(before.head);
    expect(state()).toEqual(before);
    expect(await gitCommit(repo, "Use the staged version", ["edit"])).toMatchObject({ files: 1 });
    expect(run("show", "HEAD:edit")).toBe("staged");
    expect(readFileSync(join(repo, "edit"), "utf8")).toBe("initial\n");
    expect(run("diff", "--cached", "--name-only")).toBe(kind === "partial" ? "other" : "");
    expect((await gitDiff(repo, "edit")).diff).toContain("-staged\n+initial");
  });

  it("counts net edits only when the file changed on both sides of the index", async () => {
    run("add", "-A");
    run("commit", "-qm", "Initial");
    write("other", "staged");
    run("add", "other");
    write("other", "working copy");
    expect((await gitStatus(repo)).files).toMatchObject([{ path: "other", staged: false, additions: 1, deletions: 1 }]);
    expect((await gitDiff(repo, "other")).diff).toContain("-original\n+working copy");
    await gitCommit(repo, "Working copy");
    expect(run("show", "HEAD:other")).toBe("working copy");
  });

  it.each(["hook", "signature"])("keeps the original index byte for byte when the %s rejects a partial commit", async (failure) => {
    write("edit", "initial");
    write("gone", "removed");
    run("add", "-A");
    run("commit", "-qm", "Initial");
    write("other", "unrelated");
    write("edit", "staged");
    run("add", "edit", "other");
    write("edit", "working copy");
    rmSync(join(repo, "gone"));
    if (failure === "hook") {
      run("config", "core.hooksPath", ".git/hooks");
      writeFileSync(join(repo, ".git", "hooks", "pre-commit"), "#!/bin/sh\necho 'Commit rejected by test hook' >&2\nexit 1\n", { mode: 0o755 });
    } else {
      run("config", "commit.gpgsign", "true");
      run("config", "gpg.format", "openpgp");
      run("config", "gpg.openpgp.program", "no-such-program");
    }
    const before = state();
    await expect(gitCommit(repo, "Partial", ["edit", "gone"])).rejects.toThrow(failure === "hook" ? /test hook/ : /failed/);
    expect(state()).toEqual(before);
    expect(run("show", ":other")).toBe("unrelated");
    expect(run("show", ":edit")).toBe("staged");
    expect(readFileSync(join(repo, "edit"), "utf8")).toBe("working copy\n");
    expect(existsSync(join(repo, ".git", "index.lock"))).toBe(false);
  });

  it("leaves an unborn repo without an index when its first commit is rejected", async () => {
    run("config", "core.hooksPath", ".git/hooks");
    writeFileSync(join(repo, ".git", "hooks", "pre-commit"), "#!/bin/sh\necho 'Initial commit rejected' >&2\nexit 1\n", { mode: 0o755 });
    await expect(gitCommit(repo, "First")).rejects.toThrow(/Initial commit rejected/);
    expect(existsSync(join(repo, ".git", "index"))).toBe(false);
    expect(existsSync(join(repo, ".git", "index.lock"))).toBe(false);
    expect(() => run("rev-parse", "--verify", "HEAD")).toThrow();
    expect(readFileSync(join(repo, "other"), "utf8")).toBe("original\n");
  });

  it("previews only the removed version of a file kept on disk with git rm --cached", async () => {
    const file = join(repo, "image.png");
    const original = Buffer.from([0, 1, 2]);
    writeFileSync(file, original);
    run("add", "-A");
    run("commit", "-qm", "Initial");
    const beforeCommit = run("rev-parse", "HEAD");
    run("rm", "--cached", "image.png");
    writeFileSync(file, Buffer.from([0, 3, 4]));
    const before = state();
    const patch = await gitDiff(repo, "image.png", { images: true });
    expect(patch.diff).toContain("deleted file mode");
    expect(patch).toMatchObject({ beforeCommit, binary: true });
    expect(patch.images).toEqual({ before: `data:image/png;base64,${original.toString("base64")}` });
    expect(state()).toEqual(before);
    expect((await gitCommit(repo, "Untrack", ["image.png"])).files).toBe(1);
    expect((await gitStatus(repo)).files).toMatchObject([{ path: "image.png", status: "untracked" }]);
    expect((await gitDiff(repo, "image.png")).diff).toContain("new file mode");
  });

  it("still shows the new file at the old name of a rename", async () => {
    run("add", "-A");
    run("commit", "-qm", "Initial");
    run("mv", "other", "moved");
    write("other", "new file");
    expect((await gitDiff(repo, "other")).diff).toContain("+new file");
    expect((await gitDiff(repo, "moved", { oldPath: "other" })).diff).toContain("rename from other");
  });

  it("previews the working copy of a newly staged file before the first commit", async () => {
    run("add", "other");
    write("other", "new first line\nnew second line");
    const staged = run("show", ":other");
    const patch = await gitDiff(repo, "other");
    expect(patch.diff).toContain("+new first line\n+new second line");
    expect(patch.diff).not.toContain("original");
    expect((await gitStatus(repo)).files).toEqual([
      { path: "other", staged: false, status: "added", additions: 2, deletions: 0 },
    ]);
    expect(run("show", ":other")).toBe(staged);
    expect(await gitCommit(repo, "First", ["other"])).toMatchObject({ files: 1 });
    expect(run("show", "HEAD:other")).toBe("new first line\nnew second line");
    expect((await gitStatus(repo)).files).toEqual([]);
  });

  it.each(["staged", "unstaged"])("rejects a partial folder replacement before changing the index (%s)", async (how) => {
    mkdirSync(join(repo, "item"));
    write("item/a", "first");
    write("item/b", "second");
    run("add", "-A");
    run("commit", "-qm", "Folder");
    rmSync(join(repo, "item"), { recursive: true });
    write("item", "replacement");
    if (how === "staged") run("add", "-A");
    write("other", "unrelated");
    run("add", "other");
    const before = state();
    for (const paths of [["item"], ["item", "item/a"]]) {
      await expect(gitCommit(repo, "Partial", paths)).rejects.toThrow(/select.*item/i);
      expect(state()).toEqual(before);
    }
    expect(await gitCommit(repo, "Together", ["item", "item/a", "item/b"])).toMatchObject({ files: 3 });
    expect(run("show", "HEAD:item")).toBe("replacement");
    expect(run("diff", "--cached", "--name-only")).toBe("other");
  });

  it("refuses to delete an unchecked parent file to add one of its replacements", async () => {
    write("item", "original");
    run("add", "-A");
    run("commit", "-qm", "File");
    rmSync(join(repo, "item"));
    mkdirSync(join(repo, "item"));
    write("item/a", "first");
    write("item/b", "second");
    const before = state();
    await expect(gitCommit(repo, "Partial", ["item/a"])).rejects.toThrow(/select.*item/i);
    expect(state()).toEqual(before);
    expect(await gitCommit(repo, "Together", ["item", "item/a"])).toMatchObject({ files: 2 });
    expect((await gitStatus(repo)).files).toMatchObject([{ path: "item/b", status: "untracked" }]);
  });
});
