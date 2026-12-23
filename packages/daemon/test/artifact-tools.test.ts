import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { ARTIFACT_WRITES, EXECUTION_MODES, type Message, type MessagePart } from "@yume/protocol";
import { applyEdits, describeArtifactCall } from "../src/mcp/artifact-tools.ts";
import { CLAUDE_FREE_TOOLS } from "../src/mcp/free-tools.ts";
import { THREAD_HEADER } from "../src/mcp/yume-server.ts";
import { startDaemon, until, type TestDaemon } from "./fixtures/daemon.ts";

describe("edits", () => {
  const page = "<ul>\n  <li>One</li>\n  <li>Two</li>\n</ul>";

  it("replaces each text once, in order, with nothing special in it", () => {
    expect(applyEdits(page, [{ old: "One", new: "$& $1" }, { old: "$& $1</li>", new: "Uno</li>" }])).toBe(page.replace("One", "Uno"));
  });

  it("says which one failed, and why", () => {
    const failing = (old: string) => () => applyEdits(page, [{ old: "One", new: "Uno" }, { old, new: "" }]);
    expect(failing("Three")).toThrow("Edit 2 of 2: old is not in the content. Nothing was changed.");
    expect(failing("</li>\n<li>")).toThrow("old is there with other spaces or line breaks");
    expect(failing("<li>")).toThrow("old is there 2 times (lines 2, 3)");
  });

  it("words its refusal at once, however long and repetitive the text", () => {
    const started = performance.now();
    expect(() => applyEdits("a ".repeat(200_000), [{ old: `${"a ".repeat(20_000)}b`, new: "" }])).toThrow("old is not in the content");
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("does not look for every place of a text that is everywhere", () => {
    const long = "a\n".repeat(400_000);
    const started = performance.now();
    expect(() => applyEdits(long, [{ old: "a", new: "b" }])).toThrow("more than 10 times (first on lines 1, 2, 3, 4, 5, 6, 7, 8, 9, 10)");
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("calls kept in a thread", () => {
  const input = { title: "Menu", kind: "html", content: "x".repeat(1000) };

  it("have one name for every agent, and no content", () => {
    const calls = [
      { toolId: "toolu_1", name: "mcp__yume__create_artifact", title: "MCP · yume · create_artifact" },
      { toolId: "item_1", name: "mcp", title: "MCP · yume · create_artifact" },
      { toolId: "call_1", name: "yume create_artifact", title: "MCP · yume create_artifact" },
      { toolId: "mcp_yume_create_artifact-17", name: "other", title: JSON.stringify(input) },
    ];
    for (const call of calls) {
      expect(describeArtifactCall({ ...call, input })).toEqual({ name: ARTIFACT_WRITES.create, title: "Artifact · Menu", input: { title: "Menu", kind: "html" } });
    }
  });

  it("leave the others alone", () => {
    for (const title of ["MCP · yume · read_artifact", "MCP · notes · create_artifact", "Run · create_artifact"]) {
      expect(describeArtifactCall({ toolId: "1", name: "mcp", title, input })).toBeNull();
    }
  });
});

describe("artifact tools", () => {
  let daemon: TestDaemon;
  let ui: Awaited<ReturnType<TestDaemon["connect"]>>;
  let projectId: string;

  beforeAll(async () => {
    daemon = await startDaemon();
    ui = await daemon.connect();
    projectId = (await ui.call("projects.create", { name: "shop", path: daemon.dir })).id;
  });
  afterAll(() => daemon.stop());

  const newThread = async (mode: (typeof EXECUTION_MODES)[number] = "approval-required") => (await ui.call("threads.create", { projectId, providerId: "mock", mode })).id;

  /** Sends a message and waits for the parts of the reply. */
  const ask = async (threadId: string, text: string): Promise<MessagePart[]> => {
    const { messageId } = daemon.turns.send(threadId, text);
    const reply = await until<Message>("the reply", () => daemon.store.listMessages(threadId).find((m) => m.id === messageId && m.state !== "streaming"));
    return reply.parts;
  };

  /** A tool called as the agent of a thread would, outside a turn. */
  const agentOf = async (threadId?: string) => {
    const client = new Client({ name: "test", version: "1" });
    const headers = { Authorization: `Bearer ${"t".repeat(43)}`, ...(threadId ? { [THREAD_HEADER]: threadId } : {}) };
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${daemon.port}/mcp`), { requestInit: { headers } }));
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args });
      return { text: (result.content as { text: string }[]).map((c) => c.text).join("\n"), isError: Boolean(result.isError) };
    };
    return { client, call };
  };

  it("makes one without a question in the three modes, and keeps its content out of the thread", async () => {
    for (const mode of EXECUTION_MODES) {
      const threadId = await newThread(mode);
      const parts = await ask(threadId, "Make me a winter page");
      expect(parts.map((p) => p.kind)).toEqual(["text", "tool", "artifact", "text"]);
      expect(parts[1]).toMatchObject({ name: ARTIFACT_WRITES.create, title: "Artifact · Winter at Chochin", status: "done" });
      expect(JSON.stringify(parts)).not.toContain("<!doctype");
      expect(JSON.stringify(daemon.store.listEvents(threadId))).not.toContain("<!doctype");
    }
  });

  it("improves it with edits, in the same thread", async () => {
    const threadId = await newThread();
    await ask(threadId, "Make me a winter page");
    for (const request of ["Add some snow", "And the evenings"]) {
      const parts = await ask(threadId, request);
      expect(parts.find((p) => p.kind === "tool")).toMatchObject({ name: ARTIFACT_WRITES.update, status: "done" });
    }
    const [artifact] = await ui.call("artifacts.list", { threadId });
    expect(artifact).toMatchObject({ version: 3 });
    expect((await ui.call("artifacts.versions", { artifactId: artifact!.id })).map((v) => v.note)).toEqual([null, "Snow falls at night", "The workshop evenings, under the lanterns"]);
  });

  it("only changes the artifacts of its own thread, and says which they are", async () => {
    const mine = await agentOf(await newThread());
    const other = await agentOf(await newThread());
    const made = await mine.call("create_artifact", { title: "Menu", kind: "html", content: "<h1>Menu</h1>" });
    const id = /art_[\w-]+/.exec(made.text)![0];
    expect(await other.call("update_artifact", { id, content: "<h1>Mine</h1>" })).toEqual({ isError: true, text: `No artifact ${id} in this conversation.\nIt has none yet.` });
    expect((await mine.call("update_artifact", { id: "art_lost", content: "x" })).text).toContain(`- ${id}: "Menu" (html), version 1`);
    expect(await other.call("read_artifact", { id })).toMatchObject({ isError: true });
  });

  it("reads the artifacts of its sub-threads without changing them", async () => {
    const parentId = await newThread();
    const start = async (parentThreadId: string) => (await ui.call("threads.create", { projectId, providerId: "mock", parentThreadId })).id;
    const childId = await start(parentId);
    const [parent, child, grandchild] = await Promise.all([agentOf(parentId), agentOf(childId), agentOf(await start(childId))]);
    const made = await grandchild.call("create_artifact", { title: "Menu", kind: "html", content: "<h1>Menu</h1>" });
    const id = /art_[\w-]+/.exec(made.text)![0];
    for (const reader of [parent, child]) expect((await reader.call("read_artifact", { id })).text).toContain("<h1>Menu</h1>");
    expect(await parent.call("update_artifact", { id, content: "<h1>Mine</h1>" })).toMatchObject({ isError: true });

    const own = await parent.call("create_artifact", { title: "Plan", kind: "markdown", content: "# Plan" });
    expect(await child.call("read_artifact", { id: /art_[\w-]+/.exec(own.text)![0] })).toMatchObject({ isError: true });
  });

  it("refuses what would not be a version", async () => {
    const { call } = await agentOf(await newThread());
    expect((await call("create_artifact", { title: "Logo", kind: "svg", content: "a circle" })).text).toContain("one <svg> element");
    const id = /art_[\w-]+/.exec((await call("create_artifact", { title: "Menu", kind: "html", content: "<h1>Menu</h1>" })).text)![0];
    expect((await call("update_artifact", { id })).text).toBe("Give either edits or content.");
    expect((await call("update_artifact", { id, edits: [{ old: "Menu", new: "Menu" }] })).text).toContain("Nothing changed");
    expect(await call("read_artifact", { id, version: 2 })).toEqual({ isError: true, text: "Version not found" });
  });

  it("takes a very large content", async () => {
    const { call } = await agentOf(await newThread());
    const content = `${"0123456789".repeat(99_999)}\n`;
    const id = /art_[\w-]+/.exec((await call("create_artifact", { title: "Numbers", kind: "code", content })).text)![0];
    expect((await ui.call("artifacts.get", { artifactId: id })).version.content).toBe(content);
  });

  it("is there for the agent of a thread only, and Claude Code is never asked about it", async () => {
    const names = async (threadId?: string) => (await (await agentOf(threadId)).client.listTools()).tools.map((t) => t.name);
    const threadId = await newThread();
    expect(await names(threadId)).toContain("create_artifact");
    expect(await names()).not.toContain("create_artifact");
    const { call } = await agentOf(threadId);
    for (const tool_name of CLAUDE_FREE_TOOLS) expect(JSON.parse((await call("approval_prompt", { tool_name, input: {} })).text)).toMatchObject({ behavior: "allow" });
  });
});
