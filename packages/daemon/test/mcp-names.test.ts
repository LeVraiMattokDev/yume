import type { McpServerConfig } from "@yume/protocol";
import { describe, expect, it } from "vitest";
import { agentServers } from "../src/mcp/names.ts";

const server = (name: string, over: Partial<McpServerConfig> = {}): McpServerConfig => ({ id: name, name, enabled: true, transport: { type: "stdio", command: "npx" }, ...over });
const names = (servers: McpServerConfig[], yumeUrl?: string) => agentServers(servers, yumeUrl).map((s) => s.name);

describe("the servers an agent gets", () => {
  it("have names every agent takes", () => {
    expect(names([server("Personal notes"), server("web.site"), server("été")])).toEqual(["personal_notes", "web_site", "_t_"]);
  });

  it("never share one: the agent would only see the last", () => {
    expect(names([server("npx"), server("NPX"), server("npx_2"), server("npx")])).toEqual(["npx", "npx_2", "npx_2_2", "npx_3"]);
    expect(names([server("Yume")])).toEqual(["yume_2"]);
  });

  it("keep it when another one is turned off", () => {
    expect(names([server("npx", { enabled: false }), server("npx")])).toEqual(["npx_2"]);
  });

  it("leave out Yume, which gives itself", () => {
    const url = "http://127.0.0.1:7420/mcp";
    expect(names([server("mine", { transport: { type: "http", url } }), server("other", { transport: { type: "http", url: "http://127.0.0.1:9000/mcp" } })], url)).toEqual(["other"]);
  });
});
