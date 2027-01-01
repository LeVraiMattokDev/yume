import { index, integer, primaryKey, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { StoredAttachment } from "../providers/types.ts";
import type { AttachmentInput, MessageExtras } from "../turns.ts";
import type { AgentSession, ArtifactKind, ArtifactTemplate, BakuLook, BakuTrust, DevicePlatform, ExecutionMode, McpTransportConfig, MessagePart, ProjectSetup, PushLocale, RoutineTrigger, SendResult, ThreadWorktree } from "@yume/protocol";

export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  path: text("path").notNull(),
  scratch: integer("scratch", { mode: "boolean" }).notNull().default(false),
  setup: text("setup", { mode: "json" }).$type<ProjectSetup | null>(),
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
    crossProvider: integer("cross_provider", { mode: "boolean" }).notNull().default(true),
    cwd: text("cwd").notNull().default(""),
    worktree: text("worktree", { mode: "json" }).$type<ThreadWorktree | null>(),
    parentThreadId: text("parent_thread_id"),
    bakuId: text("baku_id"),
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

/** Keep the acknowledgement, never a second copy of the message or its attachments. */
export const sendReceipts = sqliteTable(
  "send_receipts",
  {
    threadId: text("thread_id").notNull().references(() => threads.id, { onDelete: "cascade" }),
    requestId: text("request_id").notNull(),
    fingerprint: text("fingerprint").notNull(),
    result: text("result", { mode: "json" }).$type<SendResult>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.threadId, t.requestId] })],
);

/** Messages waiting for the end of a turn. */
export const queuedMessages = sqliteTable(
  "queued_messages",
  {
    id: text("id").primaryKey(),
    threadId: text("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "cascade" }),
    turnId: text("turn_id").notNull(),
    /** Lowest first. One moved to the front goes below the others, so it can be negative. */
    position: integer("position").notNull(),
    text: text("text").notNull(),
    files: text("files", { mode: "json" }).$type<(StoredAttachment | AttachmentInput)[]>().notNull(),
    extras: text("extras", { mode: "json" }).$type<MessageExtras>().notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("queued_messages_thread_idx").on(t.threadId, t.position)],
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

/** Paired phones. */
export const devices = sqliteTable("devices", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  platform: text("platform").$type<DevicePlatform>().notNull(),
  /** Its own key: the daemon signs with it, so it is kept as is, like the token file. */
  key: text("key").notNull(),
  pushToken: text("push_token"),
  pushLocale: text("push_locale").$type<PushLocale>().notNull().default("en"),
  pushApprovals: integer("push_approvals", { mode: "boolean" }).notNull().default(true),
  pushFinished: integer("push_finished", { mode: "boolean" }).notNull().default(true),
  createdAt: integer("created_at").notNull(),
  seenAt: integer("seen_at").notNull(),
});

export const bakus = sqliteTable("bakus", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  look: text("look", { mode: "json" }).$type<BakuLook>().notNull(),
  job: text("job").notNull(),
  trust: text("trust").$type<BakuTrust>().notNull(),
  windowed: integer("windowed", { mode: "boolean" }).notNull().default(false),
  /** Page to come back to when its browser opens again. */
  lastUrl: text("last_url"),
  threadId: text("thread_id")
    .notNull()
    .references(() => threads.id, { onDelete: "cascade" }),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const bakuNotes = sqliteTable("baku_notes", {
  id: text("id").primaryKey(),
  bakuId: text("baku_id")
    .notNull()
    .references(() => bakus.id, { onDelete: "cascade" }),
  text: text("text").notNull(),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const bakuRoutines = sqliteTable("baku_routines", {
  id: text("id").primaryKey(),
  bakuId: text("baku_id")
    .notNull()
    .references(() => bakus.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  prompt: text("prompt").notNull(),
  trigger: text("trigger", { mode: "json" }).$type<RoutineTrigger>().notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  nextAt: integer("next_at"),
  lastAt: integer("last_at"),
  lastOutcome: text("last_outcome"),
  /** Text of a watched page the last time it was looked at. */
  seen: text("seen"),
  createdAt: integer("created_at").notNull(),
});

export const artifacts = sqliteTable(
  "artifacts",
  {
    id: text("id").primaryKey(),
    threadId: text("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    kind: text("kind").$type<ArtifactKind>().notNull(),
    language: text("language"),
    template: text("template").$type<ArtifactTemplate>(),
    version: integer("version").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("artifacts_thread_idx").on(t.threadId, t.updatedAt)],
);

export const artifactVersions = sqliteTable(
  "artifact_versions",
  {
    artifactId: text("artifact_id")
      .notNull()
      .references(() => artifacts.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    content: text("content").notNull(),
    note: text("note"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.artifactId, t.version] })],
);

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
