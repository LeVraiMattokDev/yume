import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";

const at = (seconds: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString();

const PROJECTS = "CREATE TABLE projection_projects (project_id TEXT PRIMARY KEY, title TEXT, workspace_root TEXT)";
const PLAIN = `
  CREATE TABLE projection_threads (thread_id TEXT PRIMARY KEY, project_id TEXT, title TEXT, worktree_path TEXT, runtime_mode TEXT, model_selection_json TEXT, created_at TEXT, updated_at TEXT, deleted_at TEXT);
  CREATE TABLE projection_thread_messages (message_id TEXT PRIMARY KEY, thread_id TEXT, role TEXT, text TEXT, is_streaming INTEGER, attachments_json TEXT, created_at TEXT, updated_at TEXT);
  CREATE TABLE provider_session_runtime (thread_id TEXT PRIMARY KEY, provider_name TEXT, resume_cursor_json TEXT)`;
const TYPED = `
  CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT PRIMARY KEY, project_id TEXT, deleted_at TEXT, payload_json TEXT, fork_run_ids_json TEXT);
  CREATE TABLE orchestration_v2_projection_runs (run_id TEXT PRIMARY KEY, thread_id TEXT, status TEXT);
  CREATE TABLE orchestration_v2_projection_messages (message_id TEXT PRIMARY KEY, thread_id TEXT);
  CREATE TABLE orchestration_v2_projection_turn_items (turn_item_id TEXT PRIMARY KEY, thread_id TEXT, run_id TEXT, ordinal INTEGER, payload_json TEXT);
  CREATE TABLE orchestration_v2_projection_provider_threads (provider_thread_id TEXT PRIMARY KEY, payload_json TEXT);
  CREATE TABLE orchestration_v2_projection_subagents (subagent_id TEXT PRIMARY KEY, child_thread_id TEXT, origin TEXT);
  CREATE TABLE orchestration_v2_legacy_imports (thread_id TEXT PRIMARY KEY, transcript_imported_at TEXT)`;

export interface T3ThreadInput {
  id: string;
  projectId?: string;
  driver?: string;
  sessionId?: string;
  payload?: Record<string, unknown>;
  forkRunIds?: string[];
  /** Items per run. */
  runs: { id: string; status?: string; items: Record<string, unknown>[] }[];
}

/** A T3 Code folder with the tables and the columns the import reads. */
export function makeT3(home: string, file: "statev2.sqlite" | "state.sqlite" = "statev2.sqlite") {
  mkdirSync(join(home, "userdata", "attachments"), { recursive: true });
  const db = new Database(join(home, "userdata", file));
  db.exec([PROJECTS, PLAIN, ...(file === "statev2.sqlite" ? [TYPED] : [])].join(";"));
  let clock = 0;

  return {
    db,
    project: (id: string, title: string, path: string) => db.prepare("INSERT INTO projection_projects VALUES (?, ?, ?)").run(id, title, path),
    attachment: (name: string, content: string) => writeFileSync(join(home, "userdata", "attachments", name), content),
    thread({ id, projectId = "p", driver = "codex", sessionId, payload, forkRunIds, runs }: T3ThreadInput) {
      const data = { title: id, activeProviderThreadId: `agent-${id}`, runtimeMode: "full-access", createdAt: at(clock), updatedAt: at(clock), ...payload };
      db.prepare("INSERT INTO orchestration_v2_projection_threads VALUES (?, ?, NULL, ?, ?)").run(id, projectId, JSON.stringify(data), forkRunIds ? JSON.stringify(forkRunIds) : null);
      db.prepare("INSERT INTO orchestration_v2_projection_provider_threads VALUES (?, ?)").run(`agent-${id}`, JSON.stringify({ driver, nativeThreadRef: { nativeId: sessionId } }));
      db.prepare("INSERT INTO orchestration_v2_projection_messages VALUES (?, ?)").run(`message-${id}`, id);
      for (const run of runs) {
        db.prepare("INSERT INTO orchestration_v2_projection_runs VALUES (?, ?, ?)").run(run.id, id, run.status ?? "completed");
        for (const item of run.items) {
          clock++;
          const full = { id: `item-${clock}`, status: "completed", providerTurnId: "turn", startedAt: at(clock), completedAt: at(clock), ...item };
          db.prepare("INSERT INTO orchestration_v2_projection_turn_items VALUES (?, ?, ?, ?, ?)").run(full.id, id, run.id, clock, JSON.stringify(full));
        }
      }
    },
    plainThread(id: string, driver: string, cursor: unknown, messages: { role: string; text: string; attachments?: unknown[] }[]) {
      db.prepare("INSERT INTO projection_threads VALUES (?, 'p', ?, NULL, 'approval-required', ?, ?, ?, NULL)").run(id, id, JSON.stringify({ provider: driver, model: "gpt-6" }), at(0), at(0));
      db.prepare("INSERT INTO provider_session_runtime VALUES (?, ?, ?)").run(id, driver, JSON.stringify(cursor));
      messages.forEach((m, i) =>
        db.prepare("INSERT INTO projection_thread_messages VALUES (?, ?, ?, ?, 0, ?, ?, ?)").run(`${id}-${i}`, id, m.role, m.text, JSON.stringify(m.attachments ?? []), at(i), at(i)),
      );
    },
  };
}
