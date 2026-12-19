import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { nanoid } from "nanoid";
import type { ExecutionMode, McpServerConfig, McpTransportConfig, Message, MessagePart, Project, Thread, ThreadWorktree } from "@yume/protocol";
import type { Db } from "./db/index.ts";
import { events, mcpServers, messages, projects, threads } from "./db/schema.ts";

export const newId = (prefix: string) => `${prefix}_${nanoid(16)}`;

/** Accès aux données. Toutes les opérations sont synchrones (better-sqlite3). */
export class Store {
  constructor(private readonly db: Db) {}

  /* Projets */

  listProjects(): Project[] {
    return this.db.select().from(projects).orderBy(desc(projects.updatedAt)).all();
  }

  getProject(id: string): Project | undefined {
    return this.db.select().from(projects).where(eq(projects.id, id)).get();
  }

  createProject(input: { name: string; path: string }): Project {
    const now = Date.now();
    const project: Project = { id: newId("prj"), name: input.name, path: input.path, createdAt: now, updatedAt: now };
    this.db.insert(projects).values(project).run();
    return project;
  }

  touchProject(id: string) {
    this.db.update(projects).set({ updatedAt: Date.now() }).where(eq(projects.id, id)).run();
  }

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
    cwd: string;
    worktree: ThreadWorktree | null;
    parentThreadId: string | null;
  }): Thread {
    const now = Date.now();
    const thread: Thread = {
      id: input.id ?? newId("thr"),
      projectId: input.projectId,
      title: input.title?.trim() || "Nouveau thread",
      providerId: input.providerId,
      model: input.model,
      status: "idle",
      mode: input.mode,
      cwd: input.cwd,
      worktree: input.worktree,
      parentThreadId: input.parentThreadId,
      archivedAt: null,
      providerSessionId: null,
      createdAt: now,
      updatedAt: now,
    };
    this.db.insert(threads).values(thread).run();
    this.touchProject(input.projectId);
    return thread;
  }

  updateThread(id: string, patch: Partial<Omit<Thread, "id" | "projectId" | "createdAt">>): Thread {
    this.db
      .update(threads)
      .set({ ...patch, updatedAt: patch.updatedAt ?? Date.now() })
      .where(eq(threads.id, id))
      .run();
    const thread = this.getThread(id);
    if (!thread) throw new Error(`Thread introuvable : ${id}`);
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

  /* Journal d'événements */

  appendEvent(threadId: string, turnId: string | null, type: string, payload: unknown) {
    this.db.insert(events).values({ threadId, turnId, type, payload, createdAt: Date.now() }).run();
  }

  listEvents(threadId: string, turnId?: string) {
    const where = turnId ? and(eq(events.threadId, threadId), eq(events.turnId, turnId)) : eq(events.threadId, threadId);
    return this.db.select().from(events).where(where).orderBy(asc(events.seq)).all();
  }

  /* Serveurs MCP */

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
