import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as git from "../src/git.ts";
import { THREAD_HEADER } from "../src/mcp/yume-server.ts";
import { startDaemon, TOKEN, type TestDaemon } from "./fixtures/daemon.ts";

describe("closing a thread or its project", () => {
  let daemon: TestDaemon;
  let client: Awaited<ReturnType<TestDaemon["connect"]>>;
  let repo: string;
  let projectId: string;
  let threadId: string;
  beforeEach(async () => {
    daemon = await startDaemon();
    client = await daemon.connect();
    repo = join(daemon.dir, "repo");
    mkdirSync(repo);
    projectId = (await client.call("projects.create", { name: "Project", path: repo })).id;
    threadId = (await client.call("threads.create", { projectId, providerId: "mock", title: "Parent" })).id;
  });
  afterEach(async () => {
    for (const thread of daemon.store.listThreads({ projectId })) await daemon.turns.waitForIdle(thread.id);
    vi.restoreAllMocks();
    client.ws.close();
    await daemon.stop();
  });

  it.each(["release", "database"])("keeps queued drafts and files when project removal fails during %s", async (failure) => {
    const { turns, store, sqlite } = daemon;
    const file = { name: "draft.txt", mime: "text/plain", dataBase64: "aGVsbG8=" };
    turns.submit(threadId, "First");
    turns.submit(threadId, "Keep this", [file], "queue");
    turns.interrupt(threadId);
    await turns.waitForIdle(threadId);
    const queue = turns.queue(threadId);
    const rows = store.listQueued();
    const stored = rows[0]!.files[0]!;
    if (!("path" in stored)) throw new Error("Missing file path");
    if (failure === "release") vi.spyOn(daemon.providers, "release").mockRejectedValueOnce(new Error("release failed"));
    else sqlite.exec("CREATE TEMP TRIGGER refuse BEFORE DELETE ON projects BEGIN SELECT RAISE(ABORT, 'database failed'); END");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(client.call("projects.delete", { projectId })).rejects.toThrow(`${failure} failed`);
    log.mockRestore();
    expect(store.getProject(projectId)).toBeDefined();
    expect(turns.queue(threadId)).toEqual(queue);
    expect(store.listQueued()).toEqual(rows);
    expect(readFileSync(stored.path, "base64")).toBe(file.dataBase64);

    sqlite.exec("DROP TRIGGER IF EXISTS refuse");
    expect(await client.call("projects.delete", { projectId })).toEqual({ ok: true });
    expect(turns.queue(threadId)).toEqual([]);
    expect(store.listQueued()).toEqual([]);
    expect(existsSync(stored.path)).toBe(false);
  });

  it.each(["threads.settle", "threads.delete"] as const)("blocks new and in-flight MCP children during %s", async (method) => {
    const run = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
    run("init", "-q", "-b", "main");
    run("-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-qm", "init", "--allow-empty");
    const checkouts = () => [run("branch", "--list"), run("worktree", "list", "--porcelain")];
    const before = checkouts();
    const turn = vi.spyOn(daemon.providers.get("mock")!, "runTurn").mockResolvedValue(undefined);
    let resume!: () => void;
    const block = new Promise<void>((done) => (resume = done));
    const release = vi.spyOn(daemon.providers, "release").mockReturnValueOnce(block);
    let closing: Promise<unknown> | undefined;
    const create = git.createWorktree;
    const worktrees = vi.spyOn(git, "createWorktree").mockImplementationOnce(async (input) => {
      const made = await create(input);
      closing = client.call(method, { threadId });
      await vi.waitFor(() => expect(release).toHaveBeenCalledWith(threadId));
      return made;
    });
    const agent = new Client({ name: "parent", version: "1.0.0" });
    try {
      const headers = { Authorization: `Bearer ${TOKEN}`, [THREAD_HEADER]: threadId };
      await agent.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${daemon.port}/mcp`), { requestInit: { headers } }));
      const start = () => agent.callTool({
        name: "create_thread",
        arguments: { projectId, providerId: "mock", title: "Child", workspace: "worktree", message: "Start" },
      });
      for (let i = 0; i < 2; i++) {
        const result = await start();
        expect(result.isError).toBe(true);
        expect(JSON.stringify(result.content)).toContain("Parent thread is being closed");
      }
      expect(worktrees).toHaveBeenCalledTimes(1);
      expect(daemon.store.listThreads({ projectId })).toMatchObject([{ id: threadId, archivedAt: null }]);
      expect(turn).not.toHaveBeenCalled();
      expect(checkouts()).toEqual(before);
    } finally {
      resume();
      await closing;
      await agent.close();
    }
  });
});
