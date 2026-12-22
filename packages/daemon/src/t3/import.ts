import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, parse, resolve } from "node:path";
import { EFFORT_LADDER, EXECUTION_MODES, type ExecutionMode, type Project, type T3Import, type T3Status, type Thread } from "@yume/protocol";
import { attachmentPath } from "../attachments.ts";
import type { ProviderRegistry } from "../providers/registry.ts";
import type { SettingsService } from "../settings.ts";
import { newId, type Store } from "../store.ts";
import type { ThreadService } from "../threads.ts";
import type { EventBus, TurnRunner } from "../turns.ts";
import { convertItems, type TakeFile } from "./convert.ts";
import { T3Reader, type T3Thread } from "./read.ts";

export interface T3ImportDeps {
  store: Store;
  providers: ProviderRegistry;
  settings: SettingsService;
  threads: ThreadService;
  turns: TurnRunner;
  bus: EventBus;
  dataDir: string;
  /** T3 Code's folder; its own default when omitted. */
  home?: string;
}

/** T3 Code's agents that Yume has too. The threads of the others go to the default agent, which is given the conversation. */
const AGENTS: Record<string, string> = { claudeAgent: "claude-code", codex: "codex", cursor: "cursor", gemini: "gemini", antigravity: "antigravity" };

/** The same T3 Code thread always gets the same id here: importing again only brings what is missing. */
const threadIdOf = (t3Id: string) => `thr_${createHash("sha256").update(t3Id).digest("base64url").slice(0, 16)}`;

/** Brings the threads of T3 Code into Yume. T3 Code's own files are only read. */
export class T3ImportService {
  private readonly home: string;
  private running: Promise<T3Import> | null = null;

  constructor(private readonly deps: T3ImportDeps) {
    this.home = resolve(deps.home ?? process.env.T3CODE_HOME ?? join(homedir(), ".t3"));
  }

  /** Null when T3 Code never ran on this machine. */
  status(): T3Status | null {
    const reader = T3Reader.open(this.home);
    if (!reader) return null;
    try {
      const threads = reader.threads();
      return { threads: threads.length, imported: threads.filter((t) => this.deps.store.getThread(threadIdOf(t.id))).length };
    } finally {
      reader.close();
    }
  }

  /** Asked again while it runs: the same import. */
  import(): Promise<T3Import> {
    this.running ??= this.importAll().finally(() => (this.running = null));
    return this.running;
  }

  private async importAll(): Promise<T3Import> {
    const result: T3Import = { imported: 0, failed: 0 };
    const reader = T3Reader.open(this.home);
    if (!reader) return result;
    try {
      const files = existsSync(reader.attachmentsDir) ? new Map(readdirSync(reader.attachmentsDir).map((file) => [parse(file).name, join(reader.attachmentsDir, file)])) : new Map<string, string>();
      for (const t3 of reader.threads()) {
        if (this.deps.store.getThread(threadIdOf(t3.id))) continue;
        try {
          const project = this.projectFor(t3);
          await this.deps.turns.gate.run(project.id, async () => this.importThread(reader, t3, project, files));
          result.imported++;
        } catch (err) {
          console.error(`[t3] could not import ${t3.id}`, err);
          result.failed++;
        }
        // A long history does not hold the daemon: it answers between two threads.
        await new Promise((r) => setImmediate(r));
      }
      return result;
    } finally {
      reader.close();
    }
  }

  /** The Yume project on the same folder, or a new one. */
  private projectFor(t3: T3Thread): Project {
    const { store, threads, bus } = this.deps;
    if (!t3.project) return threads.scratchProject();
    const path = resolve(t3.project.path);
    const same = (other: string) => (process.platform === "win32" ? resolve(other).toLowerCase() === path.toLowerCase() : resolve(other) === path);
    const known = store.listProjects().find((p) => !p.scratch && same(p.path));
    if (known) return known;
    const project = store.createProject({ name: t3.project.title.slice(0, 120), path });
    bus.publish({ type: "project.updated", project });
    return project;
  }

