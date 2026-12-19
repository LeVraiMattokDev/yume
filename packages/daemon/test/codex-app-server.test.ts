import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { CODEX_POLICY, codexMcpConfig, CodexItemMapper, plainCommand, runCodexAppServerTurn } from "../src/providers/codex-app-server.ts";
import type { ApprovalRequest, ProviderEvent, TurnContext } from "../src/providers/types.ts";

const FAKE = fileURLToPath(new URL("./fixtures/fake-codex-app-server.mjs", import.meta.url));

describe("Codex app-server : traduction des notifications", () => {
  it("commande, modification, MCP, plan, texte et usage", () => {
    const cwd = "/home/dev/projets/demo";
    const events: ProviderEvent[] = [];
    const m = new CodexItemMapper(cwd, (e) => events.push(e));
    const cmd = { type: "commandExecution", id: "e1", command: "/bin/bash -lc 'cat README.md'", commandActions: [{ type: "read", command: "cat README.md", name: "README.md", path: "README.md" }], status: "inProgress" };
    m.notification("item/started", { item: cmd });
    m.notification("item/completed", { item: { ...cmd, status: "completed", aggregatedOutput: "# Demo\n", exitCode: 0 } });
    m.notification("item/started", { item: { type: "fileChange", id: "p1", status: "inProgress", changes: [{ path: `${cwd}/src/a.ts`, kind: { type: "add" }, diff: "export const a = 1;\n" }] } });
    m.notification("item/completed", { item: { type: "fileChange", id: "p1", status: "completed", changes: [{ path: `${cwd}/src/a.ts`, kind: { type: "add" }, diff: "export const a = 1;\n" }] } });
    m.notification("item/agentMessage/delta", { itemId: "m1", delta: "Bonjour" });
    m.notification("item/completed", { item: { type: "agentMessage", id: "m1", text: "Bonjour" } });
    m.notification("item/completed", { item: { type: "agentMessage", id: "m2", text: "Fini." } });
    m.notification("thread/tokenUsage/updated", { tokenUsage: { last: { inputTokens: 10, outputTokens: 2 } } });
    m.notification("thread/tokenUsage/updated", { tokenUsage: { last: { inputTokens: 14, outputTokens: 3 } } });

    expect(events[0]).toMatchObject({ type: "tool.start", toolId: "e1", title: "Commande · cat README.md", category: "read" });
    expect(events[1]).toMatchObject({ type: "tool.end", toolId: "e1", output: "# Demo\n", isError: false });
    const patch = events.find((e) => e.type === "tool.end" && e.toolId === "p1") as { diff?: string; output?: string };
    expect(patch.output).toBe("add src/a.ts");
    expect(patch.diff).toBe("--- /dev/null\n+++ b/src/a.ts\n@@ -0,0 +1,1 @@\n+export const a = 1;\n");
    const text = events.filter((e) => e.type === "text.delta").map((e) => (e as { text: string }).text).join("");
    expect(text).toBe("Bonjour\n\nFini.");
    expect(m.usage).toEqual({ inputTokens: 14, outputTokens: 5 });
  });

  it("politiques, serveurs MCP et commandes", () => {
    expect(CODEX_POLICY["approval-required"]).toEqual({ approvalPolicy: "untrusted", sandbox: "read-only" });
    expect(CODEX_POLICY["full-access"]).toEqual({ approvalPolicy: "never", sandbox: "danger-full-access" });
    expect(plainCommand("/bin/bash -lc 'ls -1'")).toBe("ls -1");
    expect(plainCommand("git status")).toBe("git status");
    expect(
      codexMcpConfig({
        mcpServers: [{ id: "1", name: "Carnet perso", enabled: true, transport: { type: "stdio", command: "node", args: ["s.js"] } }],
        yumeMcp: { url: "http://127.0.0.1:7420/mcp", token: "t", approvalTool: "x", headers: { Authorization: "Bearer t" } },
      }),
    ).toEqual({
      "mcp_servers.carnet_perso": { command: "node", args: ["s.js"] },
      "mcp_servers.yume": { url: "http://127.0.0.1:7420/mcp", http_headers: { Authorization: "Bearer t" } },
    });
  });
});

describe("Codex app-server : tour complet avec un serveur factice", () => {
  const dir = mkdtempSync(join(tmpdir(), "yume-codex-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const turn = async (opts: { mode: TurnContext["mode"]; decision: "allow" | "deny"; sessionId?: string | null; prompt?: string; abortAfterMs?: number }) => {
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
        prompt: opts.prompt ?? "Range le dossier",
        model: "gpt-test",
        mode: opts.mode,
        sessionId: opts.sessionId ?? null,
        mcpServers: [{ id: "1", name: "carnet", enabled: true, transport: { type: "stdio", command: "node" } }],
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

  it("demande l'accord pour la commande et la modification, injecte MCP, modèle et images", async () => {
    const { events, approvals, text } = await turn({ mode: "approval-required", decision: "allow" });
    expect(approvals.map((a) => a.toolName)).toEqual(["shell", "file_change"]);
    expect(approvals[0]?.title).toBe("Commande · ls -1");
    expect(approvals[1]?.title).toBe("Modification · notes.md");
    expect(text).toContain("Commentaire.\n\npolicy=untrusted sandbox=read-only model=gpt-test mcp=carnet,yume cmd=accept file=accept images=1 resumed=false");
    expect(events.find((e) => e.type === "session")).toMatchObject({ sessionId: "thr-neuf" });
    expect(events.find((e) => e.type === "usage")).toMatchObject({ usage: { inputTokens: 150, outputTokens: 12 } });
    expect(events.find((e) => e.type === "tool.end" && e.toolId === "codex-plan")).toMatchObject({ output: "› Lister\n· Écrire" });
    expect(events.find((e) => e.type === "tool.end" && e.toolId === "mcp-1")).toMatchObject({ output: "demo" });
    expect(events.find((e) => e.type === "tool.start" && e.toolId === "exec-1")).toMatchObject({ category: "search" });
  });

  it("refus, accès complet, reprise de thread et thread perdu", async () => {
    const denied = await turn({ mode: "approval-required", decision: "deny", sessionId: "thr-connu" });
    expect(denied.text).toContain("cmd=decline file=decline");
    expect(denied.text).toContain("resumed=true");
    expect(denied.events.find((e) => e.type === "tool.end" && e.toolId === "exec-1")).toMatchObject({ isError: true });

    const full = await turn({ mode: "full-access", decision: "deny", sessionId: "thr-perdu" });
    expect(full.approvals).toHaveLength(0);
    expect(full.text).toContain("policy=never sandbox=danger-full-access");
    expect(full.events.find((e) => e.type === "session")).toMatchObject({ sessionId: "thr-neuf" });
  });

  it("s'interrompt proprement", async () => {
    const t0 = Date.now();
    const r = await turn({ mode: "auto-accept-edits", decision: "allow", prompt: "attends", abortAfterMs: 300 });
    expect(Date.now() - t0).toBeLessThan(4000);
    expect(r.text).toBe("");
  });
});
