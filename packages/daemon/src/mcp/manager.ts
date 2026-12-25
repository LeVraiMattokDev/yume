import type { ChildProcess } from "node:child_process";
import { resolve } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import type { McpServerConfig, McpServerInfo, McpServerState, McpToolInfo, McpTransportConfig } from "@yume/protocol";
import { killTree, resolveCommand } from "../providers/process.ts";
import type { Store } from "../store.ts";
import type { EventBus } from "../turns.ts";
import { lastWords, siteFailure } from "./failure.ts";

interface Connection {
  client: Client;
  tools: McpToolInfo[];
}

/**
 * A server that does not end by itself is stopped by the SDK, but only the program it started: on
 * Windows that is often a `.cmd` (npx), and the server behind it would stay.
 */
function stopsWhole(transport: StdioClientTransport) {
  const child: ChildProcess | undefined = transport["_process"];
  if (child) child.kill = (signal) => (killTree(child.pid, signal as NodeJS.Signals), true);
}

/** Looked for before it starts: left to Windows, a missing command is told in the language and the letters of its console. */
function requireInstalled({ command, cwd, env }: Extract<McpTransportConfig, { type: "stdio" }>) {
  const file = /[\\/]/.test(command) ? resolve(cwd ?? ".", command) : command;
  if (!resolveCommand(file, { ...process.env, ...env }, true)) throw new Error(`Command not found: ${command}`);
}

/**
 * The daemon's native MCP client (official SDK). Servers declared in Yume are connected by the daemon
 * itself: the UI can list their tools and test them. Enabled servers are also injected into every
 * agent that supports it (Claude Code's `--mcp-config`, Codex's `mcp_servers`, Gemini CLI settings).
 */
export class McpManager {
  /** One per server, from the moment it starts to connect: closing it then ends the attempt. */
  private readonly connections = new Map<string, Connection>();
  private readonly states = new Map<string, McpServerState>();

  constructor(
    private readonly store: Store,
    private readonly bus: EventBus,
    private readonly clientVersion: string,
  ) {}

  /** The last added first, where the app shows it. */
  list(): McpServerInfo[] {
    return this.store.listMcpServers().map((s) => this.info(s)).reverse();
  }

  add(input: Omit<McpServerConfig, "id">): McpServerInfo {
    const server = this.store.addMcpServer(input);
    if (server.enabled) void this.connect(server.id).catch(() => {});
    return this.info(server);
  }

  async remove(id: string) {
    await this.disconnect(id);
    this.store.removeMcpServer(id);
    this.states.delete(id);
  }

  /** Enables/disables or renames a server. Disabled: disconnected and no longer injected into agents. */
  async update(id: string, patch: { enabled?: boolean; name?: string; transport?: McpTransportConfig }): Promise<McpServerInfo> {
    const before = this.store.listMcpServers().find((s) => s.id === id);
    if (!before) throw new Error("MCP server not found");
    this.store.updateMcpServer(id, patch);
    const config = this.store.listMcpServers().find((s) => s.id === id)!;
    if (patch.enabled === false) {
      await this.disconnect(id);
      this.setState(config, { status: "disconnected" });
    } else if ((patch.enabled === true && !before.enabled) || (patch.transport && config.enabled)) {
      // Turned on, or pointed somewhere else: connect again with the new settings.
      void this.connect(id).catch(() => {});
    } else {
      this.setState(config, this.states.get(id) ?? { status: "disconnected" });
    }
    return this.info(config);
  }

  /** Connects all enabled servers at startup, without blocking. */
  connectEnabled() {
    for (const s of this.store.listMcpServers()) if (s.enabled) void this.connect(s.id).catch(() => {});
  }

  async connect(id: string): Promise<McpServerInfo> {
    const config = this.store.listMcpServers().find((s) => s.id === id);
    if (!config) throw new Error("MCP server not found");
    const client = new Client({ name: "yume", version: this.clientVersion });
    const conn: Connection = { client, tools: [] };
    const last = this.connections.get(id);
    this.connections.set(id, conn);
    // No longer once the server is turned off, removed or connected again: this one is then closed, and has no say in its state.
    const current = () => this.connections.get(id) === conn;
    this.setState(config, { status: "connecting" });
    await last?.client.close().catch(() => {});
    if (!current()) return this.info(config);

    let said = "";
    const failed = (reason: string) => {
      this.connections.delete(id);
      // Its last words tell more than "connection closed".
      this.setState(config, { status: "error", error: lastWords(said) || reason });
    };
    const t = config.transport;
    try {
      if (t.type === "stdio") requireInstalled(t);
      const transport =
        t.type === "stdio"
          ? new StdioClientTransport({ command: t.command, args: t.args ?? [], env: t.env, cwd: t.cwd, stderr: "pipe" })
          : new StreamableHTTPClientTransport(new URL(t.url), { requestInit: { headers: t.headers } });
      const connected = client.connect(transport);
      if (transport instanceof StdioClientTransport) {
        stopsWhole(transport);
        // Read all along: a server that logs a lot would stop there otherwise.
        transport.stderr?.on("data", (d: Buffer) => (said = (said + d.toString("utf8")).slice(-4000)));
      }
      await connected;
      const { tools } = await client.listTools();
      conn.tools = tools.map((tool) => ({
        serverId: id,
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      }));
      client.onclose = () => current() && failed("Connection closed");
      const version = client.getServerVersion();
      if (current()) this.setState(config, { status: "connected", toolCount: conn.tools.length, serverVersion: version?.version });
    } catch (err) {
      await client.close().catch(() => {});
      if (current()) failed(t.type === "http" ? siteFailure(err, t.url) : err instanceof Error ? err.message : String(err));
    }
    return this.info(config);
  }

  async disconnect(id: string) {
    const conn = this.connections.get(id);
    if (!conn) return;
    this.connections.delete(id);
    await conn.client.close().catch(() => {});
  }

  async closeAll() {
    await Promise.all([...this.connections.keys()].map((id) => this.disconnect(id)));
  }

  tools(serverId?: string): McpToolInfo[] {
    if (serverId) return this.connections.get(serverId)?.tools ?? [];
    return [...this.connections.values()].flatMap((c) => c.tools);
  }

  async callTool(serverId: string, name: string, args: Record<string, unknown> = {}) {
    const conn = this.connections.get(serverId);
    if (!conn || this.states.get(serverId)?.status !== "connected") throw new Error("MCP server not connected");
    const result = await conn.client.callTool({ name, arguments: args });
    return { content: result.content, isError: Boolean(result.isError) };
  }

  private info(config: McpServerConfig): McpServerInfo {
    return { ...config, state: this.states.get(config.id) ?? { status: "disconnected" } };
  }

  private setState(config: McpServerConfig, state: McpServerState) {
    this.states.set(config.id, state);
    this.bus.publish({ type: "mcp.updated", server: { ...config, state } });
  }
}
