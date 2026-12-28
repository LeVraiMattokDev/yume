import { existsSync, mkdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startDaemon, until, type TestDaemon } from "./fixtures/daemon.ts";

/**
 * The real Claude Code, with a model played by this test: no account, no quota. Off unless asked:
 *   YUME_APPROVAL_WAIT=330 pnpm --filter @yume/daemon exec vitest run test/approval-wait.test.ts
 * The value is how long the user takes to answer, in seconds. Claude Code gives up after 300 by default.
 * Below that, the test lowers its limit to one second, but Claude Code only looks every 30 seconds: 45 at least.
 */
const seconds = Number(process.env.YUME_APPROVAL_WAIT ?? 0);

type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: unknown };

/** One reply of the Messages API, as a stream. */
function reply(block: Block): string {
  const delta = block.type === "text" ? { type: "text_delta", text: block.text } : { type: "input_json_delta", partial_json: JSON.stringify(block.input) };
  const empty = block.type === "text" ? { ...block, text: "" } : { ...block, input: {} };
  const events = [
    { type: "message_start", message: { id: `msg_${block.type}`, type: "message", role: "assistant", model: "claude-test", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
    { type: "content_block_start", index: 0, content_block: empty },
    { type: "content_block_delta", index: 0, delta },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: block.type === "text" ? "end_turn" : "tool_use", stop_sequence: null }, usage: { output_tokens: 1 } },
    { type: "message_stop" },
  ];
  return events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
}

describe.skipIf(!seconds)("an approval the user answers late", () => {
  let daemon: TestDaemon;
  let api: Server;
  let file: string;

  beforeAll(async () => {
    daemon = await startDaemon();
    file = join(daemon.dir, "work", "late.txt");
    mkdirSync(join(daemon.dir, "work"));
    api = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      if (!req.url?.startsWith("/v1/messages?") && req.url !== "/v1/messages") return void res.writeHead(404).end();
      const block: Block = body.includes('"tool_result"') ? { type: "text", text: "Written." } : { type: "tool_use", id: "toolu_1", name: "Write", input: { file_path: file, content: "late" } };
      res.writeHead(200, { "content-type": "text/event-stream" }).end(reply(block));
    });
    await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
    vi.stubEnv("ANTHROPIC_BASE_URL", `http://127.0.0.1:${(api.address() as AddressInfo).port}`);
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
    vi.stubEnv("CLAUDE_CONFIG_DIR", join(daemon.dir, "claude"));
    if (seconds < 300) vi.stubEnv("CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT", "1000");
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    api.close();
    await daemon.stop();
  });

  it("still lets the agent go on", async () => {
    const ui = await daemon.connect();
    const project = await ui.call("projects.create", { name: "late", path: join(daemon.dir, "work") });
    const { id: threadId } = await ui.call("threads.create", { projectId: project.id, providerId: "claude-code", mode: "approval-required" });
    await ui.call("threads.send", { threadId, text: "Write the file" });
    const asked = await until("the approval", () => daemon.turns.listApprovals(threadId)[0], 60_000);

    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    expect(existsSync(file)).toBe(false);
    expect(daemon.turns.respondApproval(threadId, asked.requestId, "allow")).toBe(true);

    await until("the end of the turn", () => !daemon.turns.isRunning(threadId), 60_000);
    expect(existsSync(file)).toBe(true);
    expect(daemon.store.getThread(threadId)?.status).toBe("idle");
  }, (seconds + 120) * 1000);
});
