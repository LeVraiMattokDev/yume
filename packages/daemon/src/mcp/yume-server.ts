import type { IncomingMessage, ServerResponse } from "node:http";
import { NodeStreamableHTTPServerTransport } from "@modelcontextprotocol/node";
import { McpServer } from "@modelcontextprotocol/server";
import { EXECUTION_MODES, type Thread } from "@yume/protocol";
import { z } from "zod";
import type { ProviderRegistry } from "../providers/registry.ts";
import type { Store } from "../store.ts";
import { messageText, type ThreadService } from "../threads.ts";
import type { TurnRunner } from "../turns.ts";

export interface YumeMcpDeps {
  store: Store;
  providers: ProviderRegistry;
  turns: TurnRunner;
  threads: ThreadService;
  version: string;
}

/** En-tête ajouté par Yume quand un agent appelle le serveur depuis un thread (approbations, sous-threads). */
export const THREAD_HEADER = "x-yume-thread";
export const APPROVAL_TOOL = "approval_prompt";

const text = (value: unknown) => ({
  content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
});

const threadSummary = (t: Thread) => ({
  id: t.id,
  projectId: t.projectId,
  title: t.title,
  providerId: t.providerId,
  model: t.model,
  status: t.status,
  mode: t.mode,
  cwd: t.cwd,
  branch: t.worktree?.branch ?? null,
  parentThreadId: t.parentThreadId,
  archived: t.archivedAt !== null,
  updatedAt: new Date(t.updatedAt).toISOString(),
});

/**
 * Serveur MCP de Yume (Streamable HTTP, sans état) : un assistant externe peut lister les projets et threads,
 * lancer un thread, lui envoyer un message et lire la réponse. Les agents lancés par Yume l'utilisent aussi
 * pour les approbations interactives (Claude Code `--permission-prompt-tool`) et pour créer des sous-threads.
 */
