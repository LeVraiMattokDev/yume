/**
 * Petit serveur MCP stdio de démonstration (« carnet ») : sert aux captures et aux essais de l'écran MCP.
 *   node scripts/demo-mcp-server.ts
 */
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";

const notes = new Map<string, string>([["idées", "Mode crépuscule, panneau terminal, worktrees"]]);
const server = new McpServer({ name: "carnet", version: "1.0.0" });

server.registerTool("lister_notes", { description: "Liste les notes du carnet.", inputSchema: z.object({}) }, async () => ({
  content: [{ type: "text", text: [...notes.keys()].join("\n") || "(vide)" }],
}));

server.registerTool(
  "lire_note",
  { description: "Lit une note par son titre.", inputSchema: z.object({ titre: z.string() }) },
  async ({ titre }) => ({ content: [{ type: "text", text: notes.get(titre) ?? "Note introuvable." }], isError: !notes.has(titre) }),
);

server.registerTool(
  "ecrire_note",
  { description: "Crée ou remplace une note.", inputSchema: z.object({ titre: z.string(), texte: z.string() }) },
  async ({ titre, texte }) => {
    notes.set(titre, texte);
    return { content: [{ type: "text", text: `Note « ${titre} » enregistrée.` }] };
  },
);

await server.connect(new StdioServerTransport());