  private importThread(reader: T3Reader, t3: T3Thread, project: Project, files: Map<string, string>) {
    const { store, providers, settings, bus, dataDir } = this.deps;
    const id = threadIdOf(t3.id);
    const takeFile: TakeFile = (attachment) => {
      const from = files.get(attachment.id);
      if (!from) return null;
      const path = attachmentPath(dataDir, id, attachment.name);
      mkdirSync(dirname(path), { recursive: true });
      copyFileSync(from, path);
      return { kind: "attachment", name: attachment.name, mime: attachment.mimeType ?? "application/octet-stream", size: statSync(path).size, path };
    };

    try {
      const turns: string[] = [];
      const messages = convertItems(reader.items(t3.id), takeFile).map(({ turn, ...m }) => ({
        ...m,
        id: newId("msg"),
        threadId: id,
        turnId: (turns[turn] ??= newId("turn")),
        state: "complete" as const,
      }));
      const last = messages.at(-1);
      if (!last) throw new Error("No messages");

      const agent = AGENTS[t3.driver];
      const providerId = agent && providers.get(agent) ? agent : (settings.get().defaultProviderId ?? "claude-code");
      const model = providerId === agent ? t3.model : (providers.get(providerId)?.descriptor.defaultModel ?? null);
      // The folder may be gone since: the project's takes over, where the agent does not find its session.
      const moved = t3.worktreePath !== null && !existsSync(t3.worktreePath);
      const sessionId = moved ? null : resumable(providerId, agent, t3.sessionId);
      const parentId = t3.parentId && threadIdOf(t3.parentId);
      const thread: Thread = {
        id,
        projectId: project.id,
        title: t3.title.trim().slice(0, 200) || "New thread",
        providerId,
        model,
        status: "idle",
        mode: EXECUTION_MODES.includes(t3.mode as ExecutionMode) ? (t3.mode as ExecutionMode) : settings.get().defaultMode,
        effort: (EFFORT_LADDER as readonly string[]).includes(t3.effort ?? "") ? t3.effort : null,
        cwd: moved ? project.path : (t3.worktreePath ?? project.path),
        // Its worktree stays T3 Code's: Yume works in it, and never removes it.
        worktree: null,
        parentThreadId: parentId && store.getThread(parentId) ? parentId : null,
        bakuId: null,
        archivedAt: t3.archivedAt,
        providerSessionId: sessionId,
        sessions: sessionId ? { [providerId]: { sessionId, seenMessageId: last.id } } : null,
        createdAt: t3.createdAt,
        updatedAt: last.updatedAt || t3.updatedAt,
      };
      // Tells an agent that joins the thread who wrote these replies.
      const started = turns.filter(Boolean).map((turnId) => ({ turnId, type: "turn.started", payload: { providerId: agent ?? t3.driver, model: t3.model } }));
      store.importThread(thread, messages, started);
      bus.publish({ type: "thread.updated", thread });
    } catch (err) {
      rmSync(join(dataDir, "attachments", id), { recursive: true, force: true });
      throw err;
    }
  }
}

/**
 * The session to go on with, for the agents whose ids T3 Code keeps as they are. Claude Code refuses
 * a session it erased (it does after a month): without one, the next message brings the conversation.
 */
function resumable(providerId: string, agent: string | undefined, sessionId: string | null): string | null {
  if (!sessionId || providerId !== agent) return null;
  if (agent === "codex") return sessionId;
  return agent === "claude-code" && claudeSessionExists(sessionId) ? sessionId : null;
}

function claudeSessionExists(sessionId: string): boolean {
  const projects = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects");
  return existsSync(projects) && readdirSync(projects).some((folder) => existsSync(join(projects, folder, `${sessionId}.jsonl`)));
}
