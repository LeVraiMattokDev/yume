#!/usr/bin/env node
// Faux `codex app-server` pour les tests : JSON-RPC ligne à ligne, scénario fixe.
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
  if (text.includes("attends")) {
    await new Promise((r) => (interrupt = r));
    notify("turn/completed", { threadId: thread.id, turn: { id: turnId, status: "interrupted", error: null } });
    return;
  }
  notify("turn/plan/updated", { ...base, explanation: null, plan: [{ step: "Lister", status: "inProgress" }, { step: "Écrire", status: "pending" }] });
  const cmd = { type: "commandExecution", id: "exec-1", command: "/bin/bash -lc 'ls -1'", cwd: thread.cwd, status: "inProgress", commandActions: [{ type: "listFiles", command: "ls -1", path: null }], aggregatedOutput: null, exitCode: null };
  notify("item/started", { ...base, item: cmd });
  let cmdDecision = "auto";
  if (thread.approvalPolicy === "untrusted") cmdDecision = (await ask("item/commandExecution/requestApproval", { ...base, itemId: "exec-1", command: cmd.command, cwd: thread.cwd })).decision;
  const ran = cmdDecision === "auto" || cmdDecision === "accept";
  notify("item/completed", { ...base, item: { ...cmd, status: ran ? "completed" : "declined", aggregatedOutput: ran ? "notes.md\n" : null, exitCode: ran ? 0 : null } });

  const change = { type: "fileChange", id: "patch-1", status: "inProgress", changes: [{ path: `${thread.cwd}/notes.md`, kind: { type: "update", move_path: null }, diff: "@@ -1 +1 @@\n-avant\n+après\n" }] };
  notify("item/started", { ...base, item: change });
  let fileDecision = "auto";
  if (thread.approvalPolicy !== "never") fileDecision = (await ask("item/fileChange/requestApproval", { ...base, itemId: "patch-1", reason: null })).decision;
  notify("item/completed", { ...base, item: { ...change, status: fileDecision === "decline" ? "declined" : "completed" } });

  const mcp = { type: "mcpToolCall", id: "mcp-1", server: "yume", tool: "list_projects", status: "inProgress", arguments: {}, result: null, error: null };
  notify("item/started", { ...base, item: mcp });
  notify("item/completed", { ...base, item: { ...mcp, status: "completed", result: { content: [{ type: "text", text: "demo" }] } } });

  notify("item/reasoning/summaryTextDelta", { ...base, itemId: "r-1", delta: "Je réfléchis.", summaryIndex: 0 });
  notify("item/completed", { ...base, item: { type: "agentMessage", id: "m-1", text: "Commentaire.", phase: "commentary" } });
  const servers = Object.keys(thread.config ?? {}).map((k) => k.replace("mcp_servers.", "")).join(",");
  const reply = `policy=${thread.approvalPolicy} sandbox=${thread.sandbox} model=${thread.model ?? "-"} mcp=${servers} cmd=${cmdDecision} file=${fileDecision} images=${images} resumed=${resumed}`;
  notify("item/started", { ...base, item: { type: "agentMessage", id: "m-2", text: "" } });
  for (const part of reply.match(/.{1,20}/g)) notify("item/agentMessage/delta", { ...base, itemId: "m-2", delta: part });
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
      if (params.threadId !== "thr-connu") return send({ id, error: { code: -32600, message: "thread introuvable" } });
      resumed = true;
      thread = { ...params, id: params.threadId };
      return send({ id, result: { thread: { id: thread.id }, model: params.model ?? "fake-codex" } });
    case "thread/start":
      thread = { ...params, id: "thr-neuf" };
      return send({ id, result: { thread: { id: thread.id }, model: params.model ?? "fake-codex" } });
    case "turn/start": {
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
      return send({ id, error: { code: -32601, message: `inconnu: ${method}` } });
  }
});
