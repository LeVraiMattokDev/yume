import { join } from "node:path";
import type { ExecutionMode, Message, Thread } from "@yume/protocol";
import { createWorktree, removeWorktree } from "./git.ts";
import type { ProviderRegistry } from "./providers/registry.ts";
import { newId, type Store } from "./store.ts";
import type { TerminalManager } from "./terminal.ts";
import { RpcError, type EventBus, type TurnRunner } from "./turns.ts";

export interface ThreadServiceDeps {
  store: Store;
  providers: ProviderRegistry;
  turns: TurnRunner;
  terminals: TerminalManager;
  bus: EventBus;
  dataDir: string;
}

export interface CreateThreadInput {
  projectId: string;
  providerId: string;
  model?: string | null;
  title?: string;
  mode?: ExecutionMode;
  workspace?: "root" | "worktree";
  parentThreadId?: string | null;
}

/** Création, clôture et lecture des threads : partagé par le WebSocket et le serveur MCP de Yume. */
export class ThreadService {
  constructor(private readonly deps: ThreadServiceDeps) {}

  async create(input: CreateThreadInput): Promise<Thread> {
    const { store, providers, bus, dataDir } = this.deps;
    const project = store.getProject(input.projectId);
    if (!project) throw new RpcError("not_found", "Projet introuvable");
    const adapter = providers.get(input.providerId);
    if (!adapter) throw new RpcError("bad_request", `Provider inconnu : ${input.providerId}`);
    if (input.parentThreadId && !store.getThread(input.parentThreadId)) throw new RpcError("not_found", "Thread parent introuvable");

    const id = newId("thr");
    let worktree = null;
    if (input.workspace === "worktree") {
      try {
        worktree = await createWorktree({
          repo: project.path,
          root: join(dataDir, "worktrees"),
          projectName: project.name,
          threadId: id,
          title: input.title || project.name,
        });
      } catch (err) {
        throw new RpcError("bad_request", err instanceof Error ? err.message : String(err));
      }
    }
    const thread = store.createThread({
      id,
      projectId: project.id,
      providerId: input.providerId,
      model: input.model ?? adapter.descriptor.defaultModel ?? null,
      title: input.title,
      mode: input.mode ?? "auto-accept-edits",
      cwd: worktree?.path ?? project.path,
      worktree,
      parentThreadId: input.parentThreadId ?? null,
    });
    bus.publish({ type: "thread.updated", thread });
    return thread;
  }

  /** Clôture : arrête le tour et le terminal, archive le thread, supprime le worktree si demandé (la branche reste). */
  async settle(threadId: string, removeWorktreeDir: boolean): Promise<Thread> {
    const { store, turns, terminals, bus } = this.deps;
    const thread = store.getThread(threadId);
    if (!thread) throw new RpcError("not_found", "Thread introuvable");
    turns.clearQueue(threadId);
    turns.interrupt(threadId);
    await turns.waitForIdle(threadId);
    terminals.closeThread(threadId);
    let patch: Partial<Thread> = { archivedAt: Date.now(), status: "idle" };
    if (removeWorktreeDir && thread.worktree) {
      const project = store.getProject(thread.projectId);
      if (project) await removeWorktree(project.path, thread.worktree);
      patch = { ...patch, cwd: project?.path ?? thread.cwd };
    }
    const updated = store.updateThread(threadId, patch);
    bus.publish({ type: "thread.updated", thread: updated });
    return updated;
  }

  /** Dernière réponse de l'assistant d'un thread, en texte. */
  lastAssistantText(threadId: string): { text: string; state: Message["state"] | null } {
    const messages = this.deps.store.listMessages(threadId);
    const last = [...messages].reverse().find((m) => m.role === "assistant");
    return { text: last ? messageText(last) : "", state: last?.state ?? null };
  }
}

/** Rendu texte d'un message (texte + outils résumés), pour les clients MCP. */
export function messageText(m: Message): string {
  return m.parts
    .map((p) => {
      switch (p.kind) {
        case "text":
          return p.text;
        case "tool":
          return `[${p.status === "error" ? "✗" : "✓"} ${p.title}]`;
        case "attachment":
          return `[pièce jointe : ${p.name}]`;
        case "approval":
          return `[approbation ${p.status} : ${p.title}]`;
        default:
          return "";
      }
    })
    .filter(Boolean)
    .join("\n");
}
