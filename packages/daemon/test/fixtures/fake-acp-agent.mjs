// Agent ACP minimal pour les tests : rejoue un tour avec une commande soumise à approbation.
import { createInterface } from "node:readline";

const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
const sessions = new Map();
let mode = "default";
let model = "fake-small";
let nextId = 1000;
const waiting = new Map();

const update = (sessionId, u) => send({ method: "session/update", params: { sessionId, update: u } });

async function prompt(params) {
  const { sessionId, prompt } = params;
  const text = prompt.filter((b) => b.type === "text").map((b) => b.text).join(" ");
  const images = prompt.filter((b) => b.type === "image").length;
  update(sessionId, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Je regarde." } });
  update(sessionId, {
    sessionUpdate: "tool_call",
    toolCallId: "call_1",
    kind: "execute",
    title: "ls -1",
    status: "pending",
    rawInput: { CommandLine: "ls -1" },
  });
  const id = String(nextId++);
  const answer = new Promise((resolve) => waiting.set(id, resolve));
  send({
    id,
    method: "session/request_permission",
    params: {
      sessionId,
      toolCall: { toolCallId: "call_1", kind: "execute", title: "ls -1", rawInput: { CommandLine: "ls -1" } },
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
    content: [{ type: "content", content: { type: "text", text: decision === "allow" ? "README.md" : "refusé" } }],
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
    content: { type: "text", text: `mode=${mode} model=${model} mcp=${mcp} decision=${decision} images=${images} turns=${++s.turns} texte=${text.split("\n")[0]}` },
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
        agentCapabilities: { loadSession: false, promptCapabilities: { image: true }, sessionCapabilities: { resume: {} }, mcpCapabilities: { http: true } },
        agentInfo: { name: "Faux agent", version: "1.0.0" },
      });
    case "session/new": {
      const sessionId = `sess-${sessions.size + 1}`;
      sessions.set(sessionId, { cwd: msg.params.cwd, mcpServers: msg.params.mcpServers, turns: 0 });
      return reply({
        sessionId,
        modes: { currentModeId: "default", availableModes: [{ id: "default" }, { id: "accept-edits" }, { id: "auto" }] },
        models: { currentModelId: "fake-small", availableModels: [{ modelId: "fake-small" }, { modelId: "fake-large" }] },
      });
    }
    case "session/resume": {
      const s = sessions.get(msg.params.sessionId);
      if (!s) return send({ id: msg.id, error: { code: -32002, message: "session inconnue" } });
      s.mcpServers = msg.params.mcpServers;
      return reply({ modes: { currentModeId: mode, availableModes: [{ id: "default" }, { id: "accept-edits" }, { id: "auto" }] } });
    }
    case "session/set_mode":
      mode = msg.params.modeId;
      return reply({});
    case "session/set_model":
      model = msg.params.modelId;
      return reply({});
    case "session/prompt":
      return reply(await prompt(msg.params));
    default:
      return send({ id: msg.id, error: { code: -32601, message: "inconnu" } });
  }
});
