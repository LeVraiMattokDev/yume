import { execFileSync, spawn, type SpawnOptions } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ThreadWorktree } from "@yume/protocol";
import { createWorktree } from "../src/git.ts";
import { NestedLook, refuseNestedWork } from "../src/nested-repos.ts";
import * as processes from "../src/providers/process.ts";

vi.mock("../src/providers/process.ts", async (original) => {
  const real = await original<typeof processes>();
  return { ...real, spawnCommand: vi.fn(real.spawnCommand) };
});

const USER = ["-c", "user.name=Test", "-c", "user.email=test@example.com"];
const run = (cwd: string, ...args: string[]) => execFileSync("git", [...USER, ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

describe("a clone in a worktree, whose remote does not answer well", () => {
  let dir: string;
  let repo: string;
  let library: string;
  let worktree: ThreadWorktree;
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "yume-remotes-"));
    repo = join(dir, "repo");
    library = join(dir, "library");
    for (const made of [repo, library]) {
      mkdirSync(made);
      run(made, "init", "--quiet", "--initial-branch=main");
      run(made, "commit", "--quiet", "--allow-empty", "-m", "init");
    }
    worktree = await createWorktree({ repo, root: join(dir, "worktrees"), projectName: "p", threadId: "thr_abcdef", title: "work" });
    // Many git processes: on a loaded machine they pass the 10 s a hook gets by default.
  }, 60_000);
  afterEach(() => {
    vi.mocked(processes.spawnCommand).mockReset();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it("believes nothing of an answer that ends in an error", async () => {
    run(worktree.path, "clone", "--quiet", library, "clone");
    const { spawnCommand } = processes;
    const real = vi.mocked(spawnCommand).getMockImplementation()!;
    let code = 1;
    const script = () => `require("node:child_process").spawnSync(process.argv[1], process.argv.slice(2), { stdio: "inherit" }); process.exitCode = ${code}`;
    vi.mocked(spawnCommand).mockImplementation((command: string, args?: string[], options?: SpawnOptions) =>
      args!.includes("ls-remote") ? real(process.execPath, ["-e", script(), "--", command, ...args!], options!) : real(command, args!, options!),
    );
    await expect(refuseNestedWork(repo, worktree)).rejects.toThrow(/finds nowhere else: clone\./);
    code = 0;
    await refuseNestedWork(repo, worktree);
    // On the very commits of the clone, the remote has nothing more to give.
    expect(vi.mocked(spawnCommand).mock.calls.some(([, args]) => args!.includes("fetch"))).toBe(false);
  });

  it.each([
    ["the worktree", "--show-prefix"],
    ["those git knows in it", "--git-common-dir"],
  ])("counts the time to find %s", async (_what, option) => {
    const { spawnCommand } = processes;
    const real = vi.mocked(spawnCommand).getMockImplementation()!;
    vi.mocked(spawnCommand).mockImplementation((command: string, args?: string[], options?: SpawnOptions) =>
      args!.includes(option) ? real(process.execPath, ["-e", "setTimeout(() => {}, 12_000)"], options!) : real(command, args!, options!),
    );
    const start = Date.now();
    await expect(refuseNestedWork(repo, worktree, new NestedLook(1500))).rejects.toThrow(/no time left to look/);
    expect(Date.now() - start).toBeLessThan(10_000);
  });

  it("does not let a worktree go when the last answer came too late", async () => {
    run(worktree.path, "clone", "--quiet", library, "clone");
    const { spawnCommand } = processes;
    const real = vi.mocked(spawnCommand).getMockImplementation()!;
    const now = Date.now;
    let late = 0;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now() + late);
    vi.mocked(spawnCommand).mockImplementation((command: string, args?: string[], options?: SpawnOptions) => {
      // The changes of the clone come last.
      if (args!.includes("--ignore-submodules=none")) late = 60_000;
      return real(command, args!, options!);
    });
    try {
      await expect(refuseNestedWork(repo, worktree)).rejects.toThrow(/no time left to look/);
      expect(late).toBeGreaterThan(0);
    } finally {
      clock.mockRestore();
    }
  });

  describe("over the network", () => {
    let server: Server;
    let url: string;
    const sockets = new Set<Socket>();
    beforeEach(async () => {
      // The git protocol: the client names the repository, then talks to upload-pack.
      server = createServer((socket) => {
        sockets.add(socket);
        socket.on("close", () => sockets.delete(socket));
        socket.on("error", () => {});
        socket.once("data", () => {
          const git = spawn("git", ["upload-pack", library], { stdio: ["pipe", "pipe", "ignore"] });
          git.stdin.on("error", () => {});
          socket.pipe(git.stdin);
          git.stdout.pipe(socket);
        });
      });
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
      url = `git://127.0.0.1:${(server.address() as AddressInfo).port}/library`;
    });
    afterEach(async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((done) => server.close(done));
    });

    it.each([
      ["deletes", () => run(library, "branch", "--quiet", "-D", "mine")],
      ["rewrites", () => run(library, "branch", "--quiet", "--force", "mine", "main")],
    ])("asks it again at the next look of a request: it %s a branch in between", async (_what, change) => {
      const clone = join(worktree.path, "clone");
      run(worktree.path, "clone", "--quiet", library, "clone");
      run(clone, "commit", "--quiet", "--allow-empty", "-m", "mine");
      run(clone, "push", "--quiet", "origin", "HEAD:refs/heads/mine");
      run(clone, "remote", "set-url", "origin", url);
      const look = new NestedLook();
      await refuseNestedWork(repo, worktree, look);
      change();
      await expect(refuseNestedWork(repo, worktree, look)).rejects.toThrow(/finds nowhere else: clone\./);
    });

    it.each([
      ["there", () => url],
      ["on this disk", () => library],
    ])("refuses a clone with more history than its remote %s, on the same commit", async (_where, address) => {
      run(library, "commit", "--quiet", "--allow-empty", "-m", "second");
      const clone = join(worktree.path, "clone");
      run(worktree.path, "clone", "--quiet", library, "clone");
      const whole = library;
      library = join(dir, "short");
      run(dir, "clone", "--quiet", "--depth=1", `file://${whole}`, library);
      run(clone, "remote", "set-url", "origin", address());
      expect(run(library, "rev-parse", "HEAD")).toBe(run(clone, "rev-parse", "HEAD"));
      await expect(refuseNestedWork(repo, worktree)).rejects.toThrow(/finds nowhere else: clone\./);
      run(library, "fetch", "--quiet", "--unshallow");
      await refuseNestedWork(repo, worktree);
    });
  });

  describe("because it stays silent", () => {
    const sockets = new Set<Socket>();
    let server: Server;
    beforeEach(async () => {
      server = createServer((socket) => {
        sockets.add(socket);
        socket.on("error", () => {});
      });
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    });
    afterEach(async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((done) => server.close(done));
    });

    it("gives up once the time of the request is over, and keeps the worktree", async () => {
      const names = Array.from({ length: 12 }, (_, i) => `clone-${String(i).padStart(2, "0")}`);
      for (const name of names) {
        run(worktree.path, "clone", "--quiet", library, name);
        run(join(worktree.path, name), "remote", "set-url", "origin", `git://127.0.0.1:${(server.address() as AddressInfo).port}/${name}`);
      }
      const look = new NestedLook(4000);
      const start = Date.now();
      await expect(refuseNestedWork(repo, worktree, look)).rejects.toThrow(`no time left to look into the other git repositories in the worktree of this thread (${worktree.path}): ${names.join(", ")}.`);
      expect(sockets.size).toBeGreaterThan(0);
      // One after the other, they would take 20 s each.
      expect(Date.now() - start).toBeLessThan(15_000);

      // The next look of the same request has no time of its own.
      const asked = sockets.size;
      await expect(refuseNestedWork(repo, worktree, look)).rejects.toThrow(/no time left to look/);
      expect(sockets.size).toBe(asked);
      for (const name of names) run(join(worktree.path, name), "remote", "set-url", "origin", library);
      await refuseNestedWork(repo, worktree);
      // 12 clones and three looks: the limit of the repo is too close on a loaded machine.
    }, 60_000);
  });
});
