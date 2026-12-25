import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { CODEX_POLICY, codexMcpConfig, CodexItemMapper, plainCommand, runCodexAppServerTurn } from "../src/providers/codex-app-server.ts";
import { FREE_TOOLS } from "../src/mcp/free-tools.ts";
import { editsStayIn, isAgentFile } from "../src/providers/edits.ts";
import type { ApprovalRequest, ProviderEvent, TurnContext } from "../src/providers/types.ts";

const FAKE = fileURLToPath(new URL("./fixtures/fake-codex-app-server.mjs", import.meta.url));

describe("Codex app-server: mapping notifications", () => {
  it("command, edit, MCP, plan, text and usage", () => {
    const cwd = "/home/dev/projects/demo";
    const events: ProviderEvent[] = [];
    const m = new CodexItemMapper(cwd, (e) => events.push(e));
    const cmd = { type: "commandExecution", id: "e1", command: "/bin/bash -lc 'cat README.md'", commandActions: [{ type: "read", command: "cat README.md", name: "README.md", path: "README.md" }], status: "inProgress" };
    m.notification("item/started", { item: cmd });
    m.notification("item/completed", { item: { ...cmd, status: "completed", aggregatedOutput: "# Demo\n", exitCode: 0 } });
    m.notification("item/started", { item: { type: "fileChange", id: "p1", status: "inProgress", changes: [{ path: `${cwd}/src/a.ts`, kind: { type: "add" }, diff: "export const a = 1;\n" }] } });
    m.notification("item/completed", { item: { type: "fileChange", id: "p1", status: "completed", changes: [{ path: `${cwd}/src/a.ts`, kind: { type: "add" }, diff: "export const a = 1;\n" }] } });
    m.notification("item/agentMessage/delta", { itemId: "m1", delta: "Hello" });
    m.notification("item/completed", { item: { type: "agentMessage", id: "m1", text: "Hello" } });
    m.notification("item/completed", { item: { type: "agentMessage", id: "m2", text: "Done." } });
    m.notification("thread/tokenUsage/updated", { tokenUsage: { last: { inputTokens: 10, outputTokens: 2 } } });
    m.notification("thread/tokenUsage/updated", { tokenUsage: { last: { inputTokens: 14, outputTokens: 3 } } });

    expect(events[0]).toMatchObject({ type: "tool.start", toolId: "e1", title: "Run · cat README.md", category: "read" });
    expect(events[1]).toMatchObject({ type: "tool.end", toolId: "e1", output: "# Demo\n", isError: false });
    const patch = events.find((e) => e.type === "tool.end" && e.toolId === "p1") as { diff?: string; output?: string };
    expect(patch.output).toBe("add src/a.ts");
    expect(patch.diff).toBe("--- /dev/null\n+++ b/src/a.ts\n@@ -0,0 +1,1 @@\n+export const a = 1;\n");
    const text = events.filter((e) => e.type === "text.delta").map((e) => (e as { text: string }).text).join("");
    expect(text).toBe("Hello\n\nDone.");
    expect(m.usage).toEqual({ inputTokens: 24, outputTokens: 5 });
  });

  it("names a change that only deletes files", () => {
    const m = new CodexItemMapper("/home/dev/demo", () => {});
    const change = (path: string, type: string) => ({ path: `/home/dev/demo/${path}`, kind: { type }, diff: "old\n" });
    m.notification("item/started", { item: { type: "fileChange", id: "p1", changes: [change("a.ts", "delete"), change("b.ts", "delete")] } });
    m.notification("item/started", { item: { type: "fileChange", id: "p2", changes: [change("a.ts", "delete"), change("b.ts", "update")] } });
    expect(["p1", "p2"].map((id) => m.titleOf(id))).toEqual(["Delete · a.ts, b.ts", "Edit · a.ts, b.ts"]);
  });

  it("policies, MCP servers and commands", () => {
    expect(CODEX_POLICY["approval-required"]).toEqual({ approvalPolicy: "untrusted", sandbox: "workspace-write" });
    expect(CODEX_POLICY["auto-accept-edits"]).toEqual({ approvalPolicy: "untrusted", sandbox: "workspace-write" });
    expect(CODEX_POLICY["full-access"]).toEqual({ approvalPolicy: "never", sandbox: "danger-full-access" });
    expect(plainCommand("/bin/bash -lc 'ls -1'")).toBe("ls -1");
    expect(plainCommand("git status")).toBe("git status");
    const powershell = '"C:\\\\WINDOWS\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe"';
    expect(plainCommand(`${powershell} -NoProfile -Command "Get-Content \\"a b.md\\""`)).toBe('Get-Content "a b.md"');
    expect(plainCommand(`${powershell} -Command 'rg -n todo src'`)).toBe("rg -n todo src");
    expect(plainCommand("pwsh -c ls")).toBe("ls");
    expect(plainCommand("powershell.exe -File build.ps1")).toBe("powershell.exe -File build.ps1");
    expect(
      codexMcpConfig({
        mcpServers: [{ id: "1", name: "personal_notes", enabled: true, transport: { type: "stdio", command: "node", args: ["s.js"], cwd: "/srv/notes" } }],
        yumeMcp: { url: "http://127.0.0.1:7420/mcp", token: "t", approvalTool: "x", headers: { Authorization: "Bearer t" } },
      }),
    ).toEqual({
      "mcp_servers.personal_notes": { command: "node", args: ["s.js"], cwd: "/srv/notes" },
      "mcp_servers.yume": { url: "http://127.0.0.1:7420/mcp", http_headers: { Authorization: "Bearer t" }, tool_timeout_sec: 3700, tools: Object.fromEntries(FREE_TOOLS.map((name) => [name, { approval_mode: "approve" }])) },
    });
  });
});

