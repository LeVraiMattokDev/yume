/**
 * Small demo stdio MCP server ("notes"): used for screenshots and for trying out the MCP screen.
 *   node scripts/demo-mcp-server.ts
 */
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";

const notes = new Map<string, string>([["ideas", "Dusk mode, terminal panel, worktrees"]]);
const server = new McpServer({ name: "notes", version: "1.0.0" });

server.registerTool("list_notes", { description: "Lists the notes.", inputSchema: z.object({}) }, async () => ({
  content: [{ type: "text", text: [...notes.keys()].join("\n") || "(empty)" }],
}));

server.registerTool(
  "read_note",
  { description: "Reads a note by its title.", inputSchema: z.object({ title: z.string() }) },
  async ({ title }) => ({ content: [{ type: "text", text: notes.get(title) ?? "Note not found." }], isError: !notes.has(title) }),
);

server.registerTool(
  "write_note",
  { description: "Creates or replaces a note.", inputSchema: z.object({ title: z.string(), text: z.string() }) },
  async ({ title, text }) => {
    notes.set(title, text);
    return { content: [{ type: "text", text: `Note "${title}" saved.` }] };
  },
);

await server.connect(new StdioServerTransport());
