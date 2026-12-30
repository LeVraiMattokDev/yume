import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { expect, it, vi } from "vitest";
import { GRANT_HEADER, taskProof } from "../src/gateway.ts";
import { THREAD_HEADER } from "../src/mcp/yume-server.ts";
import { startDaemon } from "./fixtures/daemon.ts";

it("requires a thread-specific MCP proof and keeps the bearer out of the owner RPC", async () => {
  const daemon = await startDaemon();
  const ui = await daemon.connect();
  const projectId = (await ui.call("projects.create", { name: "demo", path: daemon.dir })).id;
  const threadId = (await ui.call("threads.create", { projectId, providerId: "mock" })).id;
  const list = async (proof: string) => {
    const client = new Client({ name: "test", version: "1" });
    const headers = { Authorization: `Bearer ${"t".repeat(43)}`, [THREAD_HEADER]: threadId, [GRANT_HEADER]: proof };
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${daemon.port}/mcp`), { requestInit: { headers } }));
      return (await client.listTools()).tools.map((tool) => tool.name);
    } finally {
      await client.close();
    }
  };
  try {
    vi.stubEnv("YUME_GATEWAY_ORIGIN", "https://gateway.example.org");
    const result = await ui.call("gateway.task", { threadId, action: "pair" });
    expect(result?.code).toMatch(/^thr_[\w-]+\.\d{13}\.[\w-]{43}$/);
    expect(Object.keys(result!).sort()).toEqual(["code", "origin"]);
    expect(await list(taskProof("another"))).not.toContain("gateway_chat");
    expect(await list(taskProof(threadId))).toContain("gateway_chat");
  } finally {
    vi.unstubAllEnvs();
    await daemon.stop();
  }
});
