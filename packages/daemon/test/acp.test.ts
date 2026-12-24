import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { McpServerConfig } from "@yume/protocol";
import { afterAll, describe, expect, it } from "vitest";
import { acpMcpServers, AcpUpdateMapper, autoPermission, permissionKey, permissionOutcome, pickMode, runAcpTurn } from "../src/providers/acp.ts";
import type { ApprovalRequest, ProviderEvent, TurnContext } from "../src/providers/types.ts";

const CWD = "/home/dev/projects/demo";
const FAKE_AGENT = fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url));

describe("ACP: mapping session/update (real agy messages, paths anonymized)", () => {
  it("text, reasoning, denied command, file write and usage", () => {
    const events: ProviderEvent[] = [];
    const m = new AcpUpdateMapper(CWD, (e) => events.push(e));
    m.apply({ sessionUpdate: "available_commands_update", availableCommands: [{ name: "goal" }] });
    m.apply({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Creating the file." }, messageId: "step-1" });
    m.apply({
      sessionUpdate: "tool_call",
      toolCallId: "call_1",
      name: "run_command",
      status: "in_progress",
      kind: "execute",
      title: "curl -s https://example.com -o page.html",
      rawInput: { CommandLine: "curl -s https://example.com -o page.html" },
    });
    m.apply({ sessionUpdate: "tool_call_update", toolCallId: "call_1", status: "pending", kind: "execute", title: "curl -s https://example.com -o page.html" });
    m.apply({ sessionUpdate: "tool_call_update", toolCallId: "call_1", status: "failed", rawOutput: "user denied" });
    m.apply({
      sessionUpdate: "tool_call",
      toolCallId: "call_2",
      status: "in_progress",
      kind: "edit",
      title: "File hello.txt",
      locations: [{ path: `${CWD}/hello.txt` }],
      rawInput: { Path: `${CWD}/hello.txt`, Content: "hello" },
    });
    m.apply({
      sessionUpdate: "tool_call_update",
      toolCallId: "call_2",
      status: "completed",
      kind: "edit",
      title: "File hello.txt",
      locations: [{ path: `${CWD}/hello.txt` }],
      content: [{ type: "diff", path: `${CWD}/hello.txt`, newText: "hello" }],
    });
    m.apply({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "The file was created" }, messageId: "step-3" });
    m.apply({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "." }, messageId: "step-3" });
    m.apply({
      sessionUpdate: "usage_update",
      used: 12094,
      size: 1048576,
      _meta: { antigravity: { turnUsage: { inputTokens: 14206, outputTokens: 522, totalTokens: 24059 } } },
    });

    expect(events.filter((e) => e.type === "reasoning.delta")).toHaveLength(1);
    expect(events.filter((e) => e.type === "text.delta").map((e) => (e as { text: string }).text).join("")).toBe("The file was created.");
    const starts = events.filter((e) => e.type === "tool.start") as Extract<ProviderEvent, { type: "tool.start" }>[];
    expect(starts[0]).toMatchObject({ toolId: "call_1", category: "command", title: "Run · curl -s https://example.com -o page.html" });
    const edit = starts.filter((s) => s.toolId === "call_2").at(-1)!;
    expect(edit).toMatchObject({ category: "edit", title: "Edit · hello.txt" });
    expect(edit.diff).toContain("+hello");
    const ends = events.filter((e) => e.type === "tool.end") as Extract<ProviderEvent, { type: "tool.end" }>[];
    expect(ends.map((e) => [e.toolId, e.isError])).toEqual([
      ["call_1", true],
      ["call_2", false],
    ]);
    expect(m.usage).toEqual({ inputTokens: 14206, outputTokens: 522 });
  });

  it("recognizes agy MCP tools and the plan", () => {
    const events: ProviderEvent[] = [];
    const m = new AcpUpdateMapper(CWD, (e) => events.push(e));
    m.apply({ sessionUpdate: "tool_call", toolCallId: "t", kind: "execute", title: "MCP Tool list_projects", status: "completed" });
    m.apply({ sessionUpdate: "plan", entries: [{ content: "Read", status: "completed" }, { content: "Write", status: "pending" }] });
    expect(events[0]).toMatchObject({ type: "tool.start", category: "mcp", title: "MCP · list_projects" });
    expect(events.find((e) => e.type === "tool.end" && e.toolId === "acp-plan")).toMatchObject({ output: "✓ Read\n· Write" });
  });

  it("picks modes, permissions and MCP servers", () => {
    const agy = [{ id: "default" }, { id: "accept-edits" }, { id: "auto" }, { id: "plan" }];
    expect(pickMode("approval-required", agy)).toBe("default");
    expect(pickMode("auto-accept-edits", agy)).toBe("accept-edits");
    expect(pickMode("full-access", agy)).toBe("auto");
    expect(pickMode("full-access", [{ id: "default" }, { id: "yolo" }])).toBe("yolo");

    const edit = (path: string) => ({ kind: "edit", locations: [{ path }] });
    expect(autoPermission("full-access", { kind: "execute" }, CWD)).toBe("allow");
    expect(autoPermission("auto-accept-edits", { kind: "edit" }, CWD)).toBe("allow");
    expect(autoPermission("auto-accept-edits", edit(`${CWD}/src/a.ts`), CWD)).toBe("allow");
    expect(autoPermission("auto-accept-edits", edit("/home/dev/.profile"), CWD)).toBeNull();
    expect(autoPermission("auto-accept-edits", { kind: "execute" }, CWD)).toBeNull();
    expect(autoPermission("approval-required", edit(`${CWD}/src/a.ts`), CWD)).toBeNull();

    const options = [
      { optionId: "allow", kind: "allow_once" },
      { optionId: "deny", kind: "reject_once" },
    ];
    expect(permissionOutcome("allow", options)).toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
    expect(permissionOutcome("deny", options)).toEqual({ outcome: { outcome: "selected", optionId: "deny" } });
    expect(permissionOutcome("cancel", options)).toEqual({ outcome: { outcome: "cancelled" } });

    const servers: McpServerConfig[] = [
      { id: "1", name: "notes", enabled: true, transport: { type: "stdio", command: "node", args: ["s.js"], env: { K: "V" } } },
      { id: "2", name: "web site", enabled: true, transport: { type: "http", url: "https://x/mcp", headers: { A: "b" } } },
    ];
    const yume = { url: "http://127.0.0.1:7420/mcp", token: "t", approvalTool: "x", headers: { Authorization: "Bearer t" } };
    expect(acpMcpServers(servers, yume, true)).toEqual([
      { name: "notes", command: "node", args: ["s.js"], env: [{ name: "K", value: "V" }] },
      { type: "http", name: "web_site", url: "https://x/mcp", headers: [{ name: "A", value: "b" }] },
      { type: "http", name: "yume", url: "http://127.0.0.1:7420/mcp", headers: [{ name: "Authorization", value: "Bearer t" }] },
    ]);
    expect(acpMcpServers(servers, yume, false)).toHaveLength(1);
  });
});

