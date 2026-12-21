import { index, integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { AgentSession, ExecutionMode, McpTransportConfig, MessagePart, ThreadWorktree } from "@yume/protocol";

export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  path: text("path").notNull(),
  scratch: integer("scratch", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const threads = sqliteTable(
  "threads",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    providerId: text("provider_id").notNull(),
    model: text("model"),
    status: text("status", { enum: ["idle", "running", "compacting", "error"] }).notNull().default("idle"),
    mode: text("mode").$type<ExecutionMode>().notNull().default("auto-accept-edits"),
    effort: text("effort"),
    cwd: text("cwd").notNull().default(""),
    worktree: text("worktree", { mode: "json" }).$type<ThreadWorktree | null>(),
    parentThreadId: text("parent_thread_id"),
    archivedAt: integer("archived_at"),
    providerSessionId: text("provider_session_id"),
    sessions: text("sessions", { mode: "json" }).$type<Record<string, AgentSession> | null>(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("threads_project_idx").on(t.projectId, t.updatedAt)],
);

export const messages = sqliteTable(
  "messages",
  {
    id: text("id").primaryKey(),
    threadId: text("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "cascade" }),
    turnId: text("turn_id"),
    role: text("role", { enum: ["user", "assistant", "system"] }).notNull(),
    parts: text("parts", { mode: "json" }).$type<MessagePart[]>().notNull(),
    state: text("state", { enum: ["streaming", "complete", "error"] }).notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("messages_thread_idx").on(t.threadId, t.createdAt)],
);

/** Append-only log of turn events (start, end, errors, tools). */
export const events = sqliteTable(
  "events",
  {
    seq: integer("seq").primaryKey({ autoIncrement: true }),
    threadId: text("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "cascade" }),
    turnId: text("turn_id"),
    type: text("type").notNull(),
    payload: text("payload", { mode: "json" }).notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("events_thread_idx").on(t.threadId, t.seq)],
);

export const mcpServers = sqliteTable("mcp_servers", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  transport: text("transport", { mode: "json" }).$type<McpTransportConfig>().notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  createdAt: integer("created_at").notNull(),
});

/** Key/value settings and daemon-side caches (JSON values). */
export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value", { mode: "json" }).notNull(),
});

/** One row per finished turn: tokens spent through Yume, per provider. */
export const usageLog = sqliteTable(
  "usage_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    providerId: text("provider_id").notNull(),
    model: text("model"),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    costUsd: real("cost_usd"),
    turnId: text("turn_id"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("usage_log_idx").on(t.providerId, t.createdAt), index("usage_log_time_idx").on(t.createdAt)],
);
