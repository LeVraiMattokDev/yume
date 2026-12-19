import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import type { McpServerConfig, McpServerInfo, McpServerState, McpToolInfo } from "@yume/protocol";
import type { Store } from "../store.ts";
import type { EventBus } from "../turns.ts";

interface Connection {
  client: Client;
  tools: McpToolInfo[];
}

/**
 * Client MCP natif du daemon (SDK officiel). Les serveurs déclarés dans Yume sont connectés par le daemon
 * lui-même : l'UI peut lister leurs outils et les tester. Les serveurs activés sont aussi injectés dans chaque
 * agent qui le permet (`--mcp-config` de Claude Code, `mcp_servers` de Codex, réglages de Gemini CLI).
 */
export class McpManager {
  private readonly connections = new Map<string, Connection>();
  private readonly states = new Map<string, McpServerState>();

  constructor(
    private readonly store: Store,
    private readonly bus: EventBus,
    private readonly clientVersion: string,
  ) {}

  list(): McpServerInfo[] {
    return this.store.listMcpServers().map((s) => this.info(s));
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

  /** Active/désactive ou renomme un serveur. Désactivé : déconnecté et plus injecté dans les agents. */
  async update(id: string, patch: { enabled?: boolean; name?: string }): Promise<McpServerInfo> {
    const before = this.store.listMcpServers().find((s) => s.id === id);
    if (!before) throw new Error("Serveur MCP introuvable");
    this.store.updateMcpServer(id, patch);
    const config = this.store.listMcpServers().find((s) => s.id === id)!;
    if (patch.enabled === false) {
      await this.disconnect(id);
      this.setState(config, { status: "disconnected" });
    } else if (patch.enabled === true && !before.enabled) {
      return this.connect(id);
    } else {
      this.setState(config, this.states.get(id) ?? { status: "disconnected" });
    }
    return this.info(config);
  }

  /** Connecte tous les serveurs activés au démarrage, sans bloquer. */
  connectEnabled() {
    for (const s of this.store.listMcpServers()) if (s.enabled) void this.connect(s.id).catch(() => {});
  }

  async connect(id: string): Promise<McpServerInfo> {
    const config = this.store.listMcpServers().find((s) => s.id === id);
    if (!config) throw new Error("Serveur MCP introuvable");
    await this.disconnect(id);
    this.setState(config, { status: "connecting" });

    const client = new Client({ name: "yume", version: this.clientVersion });
    try {
      const t = config.transport;
      const transport =
        t.type === "stdio"
          ? new StdioClientTransport({ command: t.command, args: t.args ?? [], env: t.env, cwd: t.cwd, stderr: "pipe" })
          : new StreamableHTTPClientTransport(new URL(t.url), { requestInit: { headers: t.headers } });
      await client.connect(transport);
      const { tools } = await client.listTools();
      const infos: McpToolInfo[] = tools.map((tool) => ({
        serverId: id,
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      }));
      this.connections.set(id, { client, tools: infos });
      const version = client.getServerVersion();
      this.setState(config, { status: "connected", toolCount: infos.length, serverVersion: version?.version });
    } catch (err) {
      await client.close().catch(() => {});
      this.setState(config, { status: "error", error: err instanceof Error ? err.message : String(err) });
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
    if (!conn) throw new Error("Serveur MCP non connecté");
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
