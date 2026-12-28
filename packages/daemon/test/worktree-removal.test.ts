import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync, type BigIntStats } from "node:fs";
import * as files from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ThreadWorktree } from "@yume/protocol";
import { createWorktree, isTakenOver, removeWorktree, restoreWorktree } from "../src/git.ts";
import { HELD_MS, holdFolder } from "./fixtures/hold.ts";

vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof files>();
  return { ...real, lstat: vi.fn(real.lstat), rename: vi.fn(real.rename), rm: vi.fn(real.rm) };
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
    for (const mock of [files.lstat, files.rename, files.rm]) vi.mocked(mock).mockReset();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  /** The folder goes at last, and somebody puts their own there. */
  const replace = async () => {
    await release();
    renameSync(worktree.path, join(dir, "gone"));
    mkdirSync(worktree.path);
    writeFileSync(join(worktree.path, "mine.txt"), "mine\n");
  };
  const folders = () => readdirSync(dirname(worktree.path));
  const inUse = () => Object.assign(new Error("in use"), { code: "EBUSY" });
  /** The folder of the user is whole, in its place, and not known as what the removal left. */
  const expectMine = async (removed: ThreadWorktree) => {
    expect(readdirSync(worktree.path)).toEqual(["mine.txt"]);
    expect(folders()).toEqual([basename(worktree.path)]);
    expect(removed.left).toBeUndefined();
    expect(await isTakenOver(repo, removed)).toBe(true);
    await expect(restoreWorktree(repo, removed)).rejects.toThrow(/Something else is now where the worktree of this thread was/);
    expect(readdirSync(worktree.path)).toEqual(["mine.txt"]);
  };

  it("is left alone when it comes between two tries", async () => {
    vi.mocked(files.rename).mockImplementationOnce(async () => {
      await replace();
      throw inUse();
    });
    await expectMine(await removeWorktree(repo, worktree));
    expect(files.rename).toHaveBeenCalledTimes(1);
    expect(files.rm).not.toHaveBeenCalled();
  }, HELD_MS);

  it("is put back when it comes between the check and the move", async () => {
    vi.mocked(files.rename).mockImplementationOnce(async (from, to) => {
      await replace();
      renameSync(from, to);
    });
    await expectMine(await removeWorktree(repo, worktree));
    expect(files.rm).not.toHaveBeenCalled();
  }, HELD_MS);

  it("is left alone while the rest is deleted, which goes with the thread when it cannot be", async () => {
    vi.mocked(files.rename).mockImplementationOnce(async (from, to) => {
      await release();
      renameSync(from, to);
    });
    vi.mocked(files.rm).mockImplementationOnce(async () => {
      mkdirSync(worktree.path);
      writeFileSync(join(worktree.path, "mine.txt"), "mine\n");
      throw inUse();
    });
    const removed = await removeWorktree(repo, worktree);
    expect(readdirSync(worktree.path)).toEqual(["mine.txt"]);
    expect(await isTakenOver(repo, removed)).toBe(true);
    const [aside] = removed.aside!;
    expect(folders().sort()).toEqual([basename(worktree.path), basename(aside!)]);
    expect(vi.mocked(files.rm).mock.calls.map(([path]) => path)).toEqual([aside]);
    expect(removed.left).toEqual([worktree.folder]);
    expect(await isTakenOver(repo, removed, aside)).toBe(false);
  }, HELD_MS);

  it("is not told from another on a disk without creation dates: nothing is deleted", async () => {
    const { lstat } = await vi.importActual<typeof files>("node:fs/promises");
    vi.mocked(files.lstat).mockImplementation((async (path: string, options: { bigint: true }) => {
      const stat = await lstat(path, options);
      return options?.bigint ? Object.assign(stat as BigIntStats, { birthtimeNs: 0n }) : stat;
    }) as typeof files.lstat);
    const removed = await removeWorktree(repo, worktree);
    await release();
    expect(existsSync(worktree.path)).toBe(true);
    expect(removed.left).toBeUndefined();
    expect(files.rename).not.toHaveBeenCalled();
    expect(files.rm).not.toHaveBeenCalled();
  }, HELD_MS);

  it("is put back when it comes while the thread is reopened, before the rest is set aside", async () => {
    const removed = await removeWorktree(repo, worktree);
    expect(removed.left).toEqual([worktree.folder]);
    vi.mocked(files.rename).mockImplementationOnce(async (from, to) => {
      await replace();
      renameSync(from, to);
    });
    await expect(restoreWorktree(repo, removed)).rejects.toThrow(/Something else is now where the worktree of this thread was/);
    expect(readdirSync(worktree.path)).toEqual(["mine.txt"]);
    expect(folders()).toEqual([basename(worktree.path)]);
    expect(files.rm).not.toHaveBeenCalled();
  }, HELD_MS);

  it.each([
    ["comes back", 0],
    ["cannot come back", 1],
  ])("is left alone when it takes the place of what was set aside, while the worktree %s", async (_kind, code) => {
    const removed = await removeWorktree(repo, worktree);
    await release();
    writeFileSync(join(worktree.path, "in-use.log"), "log\n");
    // Git runs it at the end of the checkout, and fails with it.
    const hook = `#!/bin/sh\nfor old in "$PWD"-old-*; do mv "$old" ../../../gone; mkdir "$old"; echo "gitdir: mine" > "$old/.git"; done\nexit ${code}\n`;
    writeFileSync(join(repo, ".git", "hooks", "post-checkout"), hook, { mode: 0o755 });
    const restored = await restoreWorktree(repo, removed).catch((err: Error) => err);
    expect(restored instanceof Error).toBe(code === 1);
    expect(readdirSync(join(dir, "gone"))).toEqual(["in-use.log"]);
    const aside = folders().filter((name) => name.includes("-old-"));
    expect(aside).toHaveLength(1);
    expect(readdirSync(join(dirname(worktree.path), aside[0]!))).toEqual([".git"]);
  }, HELD_MS);

  it("is known as such when nobody replaced it", async () => {
    const removed = await removeWorktree(repo, worktree);
    await release();
    expect(existsSync(worktree.path)).toBe(true);
    expect(removed.left).toEqual([worktree.folder]);
    expect(await isTakenOver(repo, removed)).toBe(false);
  }, HELD_MS);
});
