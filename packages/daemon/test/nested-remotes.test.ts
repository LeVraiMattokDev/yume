import { execFileSync, type SpawnOptions } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ThreadWorktree } from "@yume/protocol";
import { createWorktree } from "../src/git.ts";
import { refuseNestedWork } from "../src/nested-repos.ts";
import * as processes from "../src/providers/process.ts";

vi.mock("../src/providers/process.ts", async (original) => {
  const real = await original<typeof processes>();
  return { ...real, spawnCommand: vi.fn(real.spawnCommand) };
});

const USER = ["-c", "user.name=Test", "-c", "user.email=test@example.com"];
const run = (cwd: string, ...args: string[]) => execFileSync("git", [...USER, ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

describe("a clone in a worktree, whose remote does not answer well", () => {
  let dir: string;
  let library: string;
  let worktree: ThreadWorktree;
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "yume-remotes-"));
    const repo = join(dir, "repo");
    library = join(dir, "library");
    for (const made of [repo, library]) {
      mkdirSync(made);
      run(made, "init", "--quiet", "--initial-branch=main");
      run(made, "commit", "--quiet", "--allow-empty", "-m", "init");
    }
    worktree = await createWorktree({ repo, root: join(dir, "worktrees"), projectName: "p", threadId: "thr_abcdef", title: "work" });
  });
  afterEach(() => {
    vi.mocked(processes.spawnCommand).mockReset();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it("believes nothing of an answer that ends in an error", async () => {
    run(library, "switch", "--quiet", "--detach");
    run(library, "commit", "--quiet", "--allow-empty", "-m", "release");
    run(library, "tag", "v1");
    run(library, "switch", "--quiet", "main");
    run(worktree.path, "clone", "--quiet", "--branch", "v1", library, "clone");
    const { spawnCommand } = processes;
    const real = vi.mocked(spawnCommand).getMockImplementation()!;
    let code = 1;
    const script = () => `console.log(${JSON.stringify(run(library, "show-ref", "--head").replaceAll(" ", "\t"))}); process.exitCode = ${code}`;
    vi.mocked(spawnCommand).mockImplementation((command: string, args?: string[], options?: SpawnOptions) =>
      args!.includes("ls-remote") ? real(process.execPath, ["-e", script()], options!) : real(command, args!, options!),
    );
    await expect(refuseNestedWork(worktree)).rejects.toThrow(/finds nowhere else: clone\./);
    code = 0;
    await refuseNestedWork(worktree);
  });
});
