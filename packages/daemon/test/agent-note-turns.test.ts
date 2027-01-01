import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Thread } from "@yume/protocol";
import { withContext, type TurnContext } from "../src/providers/types.ts";
import { startDaemon, until, type TestDaemon } from "./fixtures/daemon.ts";

const ADAPTERS = ["claude-code", "codex", "gemini", "cursor", "antigravity", "mistral-vibe", "mock"];
const MODELS: Record<string, string[]> = {
  "claude-code": ["opus"],
  codex: ["gpt-6.3-astra"],
  cursor: ["claude-opus-5", "grok-5"],
  "mistral-vibe": ["mistral-large"],
};

describe("the note about the other providers, turn after turn", () => {
  let daemon: TestDaemon;
  let client: Awaited<ReturnType<TestDaemon["connect"]>>;
  let projectId: string;
  /** What each turn gave its agent: the context, and the prompt it would send. */
  let turns: { ctx: TurnContext; sent: string }[];

  beforeEach(async () => {
    daemon = await startDaemon({ providerNote: true });
    turns = [];
    // The provider list is mocked: no CLI of the machine is asked.
    for (const id of ADAPTERS) {
      const adapter = daemon.providers.get(id)!;
      adapter.descriptor.capabilities = { ...adapter.descriptor.capabilities, mcp: true };
      vi.spyOn(adapter, "detect").mockResolvedValue({ state: "ready" });
      // A ready agent that only tells its models in a session would be started for them.
      if (adapter.askModels) vi.spyOn(adapter as Required<typeof adapter>, "askModels").mockResolvedValue({ models: [] });
      if (adapter.listModels) vi.spyOn(adapter as Required<typeof adapter>, "listModels").mockResolvedValue((MODELS[id] ?? []).map((m) => ({ id: m, label: m })));
      else adapter.descriptor.models.splice(0, Infinity, ...(MODELS[id] ?? []).map((m) => ({ id: m, label: m })));
      vi.spyOn(adapter, "runTurn").mockImplementation(async (ctx) => {
        if (!ctx.sessionId) ctx.emit({ type: "session", sessionId: `session-${ctx.threadId}` });
        turns.push({ ctx, sent: withContext(ctx, !ctx.sessionId, false, id === "claude-code" || id === "codex") });
      });
    }
    daemon.providers.invalidate();
    client = await daemon.connect();
    projectId = (await client.call("projects.create", { name: "Notes", path: daemon.dir })).id;
  });
  afterEach(async () => {
    daemon.turns.interruptAll();
    vi.restoreAllMocks();
    client.ws.close();
    await daemon.stop();
  });

  const create = (providerId: string, parentThreadId?: string) => client.call("threads.create", { projectId, providerId, title: providerId, ...(parentThreadId ? { parentThreadId } : {}) });
  const send = async (thread: Thread, text = "Go") => {
    await client.call("threads.send", { threadId: thread.id, text });
    await daemon.turns.waitForIdle(thread.id);
    return turns.at(-1)!;
  };

  // What the runner hands each adapter: how each one delivers it is in agent-note-adapters.test.ts.
  it.each(ADAPTERS)("%s is handed the providers that are there", async (providerId) => {
    const { ctx, sent } = await send(await create(providerId));
    expect(ctx.instructions).toContain("- claude-code (Claude Code): opus\n");
    expect(ctx.instructions).toContain("- codex (Codex): gpt-6.3-astra\n");
    expect(ctx.instructions).toContain("- cursor (Cursor Agent): grok-5\n");
    expect(ctx.instructions).not.toContain("claude-opus-5");
    expect(ctx.instructions).toContain(`projectId "${projectId}"`);
    if (providerId !== "claude-code" && providerId !== "codex") expect(sent).toBe(`${ctx.instructions}\n\nGo`);
    else expect(sent).toBe("Go");
  });

  it("sends it once to a session, again when it changes", async () => {
    const thread = await create("gemini");
    expect((await send(thread)).sent).toContain("<yume_note>");
    expect((await send(thread)).sent).toBe("Go");

    await client.call("threads.update", { threadId: thread.id, crossProvider: false });
    const restricted = await send(thread);
    expect(restricted.sent).toContain("limited this thread to its own provider (gemini, Gemini CLI)");
    expect(restricted.sent).not.toContain("claude-code");
    expect((await send(thread)).sent).toBe("Go");

    await client.call("threads.update", { threadId: thread.id, crossProvider: true });
    expect((await send(thread)).sent).toContain("- claude-code (Claude Code): opus");
  });

  // Claude Code and Codex get it beside the message too, but a resumed session only learns of a loss this way.
  it.each(["gemini", "claude-code"])("%s gets it again after a compaction during a turn", async (providerId) => {
    const thread = await create(providerId);
    await send(thread);
    expect((await send(thread)).sent).toBe("Go");

    vi.mocked(daemon.providers.get(providerId)!.runTurn).mockImplementationOnce(async (ctx) => {
      turns.push({ ctx, sent: withContext(ctx, false, false, providerId === "claude-code") });
      ctx.emit({ type: "compaction", status: "done" });
    });
    expect((await send(thread)).sent).toBe("Go");
    const after = await send(thread);
    expect(after.sent).toBe(`${after.ctx.instructions}\n\nGo`);
    // Once: the session has it again.
    expect((await send(thread)).sent).toBe("Go");
  });

  it.each(["gemini", "claude-code"])("%s gets it again when the turn that gave it compacted", async (providerId) => {
    const thread = await create(providerId);
    vi.mocked(daemon.providers.get(providerId)!.runTurn).mockImplementationOnce(async (ctx) => {
      ctx.emit({ type: "session", sessionId: `session-${ctx.threadId}` });
      turns.push({ ctx, sent: withContext(ctx, true, false, providerId === "claude-code") });
      ctx.emit({ type: "compaction", status: "done" });
    });
    await send(thread);
    const after = await send(thread);
    expect(after.sent).toBe(`${after.ctx.instructions}\n\nGo`);
  });

  it.each(["gemini", "claude-code"])("%s gets it again after a compaction asked for", async (providerId) => {
    const adapter = daemon.providers.get(providerId)!;
    adapter.descriptor.capabilities = { ...adapter.descriptor.capabilities, compact: true };
    const thread = await create(providerId);
    await send(thread);
    expect((await send(thread)).sent).toBe("Go");

    vi.mocked(adapter.runTurn).mockImplementationOnce(async (ctx) => {
      ctx.emit({ type: "compaction", status: "done" });
    });
    expect((await client.call("threads.compact", { threadId: thread.id })).outcome).toBe("done");
    const after = await send(thread);
    expect(after.sent).toBe(`${after.ctx.instructions}\n\nGo`);
    expect((await send(thread)).sent).toBe("Go");
  });

  // A turn that did not end well may or may not have delivered what it was given.
  const failing = (providerId: string) =>
    vi.mocked(daemon.providers.get(providerId)!.runTurn).mockImplementationOnce(async (ctx) => {
      withContext(ctx, !ctx.sessionId, false, providerId === "claude-code");
      throw new Error("the CLI died before it read the prompt");
    });

  it.each(["gemini", "claude-code"])("%s still learns of a restriction after the turn that carried it failed", async (providerId) => {
    const thread = await create(providerId);
    await send(thread);
    await client.call("threads.update", { threadId: thread.id, crossProvider: false });
    failing(providerId);
    await send(thread);
    const retry = await send(thread);
    expect(retry.sent).toContain("limited this thread to its own provider");
    expect((await send(thread)).sent).toBe("Go");
  });

  it.each(["gemini", "claude-code"])("%s still learns of a restriction after the turn that carried it was interrupted", async (providerId) => {
    const thread = await create(providerId);
    await send(thread);
    await client.call("threads.update", { threadId: thread.id, crossProvider: false });
    let started = false;
    vi.mocked(daemon.providers.get(providerId)!.runTurn).mockImplementationOnce(async (ctx) => {
      withContext(ctx, !ctx.sessionId, false, providerId === "claude-code");
      started = true;
      await new Promise((done) => ctx.signal.addEventListener("abort", done, { once: true }));
    });
    await client.call("threads.send", { threadId: thread.id, text: "Go" });
    await until("the turn", () => started);
    await client.call("threads.interrupt", { threadId: thread.id });
    await daemon.turns.waitForIdle(thread.id);
    expect((await send(thread)).sent).toContain("limited this thread to its own provider");
  });

  it("does not trust the version from before a failed turn either", async () => {
    const thread = await create("gemini");
    await send(thread);
    await client.call("threads.update", { threadId: thread.id, crossProvider: false });
    failing("gemini");
    await send(thread);
    // Back to the first version: the session may hold the restriction all the same.
    await client.call("threads.update", { threadId: thread.id, crossProvider: true });
    expect((await send(thread)).sent).toContain("- claude-code (Claude Code): opus");
  });

  it("previews nothing for an agent that turned out not to reach Yume's tools", async () => {
    const thread = await create("gemini");
    vi.mocked(daemon.providers.get("gemini")!.runTurn).mockImplementationOnce(async (ctx) => {
      ctx.yumeTools?.(false);
    });
    await send(thread);
    expect((await client.call("threads.agentNote", { threadId: thread.id })).text).toBeNull();
  });

  it("follows the global setting, which no thread can lift", async () => {
    await client.call("settings.update", { crossProvider: false });
    const thread = await create("claude-code");
    await client.call("threads.update", { threadId: thread.id, crossProvider: true });
    const { ctx } = await send(thread);
    expect(ctx.instructions).toContain("limited this thread to its own provider");
    expect(ctx.instructions).not.toContain("codex");
  });

  it("leaves a disabled provider out", async () => {
    await client.call("settings.update", { enabledProviders: ["claude-code", "cursor"] });
    const { ctx } = await send(await create("claude-code"));
    expect(ctx.instructions).not.toContain("codex");
  });

  it("takes the model rules of the settings", async () => {
    await client.call("settings.update", { modelRules: [{ providerId: "codex", allow: [] }] });
    const { ctx } = await send(await create("claude-code"));
    expect(ctx.instructions).toContain("- codex: do not use.");
    expect(ctx.instructions).toContain("- cursor (Cursor Agent): claude-opus-5, grok-5");
  });

  it("restricts the sub-threads of a restricted thread", async () => {
    const parent = await create("claude-code");
    await client.call("threads.update", { threadId: parent.id, crossProvider: false });
    const child = await create("codex", parent.id);
    expect(child.crossProvider).toBe(false);
    expect((await send(child)).ctx.instructions).toContain("limited this thread to its own provider (codex, Codex)");
    expect((await create("codex")).crossProvider).toBe(true);
  });

  it("says nothing to an agent without Yume's tools", async () => {
    const adapter = daemon.providers.get("cursor")!;
    adapter.descriptor.capabilities = { ...adapter.descriptor.capabilities, mcp: false };
    daemon.providers.invalidate();
    const { ctx, sent } = await send(await create("cursor"));
    expect(ctx.instructions ?? null).toBeNull();
    expect(sent).toBe("Go");
  });

  it("shows the user what the next turn goes with", async () => {
    const thread = await create("claude-code");
    const preview = await client.call("threads.agentNote", { threadId: thread.id });
    expect(preview.text).toContain("<yume_note>");
    expect((await send(thread)).ctx.instructions).toBe(preview.text);
  });

  it("keeps Cursor's limit while discovery is checking, then resends the note once Cursor is ready", async () => {
    const cursor = daemon.providers.get("cursor")!;
    let finishCheck!: (availability: { state: "ready" }) => void;
    const originalCheckEvery = cursor.checkEveryMs;
    Object.assign(cursor, { checkEveryMs: 30_000 });
    vi.spyOn(cursor, "detect").mockImplementationOnce(() => new Promise((resolve) => (finishCheck = resolve)));
    daemon.providers.invalidate();
    try {
      const thread = await create("gemini");
      const first = await send(thread);
      expect(first.sent).toContain("Limits, which override this note:\n- cursor: only models matching grok or composer.");
      expect(first.sent).not.toContain("- cursor (Cursor Agent):");

      finishCheck({ state: "ready" });
      await until("cursor ready", async () => (await daemon.providers.list()).find((p) => p.id === "cursor")?.availability.state === "ready");

      const second = await send(thread);
      expect(second.sent).toContain("- cursor (Cursor Agent): grok-5\n");
      expect(second.sent).toContain("- cursor: only models matching grok or composer.");
    } finally {
      Object.assign(cursor, { checkEveryMs: originalCheckEvery });
    }
  });
});
