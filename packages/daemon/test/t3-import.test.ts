import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MessagePart } from "@yume/protocol";
import { startDaemon, type TestDaemon } from "./fixtures/daemon.ts";
import { makeT3 } from "./fixtures/t3.ts";

const user = (text: string, more = {}) => ({ type: "user_message", text, attachments: [], ...more });
const reply = (text: string) => ({ type: "assistant_message", text });
const textOf = (parts: MessagePart[]) => parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join("|");

describe("import from T3 Code", () => {
  let daemon: TestDaemon;
  let client: Awaited<ReturnType<TestDaemon["connect"]>>;
  let home: string;
  let work: string;
  let t3: ReturnType<typeof makeT3> | undefined;
  beforeEach(async () => {
    daemon = await startDaemon();
    client = await daemon.connect();
    home = join(daemon.dir, "t3");
    work = join(daemon.dir, "work");
    mkdirSync(work);
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    t3?.db.close();
    t3 = undefined;
    client.ws.close();
    await daemon.stop();
  });

  const start = (file?: Parameters<typeof makeT3>[1]) => {
    t3 = makeT3(home, file);
    t3.project("p", "Work", work);
    return t3;
  };
  const imported = async (title: string) => {
    const thread = (await client.call("threads.list", { includeArchived: true })).find((t) => t.title === title)!;
    return { thread, messages: await client.call("threads.messages", { threadId: thread.id }) };
  };

  it("says when T3 Code never ran here", async () => {
    expect(await client.call("t3.status", {})).toBeNull();
    expect(await client.call("t3.import", {})).toEqual({ imported: 0, failed: 0 });
  });

  it("brings a conversation with its commands, edits and files", async () => {
    const source = start();
    source.attachment("shot-1.png", "picture");
    source.thread({
      id: "Fix the build",
      sessionId: "codex-session",
      payload: { modelSelection: { model: "gpt-6", options: [{ id: "reasoningEffort", value: "high" }] } },
      runs: [
        {
          id: "r1",
          items: [
            user("It fails", { attachments: [{ type: "image", id: "shot-1", name: "écran.png", mimeType: "image/png", sizeBytes: 7 }] }),
            { type: "command_execution", input: "Preparing workspace", providerTurnId: null },
            { type: "reasoning", text: "Let me look" },
            { type: "command_execution", input: "npm test", output: "1 failed", status: "failed" },
            { type: "file_change", fileName: "C:\\work\\é.ts", operation: "edit", diffStr: 'diff --git "a/C:\\\\work" "b/C:\\\\work"\n--- "C:\\\\work"\n+++ "C:\\\\work"\n@@ -1 +1 @@\n-a\n+b\n' },
            { type: "dynamic_tool", toolName: "mcp__docs__search", input: { q: "x" }, output: { content: [{ type: "text", text: "found" }] } },
            reply("Fixed"),
            { type: "something_new" },
          ],
        },
        { id: "r2", items: [user("Thanks"), reply("Welcome")] },
      ],
    });

    expect(await client.call("t3.status", {})).toEqual({ threads: 1, imported: 0 });
    expect(await client.call("t3.import", {})).toEqual({ imported: 1, failed: 0 });
    expect(await client.call("t3.status", {})).toEqual({ threads: 1, imported: 1 });

    const { thread, messages } = await imported("Fix the build");
    expect(thread).toMatchObject({ providerId: "codex", model: "gpt-6", effort: "high", mode: "full-access", cwd: work, worktree: null, archivedAt: null, providerSessionId: "codex-session" });
    expect(thread.sessions!.codex!.seenMessageId).toBe(messages[3]!.id);
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(messages[0]!.turnId).toBe(messages[1]!.turnId);
    expect(messages[2]!.turnId).not.toBe(messages[1]!.turnId);

    const file = messages[0]!.parts[1]!;
    expect(file).toMatchObject({ kind: "attachment", name: "écran.png", mime: "image/png", size: 7 });
    expect(file.kind === "attachment" && readFileSync(file.path, "utf8")).toBe("picture");
    expect(messages[1]!.parts).toMatchObject([
      { kind: "reasoning", text: "Let me look" },
      { kind: "tool", category: "command", title: "Run · npm test", output: "1 failed", status: "error" },
      { kind: "tool", category: "edit", title: "Edit · C:\\work\\é.ts", diff: "--- a/C:/work/é.ts\n+++ b/C:/work/é.ts\n@@ -1 +1 @@\n-a\n+b\n", status: "done" },
      { kind: "tool", category: "mcp", title: "MCP · docs · search", output: "found" },
      { kind: "text", text: "Fixed" },
    ]);
    expect(client.events).toContainEqual({ type: "thread.updated", thread });
  });

  it("only adds what is new the next time, and brings back a thread deleted since", async () => {
    const source = start();
    source.thread({ id: "one", runs: [{ id: "r1", items: [user("a"), reply("b")] }] });
    expect(await Promise.all([client.call("t3.import", {}), client.call("t3.import", {})])).toEqual([{ imported: 1, failed: 0 }, { imported: 1, failed: 0 }]);
    source.thread({ id: "two", runs: [{ id: "r2", items: [user("c")] }] });
    expect(await client.call("t3.import", {})).toEqual({ imported: 1, failed: 0 });
    await client.call("threads.delete", { threadId: (await imported("one")).thread.id });
    expect(await client.call("t3.import", {})).toEqual({ imported: 1, failed: 0 });
    expect(await client.call("threads.list", {})).toHaveLength(2);
    expect(await client.call("projects.list", {})).toHaveLength(1);
  });

  it("uses the project already on the folder, and the threads folder for those without a project", async () => {
    const known = await client.call("projects.create", { name: "Mine", path: work });
    const source = start();
    source.project("none", "No project", join(home, "scratch"));
    source.thread({ id: "in", runs: [{ id: "r1", items: [user("a")] }] });
    source.thread({ id: "out", projectId: "none", runs: [{ id: "r2", items: [user("a")] }] });
    await client.call("t3.import", {});
    const projects = await client.call("projects.list", {});
    expect((await imported("in")).thread.projectId).toBe(known.id);
    expect(projects.find((p) => p.scratch)!.id).toBe((await imported("out")).thread.projectId);
    expect(projects).toHaveLength(2);
  });

  it("archives settled threads, leaves out rolled back turns, and starts a fork with the turns of its source", async () => {
    const source = start();
    const settledAt = "2026-02-01T00:00:00.000Z";
    source.thread({
      id: "source",
      payload: { settledOverride: "settled", settledAt },
      runs: [
        { id: "r1", items: [user("one"), reply("1")] },
        { id: "r2", status: "rolled_back", items: [user("undone")] },
        { id: "r3", items: [user("three")] },
      ],
    });
    source.thread({ id: "fork", forkRunIds: ["r1"], runs: [{ id: "r4", items: [user("other")] }] });
    await client.call("t3.import", {});
    const first = await imported("source");
    expect(first.thread.archivedAt).toBe(Date.parse(settledAt));
    expect(first.messages.map((m) => textOf(m.parts))).toEqual(["one", "1", "three"]);
    expect((await imported("fork")).messages.map((m) => textOf(m.parts))).toEqual(["one", "1", "other"]);
  });

  it("resumes a Claude Code session only while its file and its folder are there", async () => {
    const claude = mkdtempSync(join(tmpdir(), "yume-claude-"));
    vi.stubEnv("CLAUDE_CONFIG_DIR", claude);
    mkdirSync(join(claude, "projects", "work"), { recursive: true });
    writeFileSync(join(claude, "projects", "work", "kept.jsonl"), "");
    const source = start();
    const runs = (id: string) => [{ id, items: [user("a"), reply("b")] }];
    source.thread({ id: "kept", driver: "claudeAgent", sessionId: "kept", runs: runs("r1") });
    source.thread({ id: "erased", driver: "claudeAgent", sessionId: "erased", runs: runs("r2") });
    source.thread({ id: "moved", driver: "claudeAgent", sessionId: "kept", payload: { worktreePath: join(work, "gone") }, runs: runs("r3") });
    await client.call("t3.import", {});
    rmSync(claude, { recursive: true });
    expect((await imported("kept")).thread).toMatchObject({ providerId: "claude-code", providerSessionId: "kept" });
    expect((await imported("erased")).thread).toMatchObject({ providerSessionId: null, sessions: null });
    expect((await imported("moved")).thread).toMatchObject({ providerSessionId: null, cwd: work });
  });

  it("gives the conversation to the default agent when Yume does not have the one of the thread", async () => {
    await client.call("settings.update", { defaultProviderId: "mock" });
    start().thread({ id: "other agent", driver: "opencode", sessionId: "s", runs: [{ id: "r1", items: [user("a"), reply("b")] }] });
    await client.call("t3.import", {});
    const { thread } = await imported("other agent");
    expect(thread).toMatchObject({ providerId: "mock", providerSessionId: null });
    await client.call("threads.send", { threadId: thread.id, text: "Go on" });
    const shared = await vi.waitUntil(() => daemon.store.listEventsOfType(thread.id, "context.shared")[0], 10_000);
    expect(shared.payload).toMatchObject({ shared: true, messages: 2, agents: ["opencode"] });
  });

  it("goes on after a thread it cannot read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const source = start();
    source.thread({ id: "empty", runs: [] });
    source.thread({ id: "good", runs: [{ id: "r1", items: [user("a")] }] });
    expect(await client.call("t3.import", {})).toEqual({ imported: 1, failed: 1 });
  });

  it("reads the messages of an older T3 Code", async () => {
    const source = start("state.sqlite");
    source.attachment("doc-1.txt", "hello");
    source.plainThread("old", "codex", { threadId: "codex-session" }, [
      { role: "user", text: "Hi", attachments: [{ type: "file", id: "doc-1", name: "doc.txt", mimeType: "text/plain" }] },
      { role: "assistant", text: "Hello" },
    ]);
    await client.call("t3.import", {});
    const { thread, messages } = await imported("old");
    expect(thread).toMatchObject({ providerId: "codex", model: "gpt-6", mode: "approval-required", providerSessionId: "codex-session" });
    expect(messages.map((m) => textOf(m.parts))).toEqual(["Hi", "Hello"]);
    expect(messages[0]!.parts[1]).toMatchObject({ kind: "attachment", name: "doc.txt", size: 5 });
  });

  it("reads a thread T3 Code has not converted yet from its older messages", async () => {
    const source = start();
    source.thread({ id: "half", runs: [{ id: "r1", items: [user("last")] }] });
    source.db.prepare("INSERT INTO orchestration_v2_legacy_imports VALUES ('half', NULL)").run();
    source.plainThread("half", "codex", null, [{ role: "user", text: "first" }, { role: "assistant", text: "then" }, { role: "user", text: "last" }]);
    expect(await client.call("t3.status", {})).toEqual({ threads: 1, imported: 0 });
    await client.call("t3.import", {});
    expect((await imported("half")).messages.map((m) => textOf(m.parts))).toEqual(["first", "then", "last"]);
  });
});
