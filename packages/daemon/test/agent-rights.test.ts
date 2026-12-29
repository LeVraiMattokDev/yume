import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { ExecutionMode } from "@yume/protocol";
import { THREAD_HEADER } from "../src/mcp/yume-server.ts";
import { startDaemon, until, type TestDaemon } from "./fixtures/daemon.ts";

describe("what an agent can do to the other threads", () => {
  let daemon: TestDaemon;
  let ui: Awaited<ReturnType<TestDaemon["connect"]>>;
  let projectId: string;

  beforeAll(async () => {
    daemon = await startDaemon();
    ui = await daemon.connect();
    projectId = (await ui.call("projects.create", { name: "shop", path: daemon.dir })).id;
  });
  afterAll(() => daemon.stop());

  const newThread = async (mode: ExecutionMode, parentThreadId?: string) => (await ui.call("threads.create", { projectId, providerId: "mock", mode, parentThreadId })).id;
  const modeOf = (threadId: string) => daemon.store.getThread(threadId)!.mode;

  const agentOf = async (threadId?: string) => {
    const client = new Client({ name: "test", version: "1" });
    const headers = { Authorization: `Bearer ${"t".repeat(43)}`, ...(threadId ? { [THREAD_HEADER]: threadId } : {}) };
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${daemon.port}/mcp`), { requestInit: { headers } }));
    return async (name: string, args: Record<string, unknown>, signal?: AbortSignal) => {
      const result = await client.callTool({ name, arguments: args }, { signal });
      const text = (result.content as { text: string }[])[0]!.text;
      if (result.isError) throw new Error(text);
      return JSON.parse(text);
    };
  };

  it("gives no thread more freedom than its own", async () => {
    const own = await newThread("auto-accept-edits");
    const free = await newThread("full-access");
    const call = await agentOf(own);
    for (const threadId of [own, free]) await expect(call("update_thread", { threadId, mode: "full-access" })).rejects.toThrow("auto-accept-edits mode");
    await expect(call("create_thread", { projectId, providerId: "mock", mode: "full-access" })).rejects.toThrow("auto-accept-edits mode");
    await expect(call("send_message", { threadId: free, text: "Hello" })).rejects.toThrow("auto-accept-edits mode");
    expect(modeOf(own)).toBe("auto-accept-edits");

    await ui.call("settings.update", { defaultMode: "full-access" });
    expect(modeOf((await call("create_thread", { projectId, providerId: "mock" })).thread.id)).toBe("auto-accept-edits");
    expect(modeOf((await call("create_thread", { projectId, providerId: "mock", mode: "approval-required" })).thread.id)).toBe("approval-required");
    await call("update_thread", { threadId: free, title: "Renamed" });
  });

  it("does not make an agent wait longer than it can", async () => {
    const own = await newThread("approval-required");
    const child = await newThread("approval-required", own);
    const mock = daemon.providers.get("mock")! as { toolSeconds?: number };
    mock.toolSeconds = 1;
    try {
      daemon.turns.send(child, "Edit the readme");
      const call = await agentOf(own);
      expect(await call("wait_for_thread", { threadId: child, timeoutSeconds: 30, stopOnApproval: false })).toMatchObject({ status: "running", hint: expect.stringContaining("again") });
    } finally {
      mock.toolSeconds = undefined;
      daemon.turns.interrupt(child);
    }
  }, 10_000);

  it("takes back the question of a call the agent gave up on", async () => {
    const own = await newThread("full-access");
    daemon.turns.send(own, "Hello");
    const call = await agentOf(own);
    const gone = new AbortController();
    const asked = call("approval_prompt", { tool_name: "Bash", input: { command: "ls" } }, gone.signal);
    await until("the card", () => daemon.turns.listApprovals(own).length);
    gone.abort();
    await expect(asked).rejects.toThrow();
    await until("no card", () => !daemon.turns.listApprovals(own).length, 1000);
    expect(daemon.turns.isRunning(own)).toBe(true);
    daemon.turns.interrupt(own);
  });

  it("takes back the question of an agent that disconnects, and gives every question a day", async () => {
    const own = await newThread("full-access");
    daemon.turns.send(own, "Hello");
    const request = vi.spyOn(daemon.turns, "requestApproval");
    const gone = new AbortController();
    const headers = { Authorization: `Bearer ${"t".repeat(43)}`, [THREAD_HEADER]: own, "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "approval_prompt", arguments: { tool_name: "Bash", input: { command: "ls" } } } });
    const asked = fetch(`http://127.0.0.1:${daemon.port}/mcp`, { method: "POST", headers, body, signal: gone.signal }).then((r) => r.text());
    const { requestId } = await until("the card", () => daemon.turns.listApprovals(own)[0]);
    expect(request).toHaveBeenCalledWith(own, expect.objectContaining({ expiresInMs: 24 * 60 * 60_000 }), expect.anything());
    request.mockRestore();
    gone.abort();
    await expect(asked).rejects.toThrow();
    await until("no card", () => !daemon.turns.listApprovals(own).length, 1000);
    expect(daemon.turns.respondApproval(own, requestId, "allow")).toBe(false);
    daemon.turns.interrupt(own);
  });

  it("leaves the user's own assistant free to choose", async () => {
    const threadId = await newThread("approval-required");
    const call = await agentOf();
    await call("update_thread", { threadId, mode: "full-access" });
    expect(modeOf(threadId)).toBe("full-access");
  });

  it("only answers the requests of its sub-threads", async () => {
    const parent = await newThread("approval-required");
    const own = await newThread("approval-required", parent);
    const child = await newThread("approval-required", own);
    const other = await newThread("approval-required");
    const waiting = new Map<string, string>();
    for (const id of [parent, own, child, other]) {
      daemon.turns.send(id, "Edit the readme");
      waiting.set(id, (await until("the card", () => daemon.turns.listApprovals(id)[0])).requestId);
    }
    const call = await agentOf(own);
    expect((await call("list_approvals", {})).map((a: { threadId: string }) => a.threadId)).toEqual([child]);
    expect((await call("get_thread", { threadId: other })).pendingApprovals).toEqual([]);
    const answer = (threadId: string) => call("respond_approval", { threadId, requestId: waiting.get(threadId), decision: "allow" });
    for (const id of [parent, other]) await expect(answer(id)).rejects.toThrow("only answers the requests of its sub-threads");
    await expect(answer(own)).rejects.toThrow("cannot approve its own");
    expect(await answer(child)).toEqual({ ok: true, decision: "allow" });
    expect(daemon.turns.listApprovals().map((a) => a.threadId).sort()).toEqual([parent, own, other].sort());
  });
});
