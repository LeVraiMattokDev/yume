import { existsSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";

/** What T3 Code keeps, read without ever writing to it. Payloads are its own JSON: every field may be missing. */
export type Json = Record<string, any>;

export interface T3Thread {
  id: string;
  title: string;
  /** Null for the threads T3 Code ran without a project. */
  project: { title: string; path: string } | null;
  /** Folder the agent worked in, when it is not the project's. */
  worktreePath: string | null;
  /** T3 Code's name for the agent ("claudeAgent", "codex"). */
  driver: string;
  model: string | null;
  effort: string | null;
  mode: string;
  /** The agent's own session. */
  sessionId: string | null;
  /** Thread that delegated this one. */
  parentId: string | null;
  createdAt: number;
  updatedAt: number;
  /** Archived or settled. */
  archivedAt: number | null;
}

interface ThreadRow {
  id: string;
  payload: string;
  path: string | null;
  project: string | null;
}

const time = (iso: unknown) => (typeof iso === "string" ? Date.parse(iso) || null : null);

const parse = (json: unknown): Json => {
  try {
    const value: unknown = typeof json === "string" ? JSON.parse(json) : null;
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
};

/**
 * T3 Code's database. `statev2.sqlite` holds typed items (messages, commands, edits), and the threads
 * of an older version it has not converted yet; `state.sqlite`, before it, only holds messages.
 */
export class T3Reader {
  private readonly db: Database.Database;
  private readonly tables: Set<string>;

  private constructor(
    private readonly home: string,
    file: string,
  ) {
    this.db = new Database(file, { readonly: true, fileMustExist: true });
    this.db.pragma("busy_timeout = 5000");
    this.tables = new Set(this.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[]);
  }

  /** Null when T3 Code never ran here. */
  static open(home: string): T3Reader | null {
    const file = ["statev2.sqlite", "state.sqlite"].map((name) => join(home, "userdata", name)).find((path) => existsSync(path));
    return file ? new T3Reader(home, file) : null;
  }

  close() {
    this.db.close();
  }

  get attachmentsDir() {
    return join(this.home, "userdata", "attachments");
  }

  /** Threads that hold messages, oldest first: one always comes after the thread that delegated it. */
  threads(): T3Thread[] {
    const typed = this.typedThreads();
    const known = new Set(typed.map((t) => t.id));
    return [...typed, ...this.plainThreads().filter((t) => !known.has(t.id))].sort((a, b) => a.createdAt - b.createdAt);
  }

  private typedThreads(): T3Thread[] {
    if (!this.tables.has("orchestration_v2_projection_threads")) return [];
    // The agents' own sub-agents have a thread each: the call that started one already tells its result.
    const rows = this.db
      .prepare(
        `SELECT t.thread_id AS id, t.payload_json AS payload, p.workspace_root AS path, p.title AS project
         FROM orchestration_v2_projection_threads t LEFT JOIN projection_projects p ON p.project_id = t.project_id
         WHERE t.deleted_at IS NULL
           AND EXISTS (SELECT 1 FROM orchestration_v2_projection_messages m WHERE m.thread_id = t.thread_id)
           AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_subagents s WHERE s.child_thread_id = t.thread_id AND s.origin = 'provider_native')`,
      )
      .all() as ThreadRow[];
    const session = this.db.prepare("SELECT payload_json FROM orchestration_v2_projection_provider_threads WHERE provider_thread_id = ?").pluck();
    return rows.map((row) => {
      const t = parse(row.payload);
      const agent = parse(session.get(t.activeProviderThreadId ?? null));
      return {
        id: row.id,
        title: String(t.title ?? ""),
        project: this.projectOf(row),
        worktreePath: t.worktreePath ?? null,
        driver: agent.driver ?? t.providerInstanceId ?? "",
        ...choiceOf(t.modelSelection),
        mode: String(t.runtimeMode ?? ""),
        sessionId: agent.nativeThreadRef?.nativeId ?? null,
        parentId: t.lineage?.relationshipToParent === "subagent" ? t.lineage.parentThreadId : null,
        ...datesOf(t.createdAt, t.updatedAt),
        archivedAt: time(t.archivedAt) ?? (t.settledOverride === "settled" ? (time(t.settledAt) ?? time(t.updatedAt)) : null),
      };
    });
  }

  private plainThreads(): T3Thread[] {
    if (!this.tables.has("projection_threads")) return [];
    // Columns came with the versions: those an old database lacks read as undefined.
    const rows = this.db
      .prepare(
        `SELECT t.*, p.workspace_root AS path, p.title AS project
         FROM projection_threads t LEFT JOIN projection_projects p ON p.project_id = t.project_id
         WHERE t.deleted_at IS NULL AND EXISTS (SELECT 1 FROM projection_thread_messages m WHERE m.thread_id = t.thread_id)`,
      )
      .all() as Json[];
    const runtime = this.db.prepare("SELECT provider_name AS driver, resume_cursor_json AS cursor FROM provider_session_runtime WHERE thread_id = ?");
    return rows.map((t) => {
      const agent = runtime.get(t.thread_id) as { driver: string; cursor: string | null } | undefined;
      const selection = parse(t.model_selection_json);
      const cursor = parse(agent?.cursor);
      return {
        id: t.thread_id,
        title: t.title,
        project: this.projectOf({ path: t.path, project: t.project }),
        worktreePath: t.worktree_path ?? null,
        driver: agent?.driver ?? selection.instanceId ?? selection.provider ?? "",
        ...choiceOf(selection),
        mode: String(t.runtime_mode ?? ""),
        sessionId: cursor.resume ?? cursor.threadId ?? null,
        parentId: null,
        ...datesOf(t.created_at, t.updated_at),
        archivedAt: time(t.archived_at) ?? (t.settled_override === "settled" ? (time(t.settled_at) ?? time(t.updated_at)) : null),
      };
    });
  }

  private projectOf({ path, project }: Pick<ThreadRow, "path" | "project">): T3Thread["project"] {
    if (!path || path === join(this.home, "scratch")) return null;
    return { title: project || path, path };
  }

  /** The conversation, in order. A fork begins with the turns it shares with its source. */
  items(threadId: string): Json[] {
    if (this.tables.has("orchestration_v2_projection_turn_items") && !this.unconverted(threadId)) {
      const items = this.db
        .prepare(
          `SELECT i.payload_json FROM orchestration_v2_projection_turn_items i
           LEFT JOIN orchestration_v2_projection_runs r ON r.run_id = i.run_id
           WHERE (i.thread_id = @threadId OR i.run_id IN (
               SELECT value FROM orchestration_v2_projection_threads f, json_each(f.fork_run_ids_json) WHERE f.thread_id = @threadId))
             AND coalesce(r.status, '') <> 'rolled_back'
           ORDER BY i.thread_id = @threadId, i.ordinal`,
        )
        .pluck()
        .all({ threadId });
      if (items.length) return items.map(parse);
    }
    if (!this.tables.has("projection_thread_messages")) return [];
    const messages = this.db.prepare("SELECT * FROM projection_thread_messages WHERE thread_id = ? ORDER BY created_at, rowid").all(threadId) as Json[];
    return messages.map((m) => ({
      type: m.role === "user" ? "user_message" : "assistant_message",
      status: m.is_streaming ? "interrupted" : "completed",
      text: m.text,
      attachments: Object.values(parse(m.attachments_json)),
      startedAt: m.created_at,
      completedAt: m.updated_at,
    }));
  }

  /** T3 Code converts the threads of its older version when they are opened: until then only their last messages are typed. */
  private unconverted(threadId: string): boolean {
    if (!this.tables.has("orchestration_v2_legacy_imports")) return false;
    return Boolean(this.db.prepare("SELECT 1 FROM orchestration_v2_legacy_imports WHERE thread_id = ? AND transcript_imported_at IS NULL").get(threadId));
  }
}

/** Options are a list of `{ id, value }`, or an object in the oldest versions. */
function choiceOf(selection: Json | undefined): Pick<T3Thread, "model" | "effort"> {
  const options: unknown = selection?.options;
  const value = (id: string) => (Array.isArray(options) ? options.find((o) => o?.id === id)?.value : (options as Json | undefined)?.[id]);
  const effort: unknown = value("effort") ?? value("reasoningEffort");
  return { model: selection?.model ?? null, effort: typeof effort === "string" ? effort : null };
}

function datesOf(created: unknown, updated: unknown) {
  const createdAt = time(created) ?? time(updated) ?? Date.now();
  return { createdAt, updatedAt: time(updated) ?? createdAt };
}
