import { existsSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, extname, isAbsolute, resolve } from "node:path";
import { NodeStreamableHTTPServerTransport } from "@modelcontextprotocol/node";
import { McpServer } from "@modelcontextprotocol/server";
import { EXECUTION_MODES, SEND_DELIVERIES, type Message, type MessagePart, type Thread } from "@yume/protocol";
import { z } from "zod";
import { gitDiff, gitStatus } from "../git.ts";
import type { ProviderRegistry } from "../providers/registry.ts";
import type { Store } from "../store.ts";
import { messageText, type ThreadService } from "../threads.ts";
import type { AttachmentInput, EventBus, TurnRunner } from "../turns.ts";

export interface YumeMcpDeps {
  store: Store;
  providers: ProviderRegistry;
  turns: TurnRunner;
  threads: ThreadService;
  bus: EventBus;
  version: string;
}

/** En-tête ajouté par Yume quand un agent appelle le serveur depuis un thread (approbations, sous-threads). */
export const THREAD_HEADER = "x-yume-thread";
export const APPROVAL_TOOL = "approval_prompt";

/** Délai d'attente par défaut : sous la limite des tunnels et reverse proxies courants (≈ 100 s). */
const DEFAULT_WAIT_SECONDS = 90;
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const EXCERPT = 2000;

const text = (value: unknown) => ({
  content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
});

const iso = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString() : null);
const excerpt = (s: string | undefined, max = EXCERPT) => (s && s.length > max ? `${s.slice(0, max)}… (${s.length - max} caractères de plus)` : s);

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
  worktree: t.worktree ? { path: t.worktree.path, branch: t.worktree.branch, baseRef: t.worktree.baseRef } : null,
  parentThreadId: t.parentThreadId,
  archived: t.archivedAt !== null,
  createdAt: iso(t.createdAt),
  updatedAt: iso(t.updatedAt),
});

/** Partie de message pour un client distant : texte intégral, outils résumés (sortie tronquée, diff en option). */
function partView(p: MessagePart, withDiffs: boolean) {
  switch (p.kind) {
    case "text":
      return { kind: "text", text: p.text };
    case "reasoning":
      return { kind: "reasoning", text: excerpt(p.text, 600) };
    case "tool":
      return {
        kind: "tool",
        toolId: p.toolId,
        name: p.name,
        category: p.category ?? "other",
        title: p.title,
        status: p.status,
        output: excerpt(p.output),
        ...(p.diff ? (withDiffs ? { diff: excerpt(p.diff, 8000) } : { diffLines: p.diff.split("\n").length }) : {}),
      };
    case "attachment":
      return { kind: "attachment", name: p.name, mime: p.mime, size: p.size, path: p.path };
    case "approval":
      return { kind: "approval", requestId: p.requestId, toolName: p.toolName, title: p.title, status: p.status };
  }
}

function messageView(m: Message, detail: "text" | "full", withDiffs: boolean) {
  const base = { id: m.id, role: m.role, turnId: m.turnId, state: m.state, at: iso(m.createdAt) };
  return detail === "text" ? { ...base, text: messageText(m) } : { ...base, parts: m.parts.map((p) => partView(p, withDiffs)) };
}

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".json": "application/json",
  ".md": "text/markdown",
  ".txt": "text/plain",
  ".csv": "text/csv",
  ".html": "text/html",
};

const attachmentSchema = z
  .object({
    name: z.string().min(1).max(200).optional().describe("Nom du fichier (déduit du chemin si absent)"),
    mime: z.string().min(1).max(120).optional().describe("Type MIME (déduit de l'extension si absent)"),
    dataBase64: z.string().max(14_000_000).optional().describe("Contenu encodé en base64"),
    path: z.string().min(1).max(4096).optional().describe("Ou : chemin absolu d'un fichier sur la machine du daemon"),
  })
  .describe("Pièce jointe : soit dataBase64 (+ name), soit path");

type AttachmentArg = z.infer<typeof attachmentSchema>;