export function createYumeMcpServer(deps: YumeMcpDeps, callerThreadId: string | null): McpServer {
  const { store, providers, turns, threads } = deps;
  const server = new McpServer(
    { name: "yume", version: deps.version },
    {
      instructions:
        "Yume orchestre des agents de code (Claude Code, Codex, Gemini CLI, Cursor, Antigravity) dans des threads rattachés à des projets. " +
        "Utilise list_projects puis create_thread et send_message pour déléguer une tâche ; read_thread pour suivre un thread.",
    },
  );

  server.registerTool(
    "list_projects",
    { description: "Liste les projets (dossiers de code) connus de Yume.", inputSchema: z.object({}) },
    async () => text(store.listProjects().map((p) => ({ id: p.id, name: p.name, path: p.path }))),
  );

  server.registerTool(
    "list_threads",
    {
      description: "Liste les threads, éventuellement filtrés par projet.",
      inputSchema: z.object({
        projectId: z.string().optional(),
        includeArchived: z.boolean().optional().describe("Inclure les threads clôturés"),
      }),
    },
    async ({ projectId, includeArchived }) => text(store.listThreads({ projectId, includeArchived }).map(threadSummary)),
  );

  server.registerTool(
    "list_providers",
    { description: "Liste les agents disponibles (providers) et leurs modèles.", inputSchema: z.object({}) },
    async () =>
      text(
        (await providers.list()).map((p) => ({
          id: p.id,
          label: p.label,
          available: p.availability.state === "ready",
          models: p.models.map((m) => m.id).filter(Boolean),
        })),
      ),
  );

  server.registerTool(
    "create_thread",
    {
      description:
        "Crée un thread dans un projet. workspace=worktree isole le travail dans un worktree git dédié (nouvelle branche). " +
        "Appelé depuis un thread Yume, le nouveau thread devient son sous-thread.",
      inputSchema: z.object({
        projectId: z.string(),
        providerId: z.string().default("claude-code"),
        model: z.string().optional(),
        title: z.string().max(200).optional(),
        mode: z.enum(EXECUTION_MODES as [string, ...string[]]).optional(),
        workspace: z.enum(["root", "worktree"]).default("root"),
      }),
    },
    async (args) => {
      const thread = await threads.create({
        projectId: args.projectId,
        providerId: args.providerId,
        model: args.model,
        title: args.title,
        mode: args.mode as Thread["mode"] | undefined,
        workspace: args.workspace,
        parentThreadId: callerThreadId,
      });
      return text(threadSummary(thread));
    },
  );

  server.registerTool(
    "send_message",
    {
      description:
        "Envoie un message à un thread et (par défaut) attend la fin du tour pour renvoyer la réponse de l'agent.",
      inputSchema: z.object({
        threadId: z.string(),
        text: z.string().min(1).max(200_000),
        wait: z.boolean().default(true),
        timeoutSeconds: z.number().int().min(5).max(3600).default(900),
      }),
    },
    async ({ threadId, text: message, wait, timeoutSeconds }) => {
      if (threadId === callerThreadId) throw new Error("Un thread ne peut pas s'envoyer un message à lui-même.");
      const { turnId } = turns.send(threadId, message);
      if (!wait) return text({ turnId, status: "running" });
      const finished = await Promise.race([
        turns.waitForIdle(threadId).then(() => true),
        new Promise<false>((r) => setTimeout(() => r(false), timeoutSeconds * 1000).unref()),
      ]);
      const thread = store.getThread(threadId);
      const { text: reply } = threads.lastAssistantText(threadId);
      return text({ turnId, status: finished ? (thread?.status ?? "idle") : "running", reply });
    },
  );

  server.registerTool(
    "read_thread",
    {
      description: "Lit les derniers messages d'un thread (texte et résumé des outils).",
      inputSchema: z.object({ threadId: z.string(), limit: z.number().int().min(1).max(200).default(20) }),
    },
    async ({ threadId, limit }) => {
      const thread = store.getThread(threadId);
      if (!thread) throw new Error("Thread introuvable");
      const messages = store.listMessages(threadId).slice(-limit);
      return text({
        thread: threadSummary(thread),
        messages: messages.map((m) => ({ role: m.role, state: m.state, at: new Date(m.createdAt).toISOString(), text: messageText(m) })),
      });
    },
  );

  server.registerTool(
    "interrupt_thread",
    { description: "Interrompt le tour en cours d'un thread.", inputSchema: z.object({ threadId: z.string() }) },
    async ({ threadId }) => text({ interrupted: turns.interrupt(threadId) }),
  );

  // Outil d'approbation au format attendu par Claude Code (`--permission-prompt-tool`).
  server.registerTool(
    APPROVAL_TOOL,
    {
      description: "Réservé à Yume : demande à l'utilisateur d'autoriser un outil (carte d'approbation dans le thread).",
      inputSchema: z.object({
        tool_name: z.string(),
        input: z.record(z.string(), z.unknown()).default({}),
        tool_use_id: z.string().optional(),
      }),
    },
    async ({ tool_name, input }) => {
      if (!callerThreadId) return text({ behavior: "deny", message: "Approbation hors d'un thread Yume." });
      const decision = await turns.requestApproval(callerThreadId, { toolName: tool_name, title: approvalTitle(tool_name, input), input });
      return text(
        decision === "allow"
          ? { behavior: "allow", updatedInput: input }
          : { behavior: "deny", message: "L'utilisateur a refusé cette action dans Yume." },
      );
    },
  );

  return server;
}

function approvalTitle(tool: string, input: Record<string, unknown>) {
  const target = [input.command, input.file_path, input.path, input.url].find((v) => typeof v === "string") as string | undefined;
  return target ? `${tool} · ${target.length > 90 ? target.slice(0, 89) + "…" : target}` : tool;
}

/** Traite une requête HTTP sur /mcp (authentification faite en amont). */
export async function handleYumeMcpRequest(deps: YumeMcpDeps, req: IncomingMessage, res: ServerResponse) {
  const header = req.headers[THREAD_HEADER];
  const callerThreadId = typeof header === "string" && deps.store.getThread(header) ? header : null;
  const server = createYumeMcpServer(deps, callerThreadId);
  const transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: false });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res);
}
