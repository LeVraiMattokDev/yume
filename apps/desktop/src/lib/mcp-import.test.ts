import { describe, expect, it } from "vitest";
import { freeName, nameFor, parseMcpJson } from "./mcp-import.ts";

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

  it.each([
    ["filesystem", "npx -y @modelcontextprotocol/server-filesystem ~/code"],
    ["playwright", "npx -y @playwright/mcp@latest"],
    ["context7", "npx.cmd -y @upstash/context7-mcp@2.1.0"],
    ["mcp.linear.app", "npx -y mcp-remote https://mcp.linear.app/sse"],
    ["git", "uvx mcp-server-git --repository ."],
    ["serena", "uvx --from git+https://github.com/oraios/serena serena start-mcp-server"],
    ["time", "python -m mcp_server_time"],
    ["github", "docker run -i --rm -e GITHUB_TOKEN ghcr.io/github/github-mcp-server"],
    ["notes", "node C:\\tools\\notes\\dist\\index.js"],
    ["blender", "uvx blender"],
    ["my-server", "/usr/bin/my-server --stdio"],
    ["npx", "npx"],
  ])("names %s after what \"%s\" runs", (name, line) => {
    const [command, ...args] = line.split(" ");
    expect(nameFor({ type: "stdio", command: command!, args })).toBe(name);
  });

  it("numbers a name that is taken", () => {
    expect(freeName("git", ["files"])).toBe("git");
    expect(freeName("git", ["git", "git 2"])).toBe("git 3");
  });

  it("explains what is wrong", () => {
    expect(() => parseMcpJson("")).toThrow("empty");
    expect(() => parseMcpJson("{nope")).toThrow("json");
    expect(() => parseMcpJson('{"mcpServers":{"x":{"url":"not a url"}}}')).toThrow("none");
  });
});