function resolveAttachments(list: AttachmentArg[] | undefined): AttachmentInput[] {
  return (list ?? []).map((a) => {
    if (a.dataBase64) {
      if (!a.name) throw new Error("Pièce jointe en base64 : précise son nom (name).");
      return { name: a.name, mime: a.mime ?? MIME_BY_EXT[extname(a.name).toLowerCase()] ?? "application/octet-stream", dataBase64: a.dataBase64 };
    }
    if (!a.path) throw new Error("Pièce jointe : fournis dataBase64 ou path.");
    const file = resolve(a.path);
    if (!isAbsolute(a.path) || !existsSync(file) || !statSync(file).isFile()) throw new Error(`Fichier introuvable sur la machine du daemon : ${a.path}`);
    if (statSync(file).size > MAX_ATTACHMENT_BYTES) throw new Error(`Fichier trop lourd (10 Mo maximum) : ${a.path}`);
    const name = a.name ?? basename(file);
    return { name, mime: a.mime ?? MIME_BY_EXT[extname(name).toLowerCase()] ?? "application/octet-stream", dataBase64: readFileSync(file).toString("base64") };
  });
}

/** Curseur opaque de pagination (décalage). */
const encodeCursor = (offset: number) => Buffer.from(String(offset)).toString("base64url");
const decodeCursor = (cursor: string | undefined) => {
  if (!cursor) return 0;
  const n = Number(Buffer.from(cursor, "base64url").toString());
  if (!Number.isInteger(n) || n < 0) throw new Error("Curseur invalide");
  return n;
};

/**
 * Serveur MCP de Yume (Streamable HTTP, sans état) : un assistant externe pilote Yume comme un utilisateur.
 * Il liste projets, threads et agents ; lance un thread (agent, modèle, mode, worktree, pièces jointes) ;
 * envoie, met en file ou redirige des messages ; suit un tour ; lit messages et activité ; répond aux
 * approbations ; clôture. Les agents lancés par Yume l'utilisent aussi pour les approbations interactives
 * (Claude Code `--permission-prompt-tool`) et pour créer des sous-threads.
 */
