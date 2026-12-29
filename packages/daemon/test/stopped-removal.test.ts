import { execFileSync, type SpawnOptions } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ThreadWorktree } from "@yume/protocol";
import { createWorktree, removeWorktree } from "../src/git.ts";
import * as processes from "../src/providers/process.ts";

vi.mock("../src/providers/process.ts", async (original) => {
  const real = await original<typeof processes>();
  return { ...real, spawnCommand: vi.fn(real.spawnCommand) };
});

const run = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const HANGS = "setInterval(() => {}, 1000)";

describe("a removal of a worktree that git does not finish", () => {
  let dir: string;
  let repo: string;
  let worktree: ThreadWorktree;
  let ignored: string;
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "yume-stopped-"));
    repo = join(dir, "repo");
    mkdirSync(repo);
    run(repo, "init", "--quiet", "--initial-branch=main");
    writeFileSync(join(repo, ".gitignore"), "*.log\n");
    writeFileSync(join(repo, "a.txt"), "a\n");
    run(repo, "add", ".");
    run(repo, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--quiet", "-m", "init");
    worktree = await createWorktree({ repo, root: join(dir, "worktrees"), projectName: "p", threadId: "thr_abcdef", title: "work" });
    ignored = join(worktree.path, "mine.log");
    writeFileSync(ignored, "mine\n");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  /** The next `git worktree remove` runs this in the worktree instead, and has a second to answer. */
  function removalDoes(script: string) {
    const { spawnCommand } = processes;
    const real = vi.mocked(spawnCommand).getMockImplementation()!;
    vi.mocked(spawnCommand).mockImplementation((command: string, args?: string[], options?: SpawnOptions) =>
      args!.includes("remove") ? real(process.execPath, ["-e", script], { ...options, cwd: dir, env: { ...options!.env, WORKTREE: worktree.path } }) : real(command, args!, options),
    );
    const { setTimeout: later } = globalThis;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms?: number) => later(run, ms === 120_000 ? 1000 : ms)) as typeof setTimeout);
  }
  const deletes = (name: string) => `require("node:fs").rmSync(process.env.WORKTREE + "/${name}");`;

  it.each([
    ["is stopped before it deletes", HANGS, /git worktree did not answer in 120 s, it was stopped/],
    ["is stopped once some files are gone", deletes("a.txt") + HANGS, /git worktree did not answer in 120 s, it was stopped/],
    ["crashes", "process.exit(1)", /it is still there/],
  ])("keeps the whole worktree when git %s", async (_when, script, reason) => {
    removalDoes(script);
    await expect(removeWorktree(repo, worktree)).rejects.toThrow(reason);
    expect(readFileSync(ignored, "utf8")).toBe("mine\n");
    expect(run(worktree.path, "status", "--porcelain")).toBe("");
    expect(existsSync(join(worktree.path, "a.txt"))).toBe(true);
  });

  it("finishes it when git had begun to delete the worktree itself", async () => {
    removalDoes(deletes(".git") + HANGS);
    const removed = await removeWorktree(repo, worktree);
    expect(removed.left).toBeUndefined();
    expect(existsSync(worktree.path)).toBe(false);
    expect(run(repo, "worktree", "list").split("\n")).toHaveLength(1);
  });
});
