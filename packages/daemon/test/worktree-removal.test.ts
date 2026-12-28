import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import * as files from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ThreadWorktree } from "@yume/protocol";
import { createWorktree, isTakenOver, removeWorktree, restoreWorktree } from "../src/git.ts";
import { HELD_MS, holdFolder } from "./fixtures/hold.ts";

vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof files>();
  return { ...real, rm: vi.fn(real.rm) };
});

const run = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

describe("a folder made in the place of a worktree while it is removed", () => {
  let dir: string;
  let repo: string;
  let worktree: ThreadWorktree;
  let release: () => Promise<void>;
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "yume-removal-"));
    repo = join(dir, "repo");
    mkdirSync(repo);
    run(repo, "init", "--quiet", "--initial-branch=main");
    run(repo, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--quiet", "--allow-empty", "-m", "init");
    worktree = await createWorktree({ repo, root: join(dir, "worktrees"), projectName: "p", threadId: "thr_abcdef", title: "work" });
    // Git leaves the folder there: Yume tries again to delete it.
    release = await holdFolder(worktree.path);
  });
  afterEach(() => {
    vi.mocked(files.rm).mockClear();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  /** The folder goes at last, and somebody puts their own there. */
  const replace = async () => {
    await release();
    renameSync(worktree.path, join(dir, "gone"));
    mkdirSync(worktree.path);
    writeFileSync(join(worktree.path, "mine.txt"), "mine\n");
  };
  const removals = () => vi.mocked(files.rm).mock.calls.filter(([path]) => path === worktree.path);

  it("is not known as what the removal left", async () => {
    vi.mocked(files.rm).mockImplementationOnce(replace);
    const removed = await removeWorktree(repo, worktree);
    expect(removals()).toHaveLength(1);
    expect(removed.left).toBeUndefined();
    expect(await isTakenOver(repo, removed)).toBe(true);
    await expect(restoreWorktree(repo, removed)).rejects.toThrow(/Something else is now where the worktree of this thread was/);
    expect(readdirSync(worktree.path)).toEqual(["mine.txt"]);
  }, HELD_MS);

  it("is known as such when nobody replaced it", async () => {
    const removed = await removeWorktree(repo, worktree);
    await release();
    expect(existsSync(worktree.path)).toBe(true);
    expect(removed.left).toEqual([worktree.folder]);
    expect(await isTakenOver(repo, removed)).toBe(false);
  }, HELD_MS);
});
