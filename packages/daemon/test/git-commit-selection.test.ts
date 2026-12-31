import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
