import type { McpServerConfig } from "@yume/protocol";

/**
 * The enabled servers, under the names an agent takes: letters, digits, `_` and `-`. Two that would share
 * one are told apart by a number, or only the last would reach the agent. "yume" is Yume's own, given
 * apart from `yumeUrl`.
 */
export function agentServers(servers: readonly McpServerConfig[], yumeUrl?: string): McpServerConfig[] {
  const taken = new Set(["yume"]);
  return servers
    .filter((s) => s.transport.type === "stdio" || s.transport.url !== yumeUrl)
    .map((server) => {
      const wanted = server.name.replace(/[^\w-]/g, "_").toLowerCase();
      let name = wanted;
      for (let n = 2; taken.has(name); n++) name = `${wanted}_${n}`;
      taken.add(name);
      return { ...server, name };
    })
    // Last, so that turning one off does not rename another.
    .filter((s) => s.enabled);
}
