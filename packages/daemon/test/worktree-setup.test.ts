import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ProjectSetup, Thread } from "@yume/protocol";
import { git, gitStatus } from "../src/git.ts";
import { startDaemon, until, type TestDaemon } from "./fixtures/daemon.ts";

describe("the setup of a new worktree", () => {
  let daemon: TestDaemon;
  let ui: Awaited<ReturnType<TestDaemon["connect"]>>;
  let dir: string;
  let repo: string;
  let projectId: string;
  let prompts: string[] = [];

  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "yume-setup-"));
    repo = join(dir, "shop");
    write(".gitignore", ".env*\n!.env.example\nlocal/\ninstalled.txt\n");
    write(".env.example", "KEY=\n");
    write("a.txt", "a\n");
    await git(repo, ["init", "-b", "main"]);
    await git(repo, ["config", "user.email", "t@example.com"]);
    await git(repo, ["config", "user.name", "T"]);
    await git(repo, ["add", "."]);
    await git(repo, ["commit", "-m", "init"]);
    write(".env", "KEY=1\n");
    write("apps/web/.env.local", "KEY=2\n");
    write("local/certs/dev.pem", "pem\n");
    write("notes.txt", "not ignored\n");
    // What an install leaves, without its cost. No quotes: cmd.exe and sh read them differently.
    write("install.cjs", 'require("fs").writeFileSync("installed.txt", process.env.YUME_PROJECT_DIR);\nconsole.log("installed");\n');
    write("fail.cjs", 'console.error("no network");\nprocess.exit(3);\n');
    write("hang.cjs", "setInterval(() => {}, 1000);\n");
    await git(repo, ["add", "*.cjs"]);
    await git(repo, ["commit", "-m", "scripts"]);

    daemon = await startDaemon();
    // Answers at once and writes nothing.
    daemon.providers.register({
      descriptor: { id: "quick", label: "Quick", command: null, models: [], defaultModel: null, capabilities: { resume: true, mcp: false, interactiveApproval: false, images: false } },
      detect: async () => ({ state: "ready" }),
      runTurn: async (ctx) => void prompts.push(ctx.prompt),
    });
    ui = await daemon.connect();
    projectId = (await ui.call("projects.create", { name: "shop", path: repo })).id;
  });
  afterAll(async () => {
    await daemon.stop();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  const setUp = (setup: Partial<ProjectSetup> | null) => ui.call("projects.update", { projectId, setup: setup && { copy: [], install: null, run: null, ...setup } });
  const newThread = (workspace: "worktree" | "root" = "worktree") => ui.call("threads.create", { projectId, providerId: "quick", mode: "full-access", workspace });
  const say = async ({ id }: Thread, text = "Hello") => {
    prompts = [];
    await ui.call("threads.send", { threadId: id, text });
    await daemon.turns.waitForIdle(id);
    return daemon.store.listMessages(id).at(-1)!.parts.filter((p) => p.kind === "tool" && p.name === "setup");
  };
  const inWorktree = (thread: Thread, path: string) => join(thread.worktree!.path, path);
  const isBare = ({ id }: Thread) => daemon.store.getThread(id)!.worktree!.bare;

  it("copies what git ignores and installs, once, before the agent", async () => {
    await setUp({ copy: [".env", "apps/*/.env.local", "local"], install: "node install.cjs" });
    const thread = await newThread();
    expect(existsSync(inWorktree(thread, ".env"))).toBe(false);
    expect(await say(thread)).toMatchObject([
      { title: "Copy · .env, apps/*/.env.local, local", status: "done", output: ".env\napps/web/.env.local\nlocal/certs/dev.pem" },
      { title: "Run · node install.cjs", status: "done", output: "installed" },
    ]);
    expect(readFileSync(inWorktree(thread, "apps/web/.env.local"), "utf8")).toBe("KEY=2\n");
    expect(readFileSync(inWorktree(thread, "installed.txt"), "utf8")).toBe(repo);
    // Nothing of it can end up in a commit.
    expect((await gitStatus(thread.worktree!.path)).files).toEqual([]);
    expect(prompts).toEqual(["Hello"]);
    expect(isBare(thread)).toBeUndefined();
    expect(await say(thread)).toEqual([]);
  });

  it("refuses a file that a commit of the thread would take, and says so", async () => {
    await setUp({ copy: ["notes.txt", ".env"] });
    const thread = await newThread();
    expect(await say(thread)).toMatchObject([{ status: "error", output: ".env\nnotes.txt: nothing there that git ignores" }]);
    expect(existsSync(inWorktree(thread, "notes.txt"))).toBe(false);
    expect(existsSync(inWorktree(thread, ".env"))).toBe(true);
  });

  it("never reaches out of the repository", async () => {
    writeFileSync(join(dir, "secret.txt"), "secret");
    await setUp({ copy: ["../secret.txt"] });
    const thread = await newThread();
    expect(await say(thread)).toMatchObject([{ status: "error", output: expect.stringContaining("outside repository") }]);
    expect(existsSync(join(dirname(thread.worktree!.path), "secret.txt"))).toBe(false);
  });

  it("lets the agent start when the install fails, and tells it", async () => {
    await setUp({ install: "node fail.cjs" });
    const thread = await newThread();
    expect(await say(thread)).toMatchObject([{ status: "error", output: "no network" }]);
    expect(prompts).toEqual([expect.stringMatching(/^Hello\n\n\(.*it failed: node fail\.cjs\nno network\)$/)]);
    expect(daemon.store.getThread(thread.id)!.status).toBe("idle");
    expect(await say(thread)).toEqual([]);
  });

  it("stops with the turn, and starts again with the next one", async () => {
    await setUp({ install: "node hang.cjs" });
    const thread = await newThread();
    prompts = [];
    await ui.call("threads.send", { threadId: thread.id, text: "Hello" });
    await until("the install", () => daemon.store.listMessages(thread.id).at(-1)!.parts.some((p) => p.kind === "tool"));
    await ui.call("threads.interrupt", { threadId: thread.id });
    await daemon.turns.waitForIdle(thread.id);
    expect(prompts).toEqual([]);
    expect(isBare(thread)).toBe(true);
    await setUp({ install: "node install.cjs" });
    expect(await say(thread)).toMatchObject([{ status: "done", output: "installed" }]);
  });

  it("comes back with a worktree that was removed", async () => {
    await setUp({ copy: [".env"] });
    const thread = await newThread();
    await say(thread);
    await ui.call("threads.settle", { threadId: thread.id, removeWorktree: true });
    expect(existsSync(thread.worktree!.path)).toBe(false);
    await ui.call("threads.update", { threadId: thread.id, archived: false });
    expect(await say(thread)).toMatchObject([{ status: "done", output: ".env" }]);
  });

  it("leaves alone the project folder, and the worktrees of a project without one", async () => {
    await setUp({ install: "node install.cjs" });
    expect(await say(await newThread("root"))).toEqual([]);
    expect(existsSync(join(repo, "installed.txt"))).toBe(false);
    const project = await setUp(null);
    expect(project).toMatchObject({ name: "shop", setup: null });
    expect(await say(await newThread())).toEqual([]);
  });
});
