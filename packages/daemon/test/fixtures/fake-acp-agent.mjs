// Minimal ACP agent for tests: replays a turn with a command subject to approval.
import { createInterface } from "node:readline";

const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
const sessions = new Map();
let mode = "default";
let model = "fake-small";
let thought = "medium";
/** Thinking levels per model, like `agy acp` ("fake-plain" has none). */
const THOUGHT = { "fake-small": ["low", "medium"], "fake-large": ["low", "medium", "high"], "fake-plain": [] };
const configOptions = () => [
  { id: "model", category: "model", type: "select", currentValue: model, options: Object.keys(THOUGHT).map((value) => ({ value, name: value })) },
  ...(THOUGHT[model].length
    ? [{ id: "thought_level", name: "Thinking Level", category: "thought_level", type: "select", currentValue: thought, options: THOUGHT[model].map((value) => ({ value, name: value })) }]
    : []),
];
let nextId = 1000;
const waiting = new Map();

const update = (sessionId, u) => send({ method: "session/update", params: { sessionId, update: u } });

async function prompt(params) {
  const { sessionId, prompt } = params;
  const text = prompt.filter((b) => b.type === "text").map((b) => b.text).join(" ");
  const images = prompt.filter((b) => b.type === "image").length;
  const tool = /^Call (\w+)/.exec(text)?.[1];
  const title = tool ? `MCP Tool yume ${tool}` : "ls -1";
  const rawInput = tool ? {} : { CommandLine: "ls -1" };
  update(sessionId, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Looking." } });
  update(sessionId, {
    sessionUpdate: "tool_call",
    toolCallId: "call_1",
    kind: "execute",
    title,
    status: "pending",
    rawInput,
  });
  const id = String(nextId++);
  const answer = new Promise((resolve) => waiting.set(id, resolve));
  send({
    id,
    method: "session/request_permission",
    params: {
      sessionId,
      toolCall: { toolCallId: "call_1", kind: "execute", title, rawInput },
      options: [
        { optionId: "allow", name: "Allow", kind: "allow_once" },
        { optionId: "deny", name: "Deny", kind: "reject_once" },
      ],
    },
  });
  const outcome = (await answer).outcome;
  const decision = outcome.outcome === "selected" ? outcome.optionId : "cancelled";
  update(sessionId, {
    sessionUpdate: "tool_call_update",
    toolCallId: "call_1",
    status: decision === "allow" ? "completed" : "failed",
    content: [{ type: "content", content: { type: "text", text: decision === "allow" ? "README.md" : "denied" } }],
  });
  update(sessionId, {
    sessionUpdate: "tool_call",
    toolCallId: "call_2",
    kind: "edit",
    title: "File notes.md",
    status: "completed",
    locations: [{ path: `${sessions.get(sessionId).cwd}/notes.md` }],
    content: [{ type: "diff", path: `${sessions.get(sessionId).cwd}/notes.md`, oldText: "a\n", newText: "a\nb\n" }],
  });
  const s = sessions.get(sessionId);
  const mcp = s.mcpServers.map((m) => `${m.name}:${m.type ?? "stdio"}`).join(",");
  update(sessionId, {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: `mode=${mode} model=${model} thought=${THOUGHT[model].length ? thought : "-"} mcp=${mcp} decision=${decision} images=${images} turns=${++s.turns} text=${text.split("\n")[0]}` },
  });
  return { stopReason: "end_turn", usage: { inputTokens: 12, outputTokens: 34 } };
}

createInterface({ input: process.stdin }).on("line", async (line) => {
  const msg = JSON.parse(line);
  if (msg.method === undefined) {
    waiting.get(String(msg.id))?.(msg.result);
    return;
  }
  const reply = (result) => send({ id: msg.id, result });
  switch (msg.method) {
    case "initialize":
      return reply({
        protocolVersion: 1,
        agentCapabilities: { loadSession: false, promptCapabilities: { image: true }, sessionCapabilities: { resume: {} }, mcpCapabilities: { http: !process.env.FAKE_ACP_NO_HTTP } },
        agentInfo: { name: "Fake agent", version: "1.0.0" },
      });
    case "session/new": {
      const sessionId = `sess-${sessions.size + 1}`;
      sessions.set(sessionId, { cwd: msg.params.cwd, mcpServers: msg.params.mcpServers, turns: 0 });
      return reply({
        sessionId,
        modes: { currentModeId: "default", availableModes: [{ id: "default" }, { id: "accept-edits" }, { id: "auto" }] },
        models: { currentModelId: "fake-small", availableModels: [{ modelId: "fake-small" }, { modelId: "fake-large" }] },
        configOptions: configOptions(),
      });
    }
    case "session/resume": {
      const s = sessions.get(msg.params.sessionId);
      if (!s) return send({ id: msg.id, error: { code: -32002, message: "unknown session" } });
      s.mcpServers = msg.params.mcpServers;
      return reply({ modes: { currentModeId: mode, availableModes: [{ id: "default" }, { id: "accept-edits" }, { id: "auto" }] } });
    }
    case "session/set_mode":
      if (process.env.FAKE_ACP_REJECT_MODE) return send({ id: msg.id, error: { code: -32602, message: "mode rejected" } });
      mode = msg.params.modeId;
      return reply({});
    case "session/set_model":
      model = msg.params.modelId;
      return reply({});
    case "session/set_config_option": {
      const { configId, value } = msg.params;
      if (configId === "model" && value in THOUGHT) model = value;
      else if (configId === "thought_level" && THOUGHT[model].includes(value)) thought = value;
      else return send({ id: msg.id, error: { code: -32602, message: `${configId} ${value} is not offered` } });
      return reply({ configOptions: configOptions() });
    }
    case "session/prompt":
      if (process.env.FAKE_ACP_CANCEL_PROMPT) return reply({ stopReason: "cancelled", usage: { inputTokens: 0, outputTokens: 0 } });
      return reply(await prompt(msg.params));
    default:
      return send({ id: msg.id, error: { code: -32601, message: "unknown" } });
  }
});
