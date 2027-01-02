#!/usr/bin/env node
// Fake `codex app-server` for tests: line-by-line JSON-RPC, fixed scenario.
import { createInterface } from "node:readline";

const send = (m) => process.stdout.write(JSON.stringify(m) + "\n");
const notify = (method, params) => send({ method, params });
let nextId = 1000;
const waiting = new Map();
const ask = (method, params) =>
  new Promise((resolve) => {
    const id = nextId++;
    waiting.set(id, resolve);
    send({ id, method, params });
  });

let thread = null;
let resumed = false;
let interrupt = null;

async function playTurn(turnId, params) {
  const base = { threadId: thread.id, turnId };
  const text = params.input.find((i) => i.type === "text")?.text ?? "";
  const images = params.input.filter((i) => i.type === "localImage").length;
  if (text.includes("wait")) {
    await new Promise((r) => (interrupt = r));
    notify("turn/completed", { threadId: thread.id, turn: { id: turnId, status: "interrupted", error: null } });
    return;
  }
  notify("turn/plan/updated", { ...base, explanation: null, plan: [{ step: "List", status: "inProgress" }, { step: "Write", status: "pending" }] });
  const cmd = { type: "commandExecution", id: "exec-1", command: "/bin/bash -lc 'ls -1'", cwd: thread.cwd, status: "inProgress", commandActions: [{ type: "listFiles", command: "ls -1", path: null }], aggregatedOutput: null, exitCode: null };
  notify("item/started", { ...base, item: cmd });
  const reason = text.includes("unsandboxed") ? "retry without sandbox" : null;
  let cmdDecision = "auto";
  if (thread.approvalPolicy === "untrusted") cmdDecision = (await ask("item/commandExecution/requestApproval", { ...base, itemId: "exec-1", command: cmd.command, cwd: thread.cwd, reason })).decision;
  const ran = cmdDecision === "auto" || cmdDecision === "accept";
  notify("item/completed", { ...base, item: { ...cmd, status: ran ? "completed" : "declined", aggregatedOutput: ran ? "notes.md\n" : null, exitCode: ran ? 0 : null } });

  const change = { type: "fileChange", id: "patch-1", status: "inProgress", changes: [{ path: `${thread.cwd}/${text.includes("outside") ? "../" : ""}notes.md`, kind: { type: "update", move_path: null }, diff: "@@ -1 +1 @@\n-before\n+after\n" }] };
  notify("item/started", { ...base, item: change });
  let fileDecision = "auto";
  if (thread.approvalPolicy !== "never") fileDecision = (await ask("item/fileChange/requestApproval", { ...base, itemId: "patch-1", reason })).decision;
  notify("item/completed", { ...base, item: { ...change, status: fileDecision === "decline" ? "declined" : "completed" } });

  const mcp = { type: "mcpToolCall", id: "mcp-1", server: "yume", tool: "list_projects", status: "inProgress", arguments: {}, result: null, error: null };
  notify("item/started", { ...base, item: mcp });
  if (text.includes("notes")) for (const tool of ["search", "erase"]) await ask("mcpServer/elicitation/request", { ...base, serverName: "notes", mode: "form", message: `Allow ${tool}?`, requestedSchema: { type: "object", properties: {} } });
  notify("item/completed", { ...base, item: { ...mcp, status: "completed", result: { content: [{ type: "text", text: "demo" }, { type: "image", data: "AAAA", mimeType: "image/png" }] } } });

  notify("item/reasoning/summaryTextDelta", { ...base, itemId: "r-1", delta: "Thinking.", summaryIndex: 0 });
  notify("item/completed", { ...base, item: { type: "agentMessage", id: "m-1", text: "Commentary.", phase: "commentary" } });
  const servers = Object.keys(thread.config ?? {}).map((k) => k.replace("mcp_servers.", "")).join(",");
  const reply = `policy=${thread.approvalPolicy} sandbox=${thread.sandbox} model=${thread.model ?? "-"} mcp=${servers} cmd=${cmdDecision} file=${fileDecision} images=${images} resumed=${resumed} effort=${params.effort ?? "-"}${thread.developerInstructions ? ` developer=[${thread.developerInstructions}]` : ""}${text.startsWith("<yume_note>") ? ` input=[${text}]` : ""}`;
  notify("item/started", { ...base, item: { type: "agentMessage", id: "m-2", text: "" } });
  for (const part of reply.match(/[\s\S]{1,20}/g)) notify("item/agentMessage/delta", { ...base, itemId: "m-2", delta: part });
  notify("item/completed", { ...base, item: { type: "agentMessage", id: "m-2", text: reply } });
  notify("thread/tokenUsage/updated", { ...base, tokenUsage: { total: {}, last: { inputTokens: 120, outputTokens: 7 } } });
  notify("thread/tokenUsage/updated", { ...base, tokenUsage: { total: {}, last: { inputTokens: 150, outputTokens: 5 } } });
  notify("turn/completed", { threadId: thread.id, turn: { id: turnId, status: "completed", error: null } });
}

createInterface({ input: process.stdin }).on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method === undefined) {
    waiting.get(msg.id)?.(msg.result);
    waiting.delete(msg.id);
    return;
  }
  const { id, method, params } = msg;
  switch (method) {
    case "initialize":
      return send({ id, result: { userAgent: "fake", codexHome: "/tmp", platformFamily: "unix", platformOs: "linux" } });
    case "initialized":
      return;
    case "thread/resume":
      if (params.threadId === "thr-silent") return;
      if (params.threadId !== "thr-known") return send({ id, error: { code: -32600, message: "thread not found" } });
      resumed = true;
      thread = { ...params, id: params.threadId };
      return send({ id, result: { thread: { id: thread.id }, model: params.model ?? "fake-codex" } });
    case "config/read":
      if (process.env.FAKE_CODEX_NO_CONFIG) return send({ id, error: { code: -32601, message: "config/read unavailable" } });
      return send({ id, result: { config: { developer_instructions: "Be brief." } } });
    case "thread/start":
      thread = { ...params, id: "thr-new" };
      return send({ id, result: { thread: { id: thread.id }, model: params.model ?? "fake-codex" } });
    case "turn/start": {
      if (process.env.FAKE_CODEX_REJECT_START) return send({ id, error: { code: -32602, message: "turn/start rejected" } });
      const turnId = "turn-1";
      send({ id, result: { turn: { id: turnId, status: "inProgress" } } });
      void playTurn(turnId, params);
      return;
    }
    case "turn/interrupt":
      send({ id, result: {} });
      interrupt?.();
      return;
    default:
      return send({ id, error: { code: -32601, message: `unknown: ${method}` } });
  }
});
