import { and, asc, desc, eq, gte, isNull, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import type { ExecutionMode, LocalUsage, McpServerConfig, McpTransportConfig, Message, MessagePart, Project, Thread, ThreadWorktree, TurnUsage } from "@yume/protocol";
import type { Db } from "./db/index.ts";
import { events, mcpServers, messages, projects, settings, threads, usageLog } from "./db/schema.ts";

export const newId = (prefix: string) => `${prefix}_${nanoid(16)}`;

/** Data access. All operations are synchronous (better-sqlite3). */
export class Store {
  constructor(private readonly db: Db) {}

  /* Projects */

  listProjects(): Project[] {
    return this.db.select().from(projects).orderBy(desc(projects.updatedAt)).all();
  }

  getProject(id: string): Project | undefined {
    return this.db.select().from(projects).where(eq(projects.id, id)).get();
  }

  createProject(input: { name: string; path: string; scratch?: boolean }): Project {
    const now = Date.now();
    const project: Project = { id: newId("prj"), name: input.name, path: input.path, scratch: input.scratch ?? false, createdAt: now, updatedAt: now };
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

  renameProject(id: string, name: string): Project | undefined {
    this.db.update(projects).set({ name }).where(eq(projects.id, id)).run();
    return this.getProject(id);
  }

  /** Database rows only (threads and messages cascade): never the folder on disk. */
  deleteProject(id: string) {
    this.db.delete(projects).where(eq(projects.id, id)).run();
  }

  /* Threads */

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
      cwd: input.cwd,
      worktree: input.worktree,
      parentThreadId: input.parentThreadId,
      archivedAt: null,
      providerSessionId: null,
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
  }

  /* Messages */

  listMessages(threadId: string): Message[] {
    return this.db.select().from(messages).where(eq(messages.threadId, threadId)).orderBy(asc(messages.createdAt)).all();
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
    return message;
  }

  saveMessage(message: Pick<Message, "id" | "parts" | "state">) {
    this.db
      .update(messages)
      .set({ parts: message.parts, state: message.state, updatedAt: Date.now() })
      .where(eq(messages.id, message.id))
      .run();
  }

  /* Event log */

  appendEvent(threadId: string, turnId: string | null, type: string, payload: unknown) {
    this.db.insert(events).values({ threadId, turnId, type, payload, createdAt: Date.now() }).run();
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

  /* Local usage */

  logUsage(providerId: string, model: string | null, usage: TurnUsage | undefined, at = Date.now()) {
    this.db
      .insert(usageLog)
      .values({
        providerId,
        model,
        inputTokens: usage?.inputTokens ?? 0,
        outputTokens: usage?.outputTokens ?? 0,
        costUsd: usage?.costUsd ?? null,
        createdAt: at,
      })
      .run();
  }

  /** Turns and tokens spent through Yume for one provider since `since` (ms epoch). */
  usageSince(providerId: string, since: number): LocalUsage {
    const row = this.db
      .select({
        turns: sql<number>`count(*)`,
        inputTokens: sql<number>`coalesce(sum(${usageLog.inputTokens}), 0)`,
        outputTokens: sql<number>`coalesce(sum(${usageLog.outputTokens}), 0)`,
        costUsd: sql<number | null>`sum(${usageLog.costUsd})`,
      })
      .from(usageLog)
      .where(and(eq(usageLog.providerId, providerId), gte(usageLog.createdAt, since)))
      .get();
    return { turns: row?.turns ?? 0, inputTokens: row?.inputTokens ?? 0, outputTokens: row?.outputTokens ?? 0, costUsd: row?.costUsd ?? null };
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

  updateMcpServer(id: string, patch: { enabled?: boolean; name?: string }) {
    this.db.update(mcpServers).set(patch).where(eq(mcpServers.id, id)).run();
  }

  removeMcpServer(id: string) {
    this.db.delete(mcpServers).where(eq(mcpServers.id, id)).run();
  }
}