export function createYumeMcpServer(deps: YumeMcpDeps, callerThreadId: string | null): McpServer {
  const { store, providers, turns, threads, bus } = deps;
  const server = new McpServer(
    { name: "yume", version: deps.version },
    {
      instructions: [
        "Yume orchestre des agents de code (Claude Code, Codex, Gemini CLI, Cursor, Antigravity) dans des threads rattachés à des projets.",
        "Déléguer une tâche : list_projects → list_providers → create_thread (avec message) → wait_for_thread jusqu'à status idle → read_thread.",
        "Un thread occupé accepte quand même send_message : delivery=queue le met en file, steer interrompt le tour et repart avec le nouveau message.",
        "Si wait_for_thread renvoie des approbations en attente, réponds avec respond_approval (ou laisse l'utilisateur le faire dans l'app).",
        "Les attentes sont bornées (90 s par défaut) : rappelle wait_for_thread tant que status vaut running.",
      ].join("\n"),
    },
  );

  const requireThread = (threadId: string) => {
    const thread = store.getThread(threadId);
    if (!thread) throw new Error(`Thread introuvable : ${threadId}`);
    return thread;
  };

  /** Attend la fin du tour, une approbation en attente ou l'expiration du délai. */
  const waitFor = async (threadId: string, timeoutSeconds: number, stopOnApproval: boolean) => {
    const deadline = Date.now() + timeoutSeconds * 1000;
    let reason: "idle" | "approval" | "timeout" = "timeout";
    while (Date.now() < deadline) {
      if (!turns.isBusy(threadId)) {
        reason = "idle";
        break;
      }
      if (stopOnApproval && turns.listApprovals(threadId).length) {
        reason = "approval";
        break;
      }
      const tick = new Promise((r) => setTimeout(r, turns.isRunning(threadId) ? 400 : 50).unref());
      // Entre deux tours (file en cours de vidage), on laisse la boucle d'événements avancer.
      await (turns.isRunning(threadId) ? Promise.race([turns.waitForIdle(threadId), tick]) : tick);
    }
    if (reason === "timeout" && !turns.isBusy(threadId)) reason = "idle";
    return reason;
  };

  /** État d'un thread après une attente : statut, dernière réponse, file, approbations en attente. */
  const threadState = (threadId: string, reason?: string) => {
    const thread = requireThread(threadId);
    const running = turns.isBusy(threadId);
    const approvals = turns.listApprovals(threadId);
    const { text: reply, state } = threads.lastAssistantText(threadId);
    return {
      threadId,
      status: running ? (approvals.length ? "waiting_approval" : "running") : thread.status,
      ...(reason ? { stoppedBecause: reason } : {}),
      reply,
      replyState: state,
      queue: turns.queue(threadId).map((q) => ({ id: q.id, text: excerpt(q.text, 300), attachments: q.attachments.length })),
      pendingApprovals: approvals.map((a) => ({ requestId: a.requestId, toolName: a.toolName, title: a.title, input: a.input, at: iso(a.createdAt) })),
      ...(running ? { hint: "Tour en cours : rappelle wait_for_thread." } : {}),
    };
  };

  /* Projets et agents */

  server.registerTool(
    "list_projects",
    { description: "Liste les projets (dossiers de code sur la machine du daemon) connus de Yume.", inputSchema: z.object({}) },
    async () =>
      text(
        store.listProjects().map((p) => ({
          id: p.id,
          name: p.name,
          path: p.path,
          threads: store.listThreads({ projectId: p.id }).length,
          updatedAt: iso(p.updatedAt),
        })),
      ),
  );

  server.registerTool(
    "add_project",
    {
      description: "Ajoute un projet : un dossier existant sur la machine du daemon (chemin absolu).",
      inputSchema: z.object({ path: z.string().min(1).max(4096), name: z.string().min(1).max(120).optional() }),
    },
    async ({ path, name }) => {
      const dir = resolve(path);
      if (!isAbsolute(path) || !existsSync(dir) || !statSync(dir).isDirectory()) throw new Error(`Dossier introuvable sur la machine du daemon : ${path}`);
      const existing = store.listProjects().find((p) => p.path === dir);
      if (existing) return text({ ...existing, alreadyKnown: true });
      const project = store.createProject({ name: name ?? basename(dir), path: dir });
      bus.publish({ type: "project.updated", project });
      return text(project);
    },
  );

  server.registerTool(
    "list_providers",
    {
      description: "Liste les agents (providers) : disponibilité, modèles, capacités (reprise, MCP, approbations interactives, images).",
      inputSchema: z.object({ refresh: z.boolean().optional().describe("Relancer la détection des CLI") }),
    },
    async ({ refresh }) => {
      if (refresh) providers.invalidate();
      return text({
        modes: {
          "approval-required": "L'agent demande l'accord avant d'éditer ou d'exécuter",
          "auto-accept-edits": "Éditions acceptées, le reste encadré",
          "full-access": "Accès complet, sans confirmation",
        },
        providers: (await providers.list()).map((p) => ({
          id: p.id,
          label: p.label,
          available: p.availability.state === "ready",
          availability: p.availability,
          defaultModel: p.defaultModel,
          models: p.models.map((m) => ({ id: m.id || null, label: m.label, hint: m.hint })),
          capabilities: p.capabilities,
        })),
      });
    },
  );

  /* Threads */

  server.registerTool(
    "list_threads",
    {
      description: "Liste les threads (les plus récents d'abord), filtrables par projet, statut ou texte du titre. Paginé.",
      inputSchema: z.object({
        projectId: z.string().optional(),
        status: z.enum(["idle", "running", "error"]).optional(),
        query: z.string().max(200).optional().describe("Filtre sur le titre (insensible à la casse)"),
        includeArchived: z.boolean().optional().describe("Inclure les threads clôturés"),
        limit: z.number().int().min(1).max(200).default(50),
        cursor: z.string().optional().describe("nextCursor d'un appel précédent"),
      }),
    },
    async ({ projectId, status, query, includeArchived, limit, cursor }) => {
      const q = query?.trim().toLowerCase();
      const all = store
        .listThreads({ projectId, includeArchived })
        .filter((t) => (!status || t.status === status) && (!q || t.title.toLowerCase().includes(q)))
        .sort((a, b) => b.updatedAt - a.updatedAt);
      const offset = decodeCursor(cursor);
      const page = all.slice(offset, offset + limit);
      return text({
        total: all.length,
        threads: page.map((t) => ({ ...threadSummary(t), queued: turns.queue(t.id).length, pendingApprovals: turns.listApprovals(t.id).length })),
        nextCursor: offset + limit < all.length ? encodeCursor(offset + limit) : null,
      });
    },
  );

  server.registerTool(
    "get_thread",
    {
      description: "État complet d'un thread : résumé, dernière réponse, file d'attente, approbations en attente.",
      inputSchema: z.object({ threadId: z.string() }),
    },
    async ({ threadId }) => text({ thread: threadSummary(requireThread(threadId)), ...threadState(threadId) }),
  );

  server.registerTool(
    "create_thread",
    {
      description:
        "Crée un thread dans un projet et, si message est fourni, lance aussitôt le premier tour. " +
        "workspace=worktree isole le travail dans un worktree git (nouvelle branche yume/…). " +
        "Appelé depuis un thread Yume, le nouveau thread devient son sous-thread.",
      inputSchema: z.object({
        projectId: z.string(),
        providerId: z.string().default("claude-code").describe("Voir list_providers"),
        model: z.string().optional().describe("Identifiant de modèle (list_providers) ; défaut de l'agent sinon"),
        title: z.string().max(200).optional(),
        mode: z.enum(EXECUTION_MODES as unknown as [string, ...string[]]).optional(),
        workspace: z.enum(["root", "worktree"]).default("root"),
        parentThreadId: z.string().optional().describe("Rattacher comme sous-thread d'un thread existant"),
        message: z.string().max(200_000).optional().describe("Premier message, envoyé tout de suite"),
        attachments: z.array(attachmentSchema).max(10).optional(),
        wait: z.boolean().default(false).describe("Attendre la fin du premier tour (borné par timeoutSeconds)"),
        timeoutSeconds: z.number().int().min(1).max(3600).default(DEFAULT_WAIT_SECONDS),
      }),
    },
    async (args) => {
      const attachments = resolveAttachments(args.attachments);
      const thread = await threads.create({
        projectId: args.projectId,
        providerId: args.providerId,
        model: args.model,
        title: args.title,
        mode: args.mode as Thread["mode"] | undefined,
        workspace: args.workspace,
        parentThreadId: args.parentThreadId ?? callerThreadId,
      });
      if (!args.message?.trim() && !attachments.length) return text({ thread: threadSummary(thread) });
      const sent = turns.submit(thread.id, args.message ?? "", attachments, "now");
      if (!args.wait) return text({ thread: threadSummary(requireThread(thread.id)), sent });
      const reason = await waitFor(thread.id, args.timeoutSeconds, true);
      return text({ thread: threadSummary(requireThread(thread.id)), sent, ...threadState(thread.id, reason) });
    },
  );

  server.registerTool(
    "send_message",
    {
      description:
        "Envoie un message à un thread. Thread libre : le tour démarre. Thread occupé : delivery=auto ou queue le met en file " +
        "(envoyé à la fin du tour), steer interrompt le tour en cours et repart avec ce message, now échoue. " +
        "wait=true attend la fin du tour (ou une approbation) et renvoie la réponse.",
      inputSchema: z.object({
        threadId: z.string(),
        text: z.string().max(200_000),
        attachments: z.array(attachmentSchema).max(10).optional(),
        delivery: z.enum(SEND_DELIVERIES).default("auto"),
        wait: z.boolean().default(true),
        timeoutSeconds: z.number().int().min(1).max(3600).default(DEFAULT_WAIT_SECONDS),
      }),
    },
    async ({ threadId, text: message, attachments, delivery, wait, timeoutSeconds }) => {
      if (threadId === callerThreadId) throw new Error("Un thread ne peut pas s'envoyer un message à lui-même.");
      requireThread(threadId);
      const sent = turns.submit(threadId, message, resolveAttachments(attachments), delivery);
      if (!wait) return text({ sent, ...threadState(threadId) });
      // Un message en file n'est traité qu'après le tour courant : on attend jusqu'à son propre tour.
      const reason = await waitFor(threadId, timeoutSeconds, true);
      return text({ sent, ...threadState(threadId, reason) });
    },
  );

  server.registerTool(
    "wait_for_thread",
    {
      description:
        "Attend que le thread redevienne libre (ou qu'une approbation attende une réponse), au plus timeoutSeconds. " +
        "Renvoie le statut, la dernière réponse, la file et les approbations en attente.",
      inputSchema: z.object({
        threadId: z.string(),
        timeoutSeconds: z.number().int().min(1).max(3600).default(DEFAULT_WAIT_SECONDS),
        stopOnApproval: z.boolean().default(true).describe("Rendre la main dès qu'une approbation est demandée"),
      }),
    },
    async ({ threadId, timeoutSeconds, stopOnApproval }) => {
      if (threadId === callerThreadId) throw new Error("Un thread ne peut pas s'attendre lui-même.");
      requireThread(threadId);
      const reason = await waitFor(threadId, timeoutSeconds, stopOnApproval);
      return text(threadState(threadId, reason));
    },
  );

  server.registerTool(
    "read_thread",
    {
      description:
        "Lit les messages d'un thread, du plus ancien au plus récent, par pages. before (id de message) remonte dans l'historique, " +
        "after ne renvoie que les messages postérieurs. detail=full donne les parties (texte, outils, approbations, pièces jointes).",
      inputSchema: z.object({
        threadId: z.string(),
        limit: z.number().int().min(1).max(200).default(20),
        before: z.string().optional().describe("Messages antérieurs à cet id (page précédente)"),
        after: z.string().optional().describe("Messages postérieurs à cet id (suivi incrémental)"),
        detail: z.enum(["text", "full"]).default("text"),
        includeDiffs: z.boolean().default(false).describe("Avec detail=full : inclure les diffs des éditions"),
      }),
    },
    async ({ threadId, limit, before, after, detail, includeDiffs }) => {
      const thread = requireThread(threadId);
      const all = store.listMessages(threadId);
      let start = 0;
      let end = all.length;
      if (after) {
        const i = all.findIndex((m) => m.id === after);
        if (i < 0) throw new Error(`Message introuvable : ${after}`);
        start = i + 1;
        end = Math.min(all.length, start + limit);
      } else {
        if (before) {
          const i = all.findIndex((m) => m.id === before);
          if (i < 0) throw new Error(`Message introuvable : ${before}`);
          end = i;
        }
        start = Math.max(0, end - limit);
      }
      const page = all.slice(start, end);
      return text({
        thread: threadSummary(thread),
        running: turns.isRunning(threadId),
        total: all.length,
        messages: page.map((m) => messageView(m, detail, includeDiffs)),
        olderCursor: start > 0 ? page[0]?.id : null,
        newerCursor: end < all.length ? page.at(-1)?.id ?? null : null,
      });
    },
  );

  server.registerTool(
    "get_thread_activity",
    {
      description:
        "Activité d'un thread : appels d'outils (lecture, commande, édition, MCP…) et approbations, du plus ancien au plus récent, paginés. " +
        "turnId restreint à un tour.",
      inputSchema: z.object({
        threadId: z.string(),
        turnId: z.string().optional(),
        limit: z.number().int().min(1).max(500).default(50),
        cursor: z.string().optional().describe("nextCursor d'un appel précédent"),
        includeDiffs: z.boolean().default(false),
      }),
    },
    async ({ threadId, turnId, limit, cursor, includeDiffs }) => {
      requireThread(threadId);
      const items = store
        .listMessages(threadId)
        .filter((m) => m.role === "assistant" && (!turnId || m.turnId === turnId))
        .flatMap((m) =>
          m.parts
            .filter((p) => p.kind === "tool" || p.kind === "approval")
            .map((p) => ({ turnId: m.turnId, messageId: m.id, at: iso(m.createdAt), ...partView(p, includeDiffs) })),
        );
      const offset = decodeCursor(cursor);
      return text({
        total: items.length,
        items: items.slice(offset, offset + limit),
        nextCursor: offset + limit < items.length ? encodeCursor(offset + limit) : null,
      });
    },
  );

  server.registerTool(
    "get_thread_changes",
    {
      description: "Modifications git du dossier du thread (branche, fichiers A/M/D) et, si path est fourni, le diff de ce fichier.",
      inputSchema: z.object({ threadId: z.string(), path: z.string().max(4096).optional() }),
    },
    async ({ threadId, path }) => {
      const thread = requireThread(threadId);
      const status = await gitStatus(thread.cwd);
      return text(path ? { status, diff: await gitDiff(thread.cwd, path) } : { status });
    },
  );

  server.registerTool(
    "update_thread",
    {
      description: "Renomme un thread ou change son agent, son modèle ou son mode (pris en compte au tour suivant).",
      inputSchema: z.object({
        threadId: z.string(),
        title: z.string().min(1).max(200).optional(),
        providerId: z.string().optional(),
        model: z.string().nullable().optional(),
        mode: z.enum(EXECUTION_MODES as unknown as [string, ...string[]]).optional(),
      }),
    },
    async ({ threadId, title, providerId, model, mode }) => {
      const existing = requireThread(threadId);
      if (providerId !== undefined && providerId !== existing.providerId) {
        if (turns.isRunning(threadId)) throw new Error("Tour en cours : attends la fin avant de changer d'agent.");
        if (!providers.get(providerId)) throw new Error(`Provider inconnu : ${providerId}`);
      }
      const thread = store.updateThread(threadId, {
        ...(title !== undefined ? { title } : {}),
        ...(providerId !== undefined && providerId !== existing.providerId ? { providerId, providerSessionId: null } : {}),
        ...(model !== undefined ? { model } : {}),
        ...(mode !== undefined ? { mode: mode as Thread["mode"] } : {}),
      });
      bus.publish({ type: "thread.updated", thread });
      return text(threadSummary(thread));
    },
  );

  server.registerTool(
    "interrupt_thread",
    {
      description: "Interrompt le tour en cours d'un thread (la file d'attente est conservée).",
      inputSchema: z.object({ threadId: z.string() }),
    },
    async ({ threadId }) => text({ interrupted: turns.interrupt(threadId) }),
  );

  server.registerTool(
    "remove_queued_message",
    {
      description: "Retire un message de la file d'attente d'un thread.",
      inputSchema: z.object({ threadId: z.string(), queueId: z.string() }),
    },
    async ({ threadId, queueId }) => text({ removed: turns.dequeue(threadId, queueId), queue: turns.queue(threadId) }),
  );

  server.registerTool(
    "send_queued_now",
    {
      description:
        "Envoie tout de suite un message de la file d'attente (avec ses pièces jointes) : le tour en cours est redirigé vers ce message.",
      inputSchema: z.object({ threadId: z.string(), queueId: z.string() }),
    },
    async ({ threadId, queueId }) => {
      if (threadId === callerThreadId) throw new Error("Un thread ne peut pas se rediriger lui-même.");
      return text({ promoted: turns.promote(threadId, queueId), queue: turns.queue(threadId) });
    },
  );

  server.registerTool(
    "settle_thread",
    {
      description:
        "Clôture un thread : arrête le tour et le terminal, vide la file, archive le thread. removeWorktree supprime aussi le dossier du worktree (la branche reste).",
      inputSchema: z.object({ threadId: z.string(), removeWorktree: z.boolean().default(false) }),
    },
    async ({ threadId, removeWorktree }) => {
      if (threadId === callerThreadId) throw new Error("Un thread ne peut pas se clôturer lui-même.");
      return text(threadSummary(await threads.settle(threadId, removeWorktree)));
    },
  );

  server.registerTool(
    "reopen_thread",
    { description: "Rouvre un thread clôturé.", inputSchema: z.object({ threadId: z.string() }) },
    async ({ threadId }) => {
      requireThread(threadId);
      const thread = store.updateThread(threadId, { archivedAt: null });
      bus.publish({ type: "thread.updated", thread });
      return text(threadSummary(thread));
    },
  );

  /* Approbations */

  server.registerTool(
    "list_approvals",
    {
      description: "Demandes d'approbation en attente (mode « approbation requise »), pour un thread ou pour tous.",
      inputSchema: z.object({ threadId: z.string().optional() }),
    },
    async ({ threadId }) =>
      text(turns.listApprovals(threadId).map((a) => ({ ...a, createdAt: iso(a.createdAt), threadTitle: store.getThread(a.threadId)?.title }))),
  );

  server.registerTool(
    "respond_approval",
    {
      description: "Autorise ou refuse une demande d'approbation en attente (comme les boutons de la carte dans l'app).",
      inputSchema: z.object({ threadId: z.string(), requestId: z.string(), decision: z.enum(["allow", "deny"]) }),
    },
    async ({ threadId, requestId, decision }) => {
      if (threadId === callerThreadId) throw new Error("Un agent ne peut pas approuver ses propres demandes.");
      const ok = turns.respondApproval(threadId, requestId, decision);
      if (!ok) throw new Error("Demande introuvable ou déjà traitée.");
      return text({ ok, decision });
    },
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
