#!/usr/bin/env node
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const stateFile = process.env.TEST_VIBE_STATE;
const sessionFile = `${stateFile}.session`;
const trustFile = `${stateFile}.trust.toml`;
const off = JSON.parse(process.env.VIBE_DISABLED_TOOLS ?? "[]");
let cwd = "";
let mode = "auto-approve";
let model = "devstral-small";
let effort = "low";
let resumed = false;
let servers = [];
let pending;
let turns = 0;
const modes = () => ({ currentModeId: mode, availableModes: ["ask", "accept-edits", "auto-approve"].map((id) => ({ id })) });
const options = () => [
  { id: "model", category: "model", type: "select", currentValue: model, options: [
    { value: "devstral-small", name: "Devstral Small", _meta: { thinking_levels: ["low"] } },
    { value: "mistral-test", name: "Mistral Test", _meta: { thinking_levels: ["low", "high"] } },
  ] },
  { id: "thinking", category: "thought_level", type: "select", currentValue: effort, options: (model === "mistral-test" ? ["low", "high"] : ["low"]).map((value) => ({ value })) },
];

const trusted = (folder) => existsSync(trustFile) && readFileSync(trustFile, "utf8").split("untrusted")[0].includes(JSON.stringify(folder));
const trust = () => (trusted(cwd) || !existsSync(join(cwd, "AGENTS.md")) ? { status: trusted(cwd) ? "trusted" : "untrusted", details: null } : {
  status: "untrusted", details: { cwd, detectedFiles: ["AGENTS.md"], repoDetectedFiles: [], settingsPath: trustFile, availableDecisions: ["trust_cwd", "decline"] },
});
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
const update = (update) => send({ method: "session/update", params: { sessionId: "vibe-session", update } });
function finish(shell) {
  turns += 1;
  update({ toolCallId: "shell", kind: "execute", sessionUpdate: "tool_call_update", ...shell });
  update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: `${mode} ${model} ${effort} resumed=${resumed} turn=${turns} ${pending.prompt[0].text}${trusted(cwd) ? " (follows AGENTS.md)" : ""}` } });
  send({ id: pending.id, result: { stopReason: "end_turn", usage: { totalTokens: 46, inputTokens: 12, outputTokens: 34, cachedReadTokens: 5 } } });
  pending = undefined;
}
const input = createInterface({ input: process.stdin });

input.on("line", (line) => {
  const { id, method, params, result } = JSON.parse(line);
  const reply = (result) => send({ id, result });
  const fail = (code, message) => send({ id, error: { code, message } });
  switch (method) {
    case "initialize":
      if (process.argv.length !== 2 || !params.clientCapabilities._meta?.["auth-status-cli-oidc"] ||
          process.env.MISTRAL_API_KEY || process.env.VIBE_AUTH_MECHANISM || !off.includes("cron")) {
        return fail(-32602, "Expected ACP with subscription credentials, and no loops");
      }
      return reply({ protocolVersion: 1, agentInfo: { version: "3.2.9" }, agentCapabilities: {
        loadSession: true, sessionCapabilities: { resume: {}, close: {} }, mcpCapabilities: { http: true }, promptCapabilities: { image: true },
      } });
    case "_auth/status": {
      const authState = readFileSync(stateFile, "utf8");
      if (authState === "unsupported") return fail(-32601, "Unknown method");
      return reply({ authenticated: authState !== "signed_out", authState });
    }
    case "session/resume":
      if (params.sessionId !== "vibe-session" || !existsSync(sessionFile)) return fail(-32002, "Unknown session");
      resumed = true;
      servers = params.mcpServers;
      model = readFileSync(sessionFile, "utf8");
      return reply({ modes: modes(), configOptions: options() });
    case "session/new":
      servers = params.mcpServers;
      cwd = params.cwd;
      return reply({ sessionId: "vibe-session", modes: modes(), configOptions: options(), _meta: { workspace_trust: trust() } });
    case "_trust/status":
      return reply({ trust_status: trusted(params.cwd) ? "trusted" : "untrusted", details: null });
    case "_trust/decision":
      writeFileSync(trustFile, `trusted = [\n    ${JSON.stringify(cwd)},\n]\nuntrusted = []\n`);
      return reply({ trust_status: "trusted", details: null });
    case "session/close":
      // The real one only writes the session down here: stopped before, its last turns are lost.
      if (turns) writeFileSync(sessionFile, model);
      return reply({});
    case "session/set_mode":
      if (process.env.TEST_VIBE_REJECT_MODE) return fail(-32602, "Mode rejected");
      mode = params.modeId;
      return reply({});
    case "session/set_config_option":
      if (params.configId === "model") model = params.value;
      else if (params.configId === "thinking") effort = params.value;
      else return fail(-32602, "Unknown config option");
      return reply({ configOptions: options() });
    case "_account/read":
      return reply({ status: "ready", plan: { kind: "chat", name: "INDIVIDUAL", title: "Pro" }, budget: {
        usagePercentage: 37.5, resetAt: "2027-01-01T00:00:00Z", paygEnabled: false, windows: [{ name: "week", usagePercentage: 81.2, resetsAt: null }],
      } });
    case "session/prompt":
      if (servers[0]?.type !== "http") return fail(-32602, "Expected Yume MCP server");
      pending = { id, prompt: params.prompt };
      update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Thinking" } });
      update({ toolCallId: "shell", title: "bash: echo hello", kind: "execute", rawInput: { command: "echo hello" }, sessionUpdate: "tool_call", status: "in_progress" });
      if (off.includes("bash")) {
        const error = { code: "tool_denied", message: `Tool execution denied by approval policy (${off.join(" ")})` };
        return finish({ status: "failed", rawOutput: { type: "failure", content: [], error } });
      }
      return send({ method: "session/request_permission", id: "approve", params: {
        sessionId: "vibe-session", toolCall: { toolCallId: "shell" }, options: [{ optionId: "allow", kind: "allow_once" }, { optionId: "deny", kind: "reject_once" }],
      } });
    case "session/cancel":
      if (pending) send({ id: pending.id, result: { stopReason: "cancelled" } });
      pending = undefined;
      return;
    case undefined:
      if (id !== "approve" || !pending) return;
      return finish({ status: result?.outcome.optionId === "allow" ? "completed" : "failed" });
    default:
      return fail(-32601, "Unknown method");
  }
});
