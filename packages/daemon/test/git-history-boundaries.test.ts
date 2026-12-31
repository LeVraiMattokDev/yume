import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { gitCommitDiff, gitCommitFiles, gitLog } from "../src/git.ts";

const run = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const history = (top: string) => ({ top, head: run(top, "rev-parse", "HEAD"), scope: [] });
const commit = (repo: string, title: string) => {
  run(repo, "add", "-A");
  run(repo, "commit", "-qm", title);
  return history(repo);
};

describe("commit history at a boundary", () => {
  let dir: string;
  let repo: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "yume-history-"));
    repo = join(dir, "repo");
    run(dir, "init", "-q", "-b", "main", repo);
    run(repo, "config", "user.name", "Test");
    run(repo, "config", "user.email", "test@example.com");
    run(repo, "config", "commit.gpgsign", "false");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it.each([["item", "new file"], ["item [a]", "new file"], ["item [a]", "rename"]])("limits the patch for %s to the %s replacing that folder", async (path, kind) => {
    const file = join(repo, path);
    mkdirSync(file);
    writeFileSync(join(file, "a"), "first\n");
    writeFileSync(join(file, "b"), "second\n");
    writeFileSync(join(repo, "item a"), "sibling\n");
    const before = commit(repo, "Folder");
    rmSync(file, { recursive: true });
    writeFileSync(file, kind === "rename" ? "first\n" : "replacement\n");
    writeFileSync(join(repo, "item a"), "unrelated\n");
    const after = commit(repo, "File");
    const rows = await gitCommitFiles(after, after.head);
    expect(rows).toContainEqual(expect.objectContaining({ path, status: kind === "rename" ? "renamed" : "added" }));
    const patch = await gitCommitDiff(after, after.head, path, {});
    expect(patch.diff.match(/^diff --git /gm)).toHaveLength(1);
    expect(patch.diff).toContain(kind === "rename" ? `rename from ${path}/a` : "+replacement");
    expect(patch.diff).not.toContain("second");
    expect(patch.diff).not.toContain("unrelated");
    expect(patch).toMatchObject({ beforeCommit: before.head });
    expect((await gitCommitDiff(after, after.head, path + "/b", {})).diff).toContain("-second");
  });

  it("shows a real initial commit but refuses to invent one at a shallow boundary", async () => {
    writeFileSync(join(repo, "unchanged"), "original\n");
    const root = commit(repo, "Real root");
    expect(await gitCommitFiles(root, root.head)).toMatchObject([{ path: "unchanged", status: "added" }]);
    expect((await gitCommitDiff(root, root.head, "unchanged", {})).diff).toContain("+original");
    writeFileSync(join(repo, "new"), "new\n");
    commit(repo, "Later");
    const clone = join(dir, "shallow");
    run(dir, "clone", "-q", "--depth=1", pathToFileURL(repo).href, clone);
    const shallow = history(clone);
    expect(await gitLog(shallow)).toMatchObject([{ hash: shallow.head, subject: "Later" }]);
    await expect(gitCommitFiles(shallow, shallow.head)).rejects.toThrow(/parent.*not available/i);
    await expect(gitCommitDiff(shallow, shallow.head, "new", {})).rejects.toThrow(/parent.*not available/i);
    expect(run(clone, "rev-parse", "--is-shallow-repository")).toBe("true");
  });
});
