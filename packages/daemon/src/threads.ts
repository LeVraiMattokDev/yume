import { join } from "node:path";
import type { ExecutionMode, Message, Thread } from "@yume/protocol";
import { createWorktree, removeWorktree } from "./git.ts";
import type { ProviderRegistry } from "./providers/registry.ts";
import type { SettingsService } from "./settings.ts";
import { newId, type Store } from "./store.ts";
import type { TerminalManager } from "./terminal.ts";
import { RpcError, type EventBus, type TurnRunner } from "./turns.ts";

export interface ThreadServiceDeps {
  store: Store;
  providers: ProviderRegistry;
  turns: TurnRunner;
  terminals: TerminalManager;
  bus: EventBus;
  settings: SettingsService;
  dataDir: string;
}

export interface CreateThreadInput {
  /** Omitted: thread without a project, in the scratch folder. */
  projectId?: string;
  /** Omitted: default provider of the settings. */
  providerId?: string;
  model?: string | null;
  title?: string;
  mode?: ExecutionMode;
  /** Omitted: the `defaultEffort` setting. Null: the agent's own setting. */
  effort?: string | null;
  workspace?: "root" | "worktree";
  parentThreadId?: string | null;
}

/** Creating, settling and reading threads: shared by the WebSocket and Yume's MCP server. */
export class ThreadService {
  constructor(private readonly deps: ThreadServiceDeps) {}

  async create(input: CreateThreadInput): Promise<Thread> {
    const { store, providers, bus, dataDir, settings } = this.deps;
    const project = input.projectId ? store.getProject(input.projectId) : this.scratchProject();
    if (!project) throw new RpcError("not_found", "Project not found");
    if (project.scratch && input.workspace === "worktree") throw new RpcError("bad_request", "No worktree without a project");
    const providerId = input.providerId ?? settings.get().defaultProviderId ?? "claude-code";
    const adapter = providers.get(providerId);
    if (!adapter) throw new RpcError("bad_request", `Unknown provider: ${providerId}`);
    if (input.parentThreadId && !store.getThread(input.parentThreadId)) throw new RpcError("not_found", "Parent thread not found");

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
      providerId,
      model: input.model ?? adapter.descriptor.defaultModel ?? null,
      title: input.title,
      mode: input.mode ?? settings.get().defaultMode,
      effort: input.effort !== undefined ? input.effort : settings.get().defaultEffort,
      cwd: worktree?.path ?? project.path,
      worktree,
      parentThreadId: input.parentThreadId ?? null,
    });
    bus.publish({ type: "thread.updated", thread });
    return thread;
  }

  /** The built-in project of threads without a project, created on first use, following the scratch folder setting. */
  scratchProject() {
    const { store, settings, bus } = this.deps;
    const dir = settings.scratchDir();
    let project = store.getScratchProject();
    if (!project) {
      project = store.createProject({ name: "Scratch", path: dir, scratch: true });
      bus.publish({ type: "project.updated", project });
    } else if (project.path !== dir) {
      project = store.setProjectPath(project.id, dir) ?? project;
      bus.publish({ type: "project.updated", project });
    }
    return project;
  }

  /** Settle: stops the turn and the terminal, archives the thread, removes the worktree if asked (the branch stays). */
  async settle(threadId: string, removeWorktreeDir: boolean): Promise<Thread> {
    const { store, turns, terminals, bus } = this.deps;
    const thread = store.getThread(threadId);
    if (!thread) throw new RpcError("not_found", "Thread not found");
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

  /** A thread's last assistant reply, as text. */
  lastAssistantText(threadId: string): { text: string; state: Message["state"] | null } {
    const messages = this.deps.store.listMessages(threadId);
    const last = [...messages].reverse().find((m) => m.role === "assistant");
    return { text: last ? messageText(last) : "", state: last?.state ?? null };
  }
}

/** Text rendering of a message (text + summarized tools), for MCP clients. */
export function messageText(m: Message): string {
  return m.parts
    .map((p) => {
      switch (p.kind) {
        case "text":
          return p.text;
        case "tool":
          return `[${p.status === "error" ? "✗" : "✓"} ${p.title}]`;
        case "attachment":
          return `[attachment: ${p.name}]`;
        case "approval":
          return `[approval ${p.status}: ${p.title}]`;
        default:
          return "";
      }
    })
    .filter(Boolean)
    .join("\n");
}