describe("Codex app-server: full turn with a fake server", () => {
  const dir = mkdtempSync(join(tmpdir(), "yume-codex-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const turn = async (opts: { mode: TurnContext["mode"]; decision: "allow" | "deny"; sessionId?: string | null; prompt?: string; abortAfterMs?: number; effort?: string | null }) => {
    const events: ProviderEvent[] = [];
    const approvals: ApprovalRequest[] = [];
    const image = join(dir, "capture.png");
    writeFileSync(image, Buffer.from("89504e470d0a1a0a", "hex"));
    const ac = new AbortController();
    if (opts.abortAfterMs) setTimeout(() => ac.abort(), opts.abortAfterMs);
    await runCodexAppServerTurn(
      {
        threadId: "thr",
        turnId: "turn",
        cwd: dir,
        prompt: opts.prompt ?? "Tidy up the folder",
        model: "gpt-test",
        mode: opts.mode,
        effort: opts.effort ?? null,
        sessionId: opts.sessionId ?? null,
        mcpServers: [{ id: "1", name: "notes", enabled: true, transport: { type: "stdio", command: "node" } }],
        attachments: [{ name: "capture.png", mime: "image/png", size: 8, path: image, isImage: true }],
        yumeMcp: { url: "http://127.0.0.1:1/mcp", token: "t", approvalTool: "x", headers: { Authorization: "Bearer t" } },
        scratchDir: dir,
        requestApproval: async (req) => {
          approvals.push(req);
          return opts.decision;
        },
        signal: ac.signal,
        emit: (e) => events.push(e),
      },
      { launch: { command: process.execPath, args: [FAKE] }, clientVersion: "test" },
    );
    const text = events.filter((e) => e.type === "text.delta").map((e) => (e as { text: string }).text).join("");
    return { events, approvals, text };
  };

  it("asks consent for the command and the edit, injects MCP, model and images", async () => {
    const { events, approvals, text } = await turn({ mode: "approval-required", decision: "allow" });
    expect(approvals.map((a) => [a.toolName, a.toolId])).toEqual([["shell", "exec-1"], ["file_change", "patch-1"]]);
    expect(approvals[0]?.title).toBe("Run · ls -1");
    expect(approvals[1]?.title).toBe("Edit · notes.md");
    expect(text).toContain("Commentary.\n\npolicy=untrusted sandbox=workspace-write model=gpt-test mcp=notes,yume cmd=accept file=accept images=1 resumed=false effort=-");
    expect(events.find((e) => e.type === "session")).toMatchObject({ sessionId: "thr-new" });
    expect(events.find((e) => e.type === "usage")).toMatchObject({ usage: { inputTokens: 270, outputTokens: 12 } });
    expect(events.find((e) => e.type === "tool.end" && e.toolId === "codex-plan")).toMatchObject({ output: "› List\n· Write" });
    expect(events.find((e) => e.type === "tool.end" && e.toolId === "mcp-1")).toMatchObject({ output: "demo" });
    expect(events.find((e) => e.type === "tool.start" && e.toolId === "exec-1")).toMatchObject({ category: "search" });
  });

  it("tells the MCP tools apart in what a remembered answer covers", async () => {
    const { approvals } = await turn({ mode: "auto-accept-edits", decision: "allow", prompt: "Search the notes" });
    expect(approvals.map((a) => a.toolName)).toEqual(["shell", "mcp:notes:Allow search?", "mcp:notes:Allow erase?"]);
  });

  it("auto-edit asks for the command, not for an edit in the folder", async () => {
    const allowed = await turn({ mode: "auto-accept-edits", decision: "allow" });
    expect(allowed.approvals.map((a) => a.title)).toEqual(["Run · ls -1"]);
    expect(allowed.text).toContain("policy=untrusted sandbox=workspace-write");
    expect(allowed.text).toContain("cmd=accept file=accept");

    const denied = await turn({ mode: "auto-accept-edits", decision: "deny" });
    expect(denied.text).toContain("cmd=decline file=accept");
  });

  it("auto-edit still asks for a patch that leaves the folder or the sandbox", async () => {
    const outside = await turn({ mode: "auto-accept-edits", decision: "deny", prompt: "Write outside" });
    expect(outside.approvals.map((a) => a.toolName)).toEqual(["shell", "file_change"]);
    expect(outside.text).toContain("file=decline");
    const retry = await turn({ mode: "auto-accept-edits", decision: "deny", prompt: "Retry unsandboxed" });
    expect(retry.approvals.map((a) => a.title)).toEqual(["Run · ls -1", "Edit · notes.md (retry without sandbox)"]);
    expect(retry.approvals[0]?.input).toMatchObject({ command: "ls -1", reason: "retry without sandbox" });

    expect(editsStayIn(dir, ["src/a.ts", join(dir, "b.ts"), "..notes.md"])).toBe(true);
    expect(editsStayIn(dir, ["src/a.ts", "../b.ts"])).toBe(false);
    expect(editsStayIn(dir, [`${dir}-copy/a.ts`])).toBe(false);
    expect(editsStayIn(dir, [])).toBe(false);
  });

  it("knows the files an agent takes its orders from, whatever Windows calls them", () => {
    for (const path of ["AGENTS.md", "sub/agents.override.md", "CLAUDE.md", ".codex/config.toml", "AGENTS.md::$DATA", "AGENTS.md."]) expect(isAgentFile(dir, path), path).toBe(true);
    for (const path of ["notes.md", "agents.txt", "sub/my agents.md"]) expect(isAgentFile(dir, path), path).toBe(false);
  });

  it("denial, full access, thread resume and lost thread", async () => {
    const denied = await turn({ mode: "approval-required", decision: "deny", sessionId: "thr-known" });
    expect(denied.text).toContain("cmd=decline file=decline");
    expect(denied.text).toContain("resumed=true");
    expect(denied.events.find((e) => e.type === "tool.end" && e.toolId === "exec-1")).toMatchObject({ isError: true });

    const full = await turn({ mode: "full-access", decision: "deny", sessionId: "thr-lost", effort: "xhigh" });
    expect(full.approvals).toHaveLength(0);
    expect(full.text).toContain("policy=never sandbox=danger-full-access");
    // Reasoning effort goes with `turn/start`.
    expect(full.text).toContain("effort=xhigh");
    expect(full.events.find((e) => e.type === "session")).toMatchObject({ sessionId: "thr-new" });
  });

  it("interrupts cleanly", async () => {
    const t0 = Date.now();
    const r = await turn({ mode: "auto-accept-edits", decision: "allow", prompt: "wait", abortAfterMs: 300 });
    expect(Date.now() - t0).toBeLessThan(4000);
    expect(r.text).toBe("");
  });

  it("stops at once a Codex that hangs before the turn", async () => {
    const t0 = Date.now();
    const r = await turn({ mode: "auto-accept-edits", decision: "allow", sessionId: "thr-silent", abortAfterMs: 300 });
    expect(Date.now() - t0).toBeLessThan(4000);
    expect(r.events.some((e) => e.type === "session")).toBe(false);
  });
});
