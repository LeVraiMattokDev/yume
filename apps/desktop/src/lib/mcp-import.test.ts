import { describe, expect, it } from "vitest";
import { parseMcpJson } from "./mcp-import.ts";

describe("parseMcpJson", () => {
  it("reads a Claude or Cursor config", () => {
    const servers = parseMcpJson(
      JSON.stringify({
        mcpServers: {
          fs: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "~/code"], env: { DEBUG: 1 } },
          remote: { type: "http", url: "https://example.com/mcp", headers: { Authorization: "Bearer x" } },
          broken: { nothing: true },
        },
      }),
    );
    expect(servers).toEqual([
      { name: "fs", transport: { type: "stdio", command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "~/code"], env: { DEBUG: "1" } } },
      { name: "remote", transport: { type: "http", url: "https://example.com/mcp", headers: { Authorization: "Bearer x" } } },
    ]);
  });

  it("reads VS Code's servers, a fragment and a single server", () => {
    expect(parseMcpJson('{"servers":{"gh":{"url":"https://api.example.com/mcp"}}}')).toEqual([{ name: "gh", transport: { type: "http", url: "https://api.example.com/mcp" } }]);
    expect(parseMcpJson('"git": { "command": "uvx", "args": ["mcp-server-git"] },')).toEqual([{ name: "git", transport: { type: "stdio", command: "uvx", args: ["mcp-server-git"] } }]);
    expect(parseMcpJson('{"command":"/usr/bin/my-server"}')).toEqual([{ name: "my-server", transport: { type: "stdio", command: "/usr/bin/my-server" } }]);
  });

  it("explains what is wrong", () => {
    expect(() => parseMcpJson("")).toThrow("empty");
    expect(() => parseMcpJson("{nope")).toThrow("json");
    expect(() => parseMcpJson('{"mcpServers":{"x":{"url":"not a url"}}}')).toThrow("none");
  });
});
