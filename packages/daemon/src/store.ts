import { resolve } from "node:path";
import { and, asc, desc, eq, gte, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import type { ExecutionMode, LocalUsage, McpServerConfig, McpTransportConfig, Message, MessagePart, Project, Thread, ThreadWorktree, TurnUsage } from "@yume/protocol";
import type { Db } from "./db/index.ts";
import { events, mcpServers, messages, projects, queuedMessages, sendReceipts, settings, threads, usageLog } from "./db/schema.ts";
import { collectFileReferences } from "./file-references.ts";
import { shareCost } from "./pricing.ts";
import type { StoredAttachment } from "./providers/types.ts";

/** Usage of one model in one slice of time, on one UTC day, with or without a cost reported by the agent. */
export interface UsageGroup {
  /** Index of the slice. */
  slice: number;
  providerId: string;
  model: string | null;
  /** Days since the epoch (UTC). */
  day: number;
  reported: boolean;
  turns: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number | null;
}

export const newId = (prefix: string) => `${prefix}_${nanoid(16)}`;

/** Data access. All operations are synchronous (better-sqlite3). */
export interface MessageTexts {
  /** Grows with each message written. */
  row: number;
  id: string;
  threadId: string;
  texts: string[];
}

export class Store {
  constructor(private readonly db: Db) {}

  /** Saves everything `work` writes, or nothing when it fails or the daemon stops halfway. */
  together<T>(work: () => T): T {
    return this.db.transaction(work);
  }

  /* Projects */

  listProjects(): Project[] {
    return this.db.select().from(projects).orderBy(desc(projects.updatedAt)).all();
  }

  getProject(id: string): Project | undefined {
    return this.db.select().from(projects).where(eq(projects.id, id)).get();
  }

  /** The project already on this folder. */
  projectAt(path: string): Project | undefined {
    const key = (dir: string) => (process.platform === "win32" ? resolve(dir).toLowerCase() : resolve(dir));
    return this.listProjects().find((p) => !p.scratch && key(p.path) === key(path));
  }

  createProject(input: { name: string; path: string; scratch?: boolean }): Project {
    const now = Date.now();
    const project: Project = { id: newId("prj"), name: input.name, path: input.path, scratch: input.scratch ?? false, setup: null, createdAt: now, updatedAt: now };
    this.db.insert(projects).values(project).run();
    return project;
  }

  /** The built-in project of threads without a project, if it exists. */
  getScratchProject(): Project | undefined {
    return this.db.select().from(projects).where(eq(projects.scratch, true)).get();
  }

  setProjectPath(id: string, path: string): Project | undefined {
    this.db.update(projects).set({ path }).where(eq(projects.id, id)).run();
    return this.getProject(id);
  }

  updateProject(id: string, patch: Partial<Pick<Project, "name" | "setup">>): Project | undefined {
    this.db.update(projects).set(patch).where(eq(projects.id, id)).run();
    return this.getProject(id);
  }

  /** Database rows only (threads and messages cascade): never the folder on disk. */
  deleteProject(id: string) {
    this.db.delete(projects).where(eq(projects.id, id)).run();
    this.fileCache.clear();
  }

  /* Threads */

  hasThreads(): boolean {
    return this.db.select({ id: threads.id }).from(threads).limit(1).get() !== undefined;
  }

  listThreads(opts: { projectId?: string; includeArchived?: boolean } = {}): Thread[] {
    const conds = [
      opts.projectId ? eq(threads.projectId, opts.projectId) : undefined,
      opts.includeArchived ? undefined : isNull(threads.archivedAt),
    ].filter((c) => c !== undefined);
    return this.db
      .select()
      .from(threads)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(threads.updatedAt))
      .all();
  }

  getThread(id: string): Thread | undefined {
    return this.db.select().from(threads).where(eq(threads.id, id)).get();
  }

  createThread(input: {
    id?: string;
    projectId: string;
    providerId: string;
    model: string | null;
    title?: string;
    mode: ExecutionMode;
    effort: string | null;
    cwd: string;
    worktree: ThreadWorktree | null;
    parentThreadId: string | null;
    bakuId?: string;
    crossProvider?: boolean;
  }): Thread {
    const now = Date.now();
    const thread: Thread = {
      id: input.id ?? newId("thr"),
      projectId: input.projectId,
      title: input.title?.trim() || "New thread",
      providerId: input.providerId,
      model: input.model,
      status: "idle",
      mode: input.mode,
      effort: input.effort,
      crossProvider: input.crossProvider ?? true,
      cwd: input.cwd,
      worktree: input.worktree,
      parentThreadId: input.parentThreadId,
      bakuId: input.bakuId ?? null,
      archivedAt: null,
      providerSessionId: null,
      sessions: null,
      createdAt: now,
      updatedAt: now,
    };
    // One transaction: never a saved thread with a failed project update, or the other way round.
    this.db.transaction((tx) => {
      tx.insert(threads).values(thread).run();
      tx.update(projects).set({ updatedAt: now }).where(eq(projects.id, input.projectId)).run();
    });
    return thread;
  }

  /** A whole thread from another app, with its own dates: all of it or nothing. */
  importThread(thread: Thread, list: Message[], log: { turnId: string; type: string; payload: unknown }[]) {
    this.db.transaction((tx) => {
      tx.insert(threads).values(thread).run();
      for (const message of list) tx.insert(messages).values(message).run();
      for (const event of log) tx.insert(events).values({ ...event, threadId: thread.id, createdAt: thread.createdAt }).run();
    });
    this.fileCache.delete(thread.id);
  }

  updateThread(id: string, patch: Partial<Omit<Thread, "id" | "projectId" | "createdAt">>): Thread {
    this.db
      .update(threads)
      .set({ ...patch, updatedAt: patch.updatedAt ?? Date.now() })
      .where(eq(threads.id, id))
      .run();
    const thread = this.getThread(id);
    if (!thread) throw new Error(`Thread not found: ${id}`);
    return thread;
  }

  deleteThread(id: string) {
    this.db.delete(threads).where(eq(threads.id, id)).run();
    this.fileCache.delete(id);
  }

  /* Messages */

  listMessages(threadId: string): Message[] {
    // rowid breaks ties: two messages written in the same millisecond keep their order.
    return this.db.select().from(messages).where(eq(messages.threadId, threadId)).orderBy(asc(messages.createdAt), sql`rowid`).all();
  }

  // The live reply replaces its saved snapshot. Keep it separate so deltas never rescan history.
  private readonly fileCache = new Map<string, { liveId?: string; hasLive: boolean; paths: ReadonlySet<string> }>();

  fileReferences(threadId: string, liveId?: string) {
    let cached = this.fileCache.get(threadId);
    if (!cached || cached.liveId !== liveId) {
      const paths = new Set<string>();
      let hasLive = false;
      for (const message of this.listMessages(threadId)) {
        if (message.id === liveId) hasLive = true;
        else collectFileReferences(message, paths);
      }
      cached = { liveId, hasLive, paths };
      this.fileCache.set(threadId, cached);
    }
    return cached;
  }

  getMessage(threadId: string, messageId: string): Message | undefined {
    return this.db
      .select()
      .from(messages)
      .where(and(eq(messages.threadId, threadId), eq(messages.id, messageId)))
      .get();
  }

  lastMessage(threadId: string): Message | undefined {
    // rowid breaks ties in reverse so the latest inserted message wins within the same millisecond.
    return this.db
      .select()
      .from(messages)
      .where(eq(messages.threadId, threadId))
      .orderBy(desc(messages.createdAt), desc(sql`rowid`))
      .limit(1)
      .get();
  }

  lastAssistantMessage(threadId: string): Message | undefined {
    return this.db
      .select()
      .from(messages)
      .where(and(eq(messages.threadId, threadId), eq(messages.role, "assistant")))
      .orderBy(desc(messages.createdAt), desc(sql`rowid`))
      .limit(1)
      .get();
  }

  /** Latest assistant messages in chronological order (oldest to newest within the slice). */
  recentAssistantMessages(threadId: string, limit: number): Message[] {
    return this.db
      .select()
      .from(messages)
      .where(and(eq(messages.threadId, threadId), eq(messages.role, "assistant")))
      .orderBy(desc(messages.createdAt), desc(sql`rowid`))
      .limit(limit)
      .all()
      .reverse();
  }

  listMessagesOfTurn(threadId: string, turnId: string): Message[] {
    return this.db
      .select()
      .from(messages)
      .where(and(eq(messages.threadId, threadId), eq(messages.turnId, turnId)))
      .orderBy(asc(messages.createdAt), sql`rowid`)
      .all();
  }

  /** What users and agents wrote, latest first, without the tool payloads: SQLite drops them, they weigh the most. */
  messageTexts(beforeRow: number, limit: number): MessageTexts[] {
    return this.db
      .all<{ row: number; id: string; threadId: string; texts: string }>(
        sql`SELECT rowid AS row, id, thread_id AS threadId,
            (SELECT json_group_array(value ->> '$.text') FROM json_each(parts) WHERE value ->> '$.kind' = 'text') AS texts
          FROM messages WHERE rowid < ${beforeRow} AND role <> 'system' ORDER BY rowid DESC LIMIT ${limit}`,
      )
      .map((m) => ({ ...m, texts: JSON.parse(m.texts) as string[] }));
  }

  insertMessage(input: {
    threadId: string;
    turnId: string | null;
    role: Message["role"];
    parts: MessagePart[];
    state: Message["state"];
  }): Message {
    const now = Date.now();
    const message: Message = { id: newId("msg"), ...input, createdAt: now, updatedAt: now };
    this.db.insert(messages).values(message).run();
    this.fileCache.delete(message.threadId);
    return message;
  }

  /** Rewind: messages and the event log of their turns go (usage stays counted). */
  removeMessages(threadId: string, messageIds: string[], turnIds: string[]) {
    this.db.transaction((tx) => {
      if (messageIds.length) tx.delete(messages).where(and(eq(messages.threadId, threadId), inArray(messages.id, messageIds))).run();
      if (turnIds.length) tx.delete(events).where(and(eq(events.threadId, threadId), inArray(events.turnId, turnIds))).run();
    });
    this.fileCache.delete(threadId);
  }

  saveMessage(message: Pick<Message, "id" | "parts" | "state">) {
    const updated = this.db
      .update(messages)
      .set({ parts: message.parts, state: message.state, updatedAt: Date.now() })
      .where(eq(messages.id, message.id))
      .returning({ threadId: messages.threadId }).get();
    if (updated) this.fileCache.delete(updated.threadId);
  }

  receipt(threadId: string, requestId: string) {
    return this.db.select().from(sendReceipts).where(and(eq(sendReceipts.threadId, threadId), eq(sendReceipts.requestId, requestId))).get();
  }

  saveReceipt(receipt: typeof sendReceipts.$inferInsert) {
    this.db.insert(sendReceipts).values(receipt).run();
  }

  /* Queue */

  /** What waited when the daemon stopped, in order. */
  listQueued() {
    return this.db.select().from(queuedMessages).orderBy(asc(queuedMessages.position)).all();
  }

  addQueued(message: typeof queuedMessages.$inferInsert) {
    this.db.insert(queuedMessages).values(message).run();
  }

  moveQueued(id: string, position: number) {
    this.db.update(queuedMessages).set({ position }).where(eq(queuedMessages.id, id)).run();
  }

  setQueuedFiles(id: string, files: StoredAttachment[]) {
    this.db.update(queuedMessages).set({ files }).where(eq(queuedMessages.id, id)).run();
  }

  removeQueued(id: string) {
    this.db.delete(queuedMessages).where(eq(queuedMessages.id, id)).run();
  }

  clearQueued(threadId: string) {
    this.db.delete(queuedMessages).where(eq(queuedMessages.threadId, threadId)).run();
  }

  /* Event log */

  appendEvent(threadId: string, turnId: string | null, type: string, payload: unknown) {
    this.db.insert(events).values({ threadId, turnId, type, payload, createdAt: Date.now() }).run();
  }

  /** One type of event in a thread, oldest first ("turn.started" tells which agent ran each turn). */
  listEventsOfType(threadId: string, type: string) {
    return this.db
      .select()
      .from(events)
      .where(and(eq(events.threadId, threadId), eq(events.type, type)))
      .orderBy(asc(events.seq))
      .all();
  }

  /** Only read identifiers and timestamps, never materialize tool inputs and outputs. */
  replyWaits(threadId: string, turnId?: string) {
    return this.db
      .select({
        turnId: events.turnId,
        type: events.type,
        at: events.createdAt,
        id: sql<string | null>`json_extract(${events.payload}, case when ${events.type} like 'tool.%' then '$.toolId' else '$.requestId' end)`,
      })
      .from(events)
      .where(and(
        eq(events.threadId, threadId),
        turnId ? eq(events.turnId, turnId) : undefined,
        inArray(events.type, ["tool.start", "tool.end", "approval.requested", "approval.resolved"]),
        // A delegated agent can generate tokens in parallel with its parent.
        sql`(${events.type} != 'tool.start' or coalesce(json_extract(${events.payload}, '$.category'), '') != 'agent')`,
      ))
      .orderBy(asc(events.seq))
      .all();
  }

  /** Events of any of the given types in a thread, oldest first. */
  listEventsByTypes(threadId: string, types: readonly string[]) {
    if (!types.length) return [];
    return this.db
      .select()
      .from(events)
      .where(and(eq(events.threadId, threadId), inArray(events.type, [...types])))
      .orderBy(asc(events.seq))
      .all();
  }

  listEvents(threadId: string, turnId?: string) {
    const where = turnId ? and(eq(events.threadId, threadId), eq(events.turnId, turnId)) : eq(events.threadId, threadId);
    return this.db.select().from(events).where(where).orderBy(asc(events.seq)).all();
  }

  /* Settings and caches (key/value, JSON) */

  getSetting<T>(key: string): T | undefined {
    return this.db.select().from(settings).where(eq(settings.key, key)).get()?.value as T | undefined;
  }

  setSetting(key: string, value: unknown) {
    this.db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
  }

  deleteSetting(key: string) {
    this.db.delete(settings).where(eq(settings.key, key)).run();
  }

  /* Local usage */

  /**
   * One row per model the turn used (Claude Code reports a split when a turn calls several),
   * otherwise one row for the model that answered. A total cost the agent reported is kept: models
   * without their own cost share what the others do not account for.
   */
  logUsage(providerId: string, model: string | null, usage: TurnUsage | undefined, at = Date.now(), turnId: string | null = null) {
    const split = usage?.models?.length ? usage.models : null;
    const costs = split ? shareCost(split, usage?.costUsd, at) : [];
    const rows = split
      ? split.map((m, i) => ({ ...m, costUsd: costs[i] ?? null }))
      : [
          {
            model,
            inputTokens: usage?.inputTokens ?? 0,
            outputTokens: usage?.outputTokens ?? 0,
            cacheReadTokens: usage?.cacheReadTokens ?? 0,
            cacheWriteTokens: usage?.cacheWriteTokens ?? 0,
            costUsd: usage?.costUsd ?? null,
          },
        ];
    this.db.transaction((tx) => {
      for (const row of rows) tx.insert(usageLog).values({ providerId, ...row, turnId, createdAt: at }).run();
    });
  }

  /** Turns and tokens spent through Yume for one provider since `since` (ms epoch). */
  usageSince(providerId: string, since: number): LocalUsage {
    const turn = sql`coalesce(${usageLog.turnId}, 'row' || ${usageLog.id})`;
    const row = this.db
      .select({
        turns: sql<number>`count(distinct ${turn})`,
        measured: sql<number>`count(distinct case when ${usageLog.inputTokens} + ${usageLog.outputTokens} + ${usageLog.cacheReadTokens} + ${usageLog.cacheWriteTokens} > 0 then ${turn} end)`,
        inputTokens: sql<number>`coalesce(sum(${usageLog.inputTokens}), 0)`,
        outputTokens: sql<number>`coalesce(sum(${usageLog.outputTokens}), 0)`,
        cacheReadTokens: sql<number>`coalesce(sum(${usageLog.cacheReadTokens}), 0)`,
        cacheWriteTokens: sql<number>`coalesce(sum(${usageLog.cacheWriteTokens}), 0)`,
        costUsd: sql<number | null>`sum(${usageLog.costUsd})`,
      })
      .from(usageLog)
      .where(and(eq(usageLog.providerId, providerId), gte(usageLog.createdAt, since)))
      .get();
    return {
      turns: row?.turns ?? 0,
      inputTokens: row?.inputTokens ?? 0,
      outputTokens: row?.outputTokens ?? 0,
      cacheReadTokens: row?.cacheReadTokens ?? 0,
      cacheWriteTokens: row?.cacheWriteTokens ?? 0,
      costUsd: row?.costUsd ?? null,
      unmeasured: (row?.turns ?? 0) - (row?.measured ?? 0),
    };
  }

  /**
   * Usage per slice of time, agent and model. A slice goes from its start to the next one, the last
   * one to `until`. Split per UTC day too (prices can change on a given day), and between rows with
   * a cost the agent reported and rows without one.
   */
  usageBySlice(starts: number[], until: number, except: string[]): UsageGroup[] {
    const bounds = JSON.stringify(starts.map((start, i) => [start, starts[i + 1] ?? until]));
    return this.db
      .all<Omit<UsageGroup, "reported"> & { reported: number }>(
        sql`
          SELECT s.key AS slice, u.provider_id AS providerId, u.model AS model, u.created_at / 86400000 AS day, u.cost_usd IS NOT NULL AS reported,
            count(DISTINCT coalesce(u.turn_id, 'row' || u.id)) AS turns,
            sum(u.input_tokens) AS inputTokens, sum(u.output_tokens) AS outputTokens,
            sum(u.cache_read_tokens) AS cacheReadTokens, sum(u.cache_write_tokens) AS cacheWriteTokens,
            sum(u.cost_usd) AS costUsd
          FROM json_each(${bounds}) s
          CROSS JOIN usage_log u ON u.created_at >= s.value ->> 0 AND u.created_at < s.value ->> 1
          WHERE u.provider_id NOT IN ${except}
          GROUP BY 1, 2, 3, 4, 5
          ORDER BY 1`,
      )
      .map((r) => ({ ...r, reported: Boolean(r.reported) }));
  }

  /** Distinct turns per agent since `since`, all agents but the ones listed. */
  turnsSince(since: number, except: string[]): { providerId: string; turns: number }[] {
    return this.db
      .select({ providerId: usageLog.providerId, turns: sql<number>`count(distinct coalesce(${usageLog.turnId}, 'row' || ${usageLog.id}))` })
      .from(usageLog)
      .where(and(gte(usageLog.createdAt, since), notInArray(usageLog.providerId, except)))
      .groupBy(usageLog.providerId)
      .all();
  }

  /** When the oldest usage was logged, all agents but the ones listed. */
  firstUsage(except: string[]): number | null {
    const row = this.db
      .select({ at: usageLog.createdAt })
      .from(usageLog)
      .where(notInArray(usageLog.providerId, except))
      .orderBy(asc(usageLog.createdAt))
      .limit(1)
      .get();
    return row?.at ?? null;
  }

  /* MCP servers */

  listMcpServers(): McpServerConfig[] {
    return this.db
      .select({ id: mcpServers.id, name: mcpServers.name, transport: mcpServers.transport, enabled: mcpServers.enabled })
      .from(mcpServers)
      .orderBy(asc(mcpServers.createdAt))
      .all();
  }

  addMcpServer(input: { name: string; transport: McpTransportConfig; enabled: boolean }): McpServerConfig {
    const server: McpServerConfig = { id: newId("mcp"), ...input };
    this.db.insert(mcpServers).values({ ...server, createdAt: Date.now() }).run();
    return server;
  }

  updateMcpServer(id: string, patch: { enabled?: boolean; name?: string; transport?: McpTransportConfig }) {
    this.db.update(mcpServers).set(patch).where(eq(mcpServers.id, id)).run();
  }

  removeMcpServer(id: string) {
    this.db.delete(mcpServers).where(eq(mcpServers.id, id)).run();
  }
}
