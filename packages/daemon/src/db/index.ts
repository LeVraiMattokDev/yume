import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import type { MessagePart } from "@yume/protocol";
import { backUp, dropOlderCopies } from "./backup.ts";
import * as schema from "./schema.ts";

export type Db = BetterSQLite3Database<typeof schema>;

/**
 * Embedded migrations, versioned with `PRAGMA user_version`.
 * The Drizzle schema (schema.ts) remains the source of truth for queries;
 * `drizzle-kit generate` can produce future migrations.
 */
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    path TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE threads (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    provider_id TEXT NOT NULL,
    model TEXT,
    status TEXT NOT NULL DEFAULT 'idle',
    provider_session_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX threads_project_idx ON threads(project_id, updated_at);
  CREATE TABLE messages (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    turn_id TEXT,
    role TEXT NOT NULL,
    parts TEXT NOT NULL,
    state TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX messages_thread_idx ON messages(thread_id, created_at);
  CREATE TABLE events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    turn_id TEXT,
    type TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX events_thread_idx ON events(thread_id, seq);
  CREATE TABLE mcp_servers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    transport TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );
  `,
  // v2: execution modes, worktrees, sub-threads, archiving
  `
  ALTER TABLE threads ADD COLUMN mode TEXT NOT NULL DEFAULT 'auto-accept-edits';
  ALTER TABLE threads ADD COLUMN cwd TEXT NOT NULL DEFAULT '';
  ALTER TABLE threads ADD COLUMN worktree TEXT;
  ALTER TABLE threads ADD COLUMN parent_thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL;
  ALTER TABLE threads ADD COLUMN archived_at INTEGER;
  UPDATE threads SET cwd = (SELECT path FROM projects WHERE projects.id = threads.project_id) WHERE cwd = '';
  CREATE INDEX threads_parent_idx ON threads(parent_thread_id);
  `,
  // v3: threads without a project, settings, local usage log
  `
  ALTER TABLE projects ADD COLUMN scratch INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE usage_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    provider_id TEXT NOT NULL,
    model TEXT,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX usage_log_idx ON usage_log(provider_id, created_at);
  `,
  // v4: reasoning effort per thread. Antigravity used to list one model per thinking level
  // ("gemini-4-neon-high"): those threads keep the model and get the level as their effort.
  `
  ALTER TABLE threads ADD COLUMN effort TEXT;
  UPDATE threads SET effort = 'xhigh', model = substr(model, 1, length(model) - 6) WHERE provider_id = 'antigravity' AND model LIKE '%_-xhigh';
  UPDATE threads SET effort = 'medium', model = substr(model, 1, length(model) - 7) WHERE provider_id = 'antigravity' AND model LIKE '%_-medium';
  UPDATE threads SET effort = 'high', model = substr(model, 1, length(model) - 5) WHERE provider_id = 'antigravity' AND model LIKE '%_-high' AND effort IS NULL;
  UPDATE threads SET effort = 'low', model = substr(model, 1, length(model) - 4) WHERE provider_id = 'antigravity' AND model LIKE '%_-low';
  `,
  // v5: usage per model, with cache reads and writes. A turn that used several models logs one row
  // per model; turn_id keeps them counted as one turn.
  `
  ALTER TABLE usage_log ADD COLUMN cache_read_tokens INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE usage_log ADD COLUMN cache_write_tokens INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE usage_log ADD COLUMN turn_id TEXT;
  CREATE INDEX usage_log_time_idx ON usage_log(created_at);
  `,
  // v6: one session per agent in a thread, so switching back resumes it. The current session is
  // taken as up to date: its agent has seen the thread until now.
  `
  ALTER TABLE threads ADD COLUMN sessions TEXT;
  UPDATE threads SET sessions = json_object(provider_id, json_object(
      'sessionId', provider_session_id,
      'seenMessageId', (SELECT id FROM messages WHERE thread_id = threads.id ORDER BY created_at DESC, rowid DESC LIMIT 1)
    ))
    WHERE provider_session_id IS NOT NULL;
  `,
  // v7: Bakus. Deleting a Baku's thread takes the Baku with it, then its notes and routines.
  `
  ALTER TABLE threads ADD COLUMN baku_id TEXT;
  CREATE TABLE bakus (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    look TEXT NOT NULL,
    job TEXT NOT NULL,
    trust TEXT NOT NULL,
    windowed INTEGER NOT NULL DEFAULT 0,
    last_url TEXT,
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX bakus_thread_idx ON bakus(thread_id);
  CREATE TABLE baku_notes (
    id TEXT PRIMARY KEY,
    baku_id TEXT NOT NULL REFERENCES bakus(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX baku_notes_idx ON baku_notes(baku_id, created_at);
  CREATE TABLE baku_routines (
    id TEXT PRIMARY KEY,
    baku_id TEXT NOT NULL REFERENCES bakus(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    prompt TEXT NOT NULL,
    trigger TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    next_at INTEGER,
    last_at INTEGER,
    last_outcome TEXT,
    seen TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX baku_routines_idx ON baku_routines(baku_id, created_at);
  `,
  // v8: artifacts, with every version kept. They go with their thread.
  `
  CREATE TABLE artifacts (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    kind TEXT NOT NULL,
    language TEXT,
    template TEXT,
    version INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX artifacts_thread_idx ON artifacts(thread_id, updated_at);
  CREATE TABLE artifact_versions (
    artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    content TEXT NOT NULL,
    note TEXT,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (artifact_id, version)
  );
  `,
  // v9: paired phones, each with its own key.
  `
  CREATE TABLE devices (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    platform TEXT NOT NULL,
    key TEXT NOT NULL,
    push_token TEXT,
    push_locale TEXT NOT NULL DEFAULT 'en',
    push_approvals INTEGER NOT NULL DEFAULT 1,
    push_finished INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    seen_at INTEGER NOT NULL
  );
  `,
  // v10: messages that wait for the end of a turn, with their files, so that a restart keeps them.
  `
  CREATE TABLE queued_messages (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    turn_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    text TEXT NOT NULL,
    files TEXT NOT NULL,
    extras TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX queued_messages_thread_idx ON queued_messages(thread_id, position);
  `,
  // v11: what a new worktree of a project needs.
  `
  ALTER TABLE projects ADD COLUMN setup TEXT;
  `,
  // v12: what the daemon looks for at each start, and the usage of a thread, without reading whole tables.
  `
  CREATE INDEX IF NOT EXISTS messages_open_state_idx ON messages(state) WHERE state IN ('streaming', 'error');
  CREATE INDEX IF NOT EXISTS events_thread_type_seq_idx ON events(thread_id, type, seq);
  CREATE INDEX IF NOT EXISTS events_turn_idx ON events(turn_id) WHERE turn_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS baku_routines_due_idx ON baku_routines(enabled, next_at) WHERE enabled = 1;
  `,
  // v13: small receipts for accepted requests. They survive queue edits, but leave with their thread.
  `
  CREATE TABLE send_receipts (
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    request_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    result TEXT NOT NULL,
    PRIMARY KEY (thread_id, request_id)
  ) WITHOUT ROWID;
  `,
  // v14: a thread whose agent the user keeps to its own provider.
  `
  ALTER TABLE threads ADD COLUMN cross_provider INTEGER NOT NULL DEFAULT 1;
  `,
];

export function openDb(path: string): { db: Db; sqlite: Database.Database } {
  const sqlite = new Database(path);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  sqlite.pragma("synchronous = NORMAL");
  sqlite.pragma("temp_store = MEMORY");
  sqlite.pragma("cache_size = -8000");
  sqlite.pragma("wal_autocheckpoint = 1000");
  try {
    migrate(sqlite, path);
  } catch (err) {
    // Windows locks an open file: the user could not put the copy back in its place.
    sqlite.close();
    throw err;
  }
  // A thread cannot stay "running" or "compacting" after the daemon restarts.
  sqlite.prepare("UPDATE threads SET status = 'idle' WHERE status IN ('running', 'compacting')").run();
  endCutReplies(sqlite);
  // Left by a daemon that stopped between the start of a turn and the end of its wait, which are one write now.
  sqlite.prepare("DELETE FROM queued_messages WHERE EXISTS (SELECT 1 FROM messages m WHERE m.thread_id = queued_messages.thread_id AND m.turn_id = queued_messages.turn_id)").run();
  return { db: drizzle(sqlite, { schema }), sqlite };
}

/**
 * Replies the daemon was writing when it stopped: their agent is gone, so no tool still runs and no
 * approval still waits. Also covers the ones left open by versions that only marked the message.
 */
function endCutReplies(sqlite: Database.Database) {
  const cut = sqlite
    .prepare(`SELECT id, parts, state FROM messages WHERE state IN ('streaming', 'error')
      AND (state = 'streaming' OR parts LIKE '%"status":"running"%' OR parts LIKE '%"status":"pending"%')`)
    .all() as { id: string; parts: string; state: string }[];
  const save = sqlite.prepare("UPDATE messages SET parts = ?, state = 'error' WHERE id = ?");
  for (const m of cut) {
    const parts = (JSON.parse(m.parts) as MessagePart[]).map(endPart);
    if (m.state === "streaming") parts.push({ kind: "text", text: "_Interrupted._" });
    save.run(JSON.stringify(parts), m.id);
  }
}

function endPart(part: MessagePart): MessagePart {
  if (part.kind === "tool" && part.status === "running") return { ...part, status: "error" };
  if (part.kind === "approval" && part.status === "pending") return { ...part, status: "expired" };
  if (part.kind === "compaction" && part.status === "running") return { ...part, status: "failed" };
  return part;
}

function migrate(sqlite: Database.Database, path: string) {
  const current = sqlite.pragma("user_version", { simple: true }) as number;
  if (current >= MIGRATIONS.length) return;
  let copied = false;
  if (current > 0) {
    try {
      backUp(sqlite, path, current);
      copied = true;
    } catch (err) {
      // The migrations are applied whole or not at all: better to go on than to keep the user out.
      console.error(`[db] no copy of ${path} before its migration`, err);
    }
  }
  // All of them or none: a database left between two versions would be copied in its turn at the next start,
  // in place of the last one that worked.
  sqlite.transaction(() => {
    for (const sql of MIGRATIONS.slice(current)) sqlite.exec(sql);
    sqlite.pragma(`user_version = ${MIGRATIONS.length}`);
  })();
  if (!copied) return;
  try {
    dropOlderCopies(path, current);
  } catch (err) {
    console.error(`[db] older copies of ${path} are still there`, err);
  }
}