describe("ACP: what a remembered answer covers", () => {
  const key = (call: Record<string, unknown>, title: string) => permissionKey({ toolCallId: "call_7", ...call }, title);

  it("keeps an MCP tool, a command and an unknown tool apart", () => {
    expect(key({ kind: "execute", rawInput: {} }, "MCP · notes search")).toBe("mcp:notes search");
    expect(key({ kind: "execute", rawInput: { command: "ls" } }, "Run · ls")).toBe("acp:execute");
    expect(key({ kind: "execute", rawInput: { command: "ls" } }, "MCP · notes search")).toBe("acp:call_7");
    expect(key({}, "Send a mail")).toBe("acp:other:Send a mail");
  });
});

describe("ACP: full turn with a fake agent", () => {
  const dir = mkdtempSync(join(tmpdir(), "yume-acp-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const turn = async (opts: { mode: TurnContext["mode"]; decision: "allow" | "deny"; prompt?: string; sessionId?: string | null; model?: string | null; image?: boolean; effort?: string | null }) => {
    const events: ProviderEvent[] = [];
    const approvals: ApprovalRequest[] = [];
    const image = join(dir, "capture.png");
    writeFileSync(image, Buffer.from("89504e470d0a1a0a", "hex"));
    await runAcpTurn(
      {
        threadId: "thr",
        turnId: "turn",
        cwd: dir,
        prompt: opts.prompt ?? "List the files",
        model: opts.model ?? null,
        mode: opts.mode,
        effort: opts.effort ?? null,
        sessionId: opts.sessionId ?? null,
        mcpServers: [{ id: "1", name: "notes", enabled: true, transport: { type: "stdio", command: "node" } }],
        attachments: opts.image ? [{ name: "capture.png", mime: "image/png", size: 8, path: image, isImage: true }] : [],
        yumeMcp: { url: "http://127.0.0.1:1/mcp", token: "t", approvalTool: "x", headers: { Authorization: "Bearer t" } },
        scratchDir: dir,
        requestApproval: async (req) => {
          approvals.push(req);
          return opts.decision;
        },
        signal: new AbortController().signal,
        emit: (e) => events.push(e),
      },
      { launch: { command: process.execPath, args: [FAKE_AGENT] }, loginHint: "sign in", clientVersion: "test" },
    );
    const text = events.filter((e) => e.type === "text.delta").map((e) => (e as { text: string }).text).join("");
    return { events, approvals, text };
  };

  it("relays approval, injects MCP servers, sets mode and model, sends images", async () => {
    const { events, approvals, text } = await turn({ mode: "approval-required", decision: "allow", model: "fake-large", image: true });
    expect(approvals).toEqual([{ toolName: "acp:execute", toolId: "call_1", title: "Run · ls -1", input: { CommandLine: "ls -1" } }]);
    expect(text).toContain("decision=allow");
    expect(text).toContain("mcp=notes:stdio,yume:http");
    expect(text).toContain("mode=default model=fake-large");
    expect(text).toContain("images=1");
    expect(events.find((e) => e.type === "session")).toMatchObject({ sessionId: "sess-1" });
    expect(events.find((e) => e.type === "usage")).toMatchObject({ usage: { inputTokens: 12, outputTokens: 34 } });
    expect(events.find((e) => e.type === "tool.start" && e.toolId === "call_2")).toMatchObject({ category: "edit", title: "Edit · notes.md" });
  });

  it("never asks about a tool that only touches Yume", async () => {
    const free = await turn({ mode: "approval-required", decision: "deny", prompt: "Call create_artifact" });
    expect(free.approvals).toEqual([]);
    expect(free.text).toContain("decision=allow");
    const other = await turn({ mode: "approval-required", decision: "deny", prompt: "Call create_thread" });
    expect(other.approvals.map((a) => a.title)).toEqual(["MCP · yume create_thread"]);
    // Remembered, it says nothing of the commands, which this agent announces the same way.
    expect(other.approvals.map((a) => a.toolName)).toEqual(["mcp:yume create_thread"]);
  });

  it("auto-edit asks for a command", async () => {
    const { approvals, text } = await turn({ mode: "auto-accept-edits", decision: "deny" });
    expect(approvals.map((a) => a.title)).toEqual(["Run · ls -1"]);
    expect(text).toContain("decision=deny");
  });

  it("sets the thinking level the model offers and learns the levels", async () => {
    // Default model: levels read from the session, level set through its config option.
    const auto = await turn({ mode: "full-access", decision: "allow", effort: "low" });
    expect(auto.text).toContain("model=fake-small thought=low");
    expect(auto.events.find((e) => e.type === "efforts")).toEqual({ type: "efforts", model: "", efforts: ["low", "medium"] });

    // Switched through `session/set_model`: levels unknown, the agent checks the level itself.
    const large = await turn({ mode: "full-access", decision: "allow", model: "fake-large", effort: "high" });
    expect(large.text).toContain("model=fake-large thought=high");
    expect(large.events.some((e) => e.type === "efforts")).toBe(false);

    // Model without a thinking level: nothing is set, and the agent's answer is remembered.
    const plain = await turn({ mode: "full-access", decision: "allow", model: "fake-plain", effort: "low" });
    expect(plain.text).toContain("model=fake-plain thought=-");
    expect(plain.events.find((e) => e.type === "efforts")).toEqual({ type: "efforts", model: "fake-plain", efforts: [] });

    // No effort chosen: the agent keeps its own level.
    const kept = await turn({ mode: "full-access", decision: "allow" });
    expect(kept.text).toContain("model=fake-small thought=medium");
  });

  it("denies on user decision, auto-accepts in full access, recovers when the session is lost", async () => {
    const denied = await turn({ mode: "approval-required", decision: "deny" });
    expect(denied.text).toContain("decision=deny");
    expect(denied.events.some((e) => e.type === "tool.end" && e.toolId === "call_1" && e.isError)).toBe(true);

    const full = await turn({ mode: "full-access", decision: "deny", sessionId: "sess-old" });
    expect(full.approvals).toHaveLength(0);
    expect(full.text).toContain("decision=allow");
    expect(full.text).toContain("mode=auto");
    // Session unknown to the agent: Yume opens a new session instead of failing.
    expect(full.events.find((e) => e.type === "session")).toMatchObject({ sessionId: "sess-1" });
  });
});
