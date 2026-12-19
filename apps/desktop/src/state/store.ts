import { useSyncExternalStore } from "react";
import { getT } from "../i18n/index.ts";
import { isTheme, type Theme } from "../lib/themes.ts";
import {
  applyMessageEvent,
  type DaemonEvent,
  type DaemonInfo,
  type ExecutionMode,
  type GitStatus,
  type McpServerInfo,
  type McpToolInfo,
  type McpTransportConfig,
  type Message,
  type Project,
  type ProviderInfo,
  type QueuedMessage,
  type RpcMethod,
  type RpcParams,
  type RpcResult,
  type Thread,
  type TurnUsage,
} from "@yume/protocol";
import { resolveConnection, saveConnection } from "../lib/connection.ts";
import { DaemonClient, type ConnectionStatus, type ConnectionTarget } from "../lib/daemon-client.ts";

export interface Selection {
  providerId: string;
  model: string | null;
}

export interface Draft extends Selection {
  mode: ExecutionMode;
  workspace: "root" | "worktree";
}


export interface OutgoingAttachment {
  name: string;
  mime: string;
  size: number;
  dataBase64: string;
  /** Local preview (images), revoked after sending. */
  previewUrl?: string;
}

export interface AppState {
  boot: "resolving" | "no-daemon" | "ready";
  connection: ConnectionStatus;
  target: ConnectionTarget | null;
  providers: ProviderInfo[];
  projects: Project[];
  threads: Thread[];
  messages: Record<string, Message[]>;
  /** Queued messages per thread (sent while a turn was running). */
  queues: Record<string, QueuedMessage[] | undefined>;
  lastUsage: Record<string, TurnUsage | undefined>;
  turnErrors: Record<string, string | undefined>;
  activeProjectId: string | null;
  activeThreadId: string | null;
  /** Provider, model, mode and workspace of the next thread. */
  draft: Draft;
  daemon: DaemonInfo | null;
  /** Thread side panels (remembered across sessions). */
  panels: { git: boolean; terminal: boolean };
  git: Record<string, GitStatus | undefined>;
  /** File shown in the diff viewer, per thread. */
  diffPath: Record<string, string | undefined>;
  mcpOpen: boolean;
  mcpServers: McpServerInfo[];
  mcpTools: Record<string, McpToolInfo[] | undefined>;
  search: string;
  showArchived: boolean;
  theme: Theme;
}

const initial: AppState = {
  boot: "resolving",
  connection: { state: "idle" },
  target: null,
  providers: [],
  projects: [],
  threads: [],
  messages: {},
  queues: {},
  lastUsage: {},
  turnErrors: {},
  activeProjectId: null,
  activeThreadId: null,
  draft: { providerId: "claude-code", model: "opus", mode: "auto-accept-edits", workspace: "root" },
  daemon: null,
  panels: readJson("yume.panels", { git: false, terminal: false }),
  git: {},
  diffPath: {},
  mcpOpen: false,
  mcpServers: [],
  mcpTools: {},
  search: "",
  showArchived: false,
  theme: readTheme(),
};

function readTheme(): Theme {
  const stored = readJson<unknown>("yume.theme", "day");
  return isTheme(stored) ? stored : "day";
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage unavailable: setting not remembered
  }
}

let state: AppState = initial;
const listeners = new Set<() => void>();
let client: DaemonClient | null = null;
const subscribed = new Set<string>();

function set(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
  state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
  for (const l of listeners) l();
}

export function useApp<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => selector(state),
  );
}

export const getState = () => state;

function rpc() {
  if (!client) throw new Error(getT().connection.notConnected);
  return client;
}

/** Direct RPC, for components that manage their own state (terminal, diff). */
export function call<M extends RpcMethod>(method: M, params: RpcParams<M>, timeoutMs?: number): Promise<RpcResult<M>> {
  return rpc().call(method, params, timeoutMs);
}

const eventListeners = new Set<(e: DaemonEvent) => void>();
/** Raw subscription to daemon events (terminal). */
export function onDaemonEvent(fn: (e: DaemonEvent) => void) {
  eventListeners.add(fn);
  return () => {
    eventListeners.delete(fn);
  };
}

/* ------------------------------------------------------------------ */
/* Connection                                                          */
/* ------------------------------------------------------------------ */

export async function boot() {
  set({ boot: "resolving" });
  const target = await resolveConnection();
  if (!target) {
    set({ boot: "no-daemon" });
    return;
  }
  connectTo(target);
}

export function connectTo(target: ConnectionTarget, remember = false) {
  if (remember) saveConnection(target);
  client?.close();
  subscribed.clear();
  client = new DaemonClient(target);
  client.onStatus((connection) => set(connection.state === "open" ? { connection, daemon: connection.daemon } : { connection }));
  client.onEvent(onEvent);
  client.onOpen(() => void loadAll());
  set({ target, boot: "ready" });
  client.connect();
}

export function forgetConnection() {
  saveConnection(null);
  client?.close();
  client = null;
  set({ ...initial, boot: "no-daemon" });
}

async function loadAll() {
  const c = rpc();
  const [providers, projects, threads, mcpServers] = await Promise.all([
    c.call("providers.list", {}),
    c.call("projects.list", {}),
    c.call("threads.list", { includeArchived: true }),
    c.call("mcp.list", {}),
  ]);
  const s = state;
  const ready = providers.find((p) => p.id === s.draft.providerId && p.availability.state === "ready")
    ? s.draft
    : { ...s.draft, ...pickDefault(providers) };
  const activeProjectId = s.activeProjectId && projects.some((p) => p.id === s.activeProjectId) ? s.activeProjectId : projects[0]?.id ?? null;
  set({ providers, projects, threads, mcpServers, draft: ready, activeProjectId });
  subscribed.clear();
  const active = state.activeThreadId ?? threads.find((t) => t.projectId === activeProjectId && !t.archivedAt)?.id ?? null;
  if (active) await selectThread(active);
}

function pickDefault(providers: ProviderInfo[]): Selection {
  const p = providers.find((x) => x.availability.state === "ready" && x.id !== "mock") ?? providers.find((x) => x.availability.state === "ready");
  return { providerId: p?.id ?? "claude-code", model: p?.defaultModel ?? null };
}

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */

function onEvent(e: DaemonEvent) {
  for (const fn of eventListeners) fn(e);
  switch (e.type) {
    case "project.updated":
      set((s) => ({ projects: upsert(s.projects, e.project).sort((a, b) => b.updatedAt - a.updatedAt) }));
      return;
    case "project.deleted":
      set((s) => ({
        projects: s.projects.filter((p) => p.id !== e.projectId),
        threads: s.threads.filter((t) => t.projectId !== e.projectId),
        activeProjectId: s.activeProjectId === e.projectId ? null : s.activeProjectId,
      }));
      return;
    case "thread.updated":
      set((s) => ({ threads: upsert(s.threads, e.thread).sort((a, b) => b.updatedAt - a.updatedAt) }));
      return;
    case "thread.deleted":
      set((s) => ({
        threads: s.threads.filter((t) => t.id !== e.threadId),
        activeThreadId: s.activeThreadId === e.threadId ? null : s.activeThreadId,
      }));
      return;
    case "thread.queue":
      set((s) => ({ queues: { ...s.queues, [e.threadId]: e.queue.length ? e.queue : undefined } }));
      return;
    case "turn.started":
      set((s) => ({ turnErrors: { ...s.turnErrors, [e.threadId]: undefined } }));
      return;
    case "turn.completed":
      set((s) => ({ lastUsage: { ...s.lastUsage, [e.threadId]: e.usage } }));
      return;
    case "turn.failed":
      set((s) => ({ turnErrors: { ...s.turnErrors, [e.threadId]: e.error } }));
      return;
    case "message.created":
    case "message.delta":
    case "message.part":
    case "message.completed": {
      const threadId = e.type === "message.created" ? e.message.threadId : e.threadId;
      set((s) => {
        const current = s.messages[threadId];
        if (!current) return {};
        return { messages: { ...s.messages, [threadId]: applyMessageEvent(current, e) } };
      });
      return;
    }
    case "mcp.updated":
      set((s) => ({ mcpServers: upsert(s.mcpServers, e.server) }));
      return;
    case "git.changed":
      if (state.panels.git && e.threadId === state.activeThreadId) scheduleGitRefresh(e.threadId);
      return;
    default:
      return;
  }
}

function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  const i = list.findIndex((x) => x.id === item.id);
  if (i === -1) return [item, ...list];
  const next = [...list];
  next[i] = item;
  return next;
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

export async function selectThread(threadId: string) {
  const thread = state.threads.find((t) => t.id === threadId);
  set({ activeThreadId: threadId, ...(thread ? { activeProjectId: thread.projectId } : {}) });
  const c = rpc();
  if (!subscribed.has(threadId)) {
    subscribed.add(threadId);
    await c.call("threads.subscribe", { threadId });
  }
  if (state.panels.git) void refreshGit(threadId);
  const [messages, queue] = await Promise.all([c.call("threads.messages", { threadId }), c.call("threads.queue", { threadId })]);
  set((s) => ({ messages: { ...s.messages, [threadId]: messages }, queues: { ...s.queues, [threadId]: queue.length ? queue : undefined } }));
}

export function startNewThread(projectId?: string) {
  set((s) => ({ activeThreadId: null, activeProjectId: projectId ?? s.activeProjectId }));
}

export function selectProject(projectId: string) {
  const first = state.threads.find((t) => t.projectId === projectId && !t.archivedAt);
  if (first) void selectThread(first.id);
  else set({ activeProjectId: projectId, activeThreadId: null });
}

export async function createProject(name: string, path: string) {
  const project = await rpc().call("projects.create", { name, path });
  set((s) => ({ projects: upsert(s.projects, project), activeProjectId: project.id, activeThreadId: null }));
  return project;
}

export async function setSelection(sel: Selection) {
  const threadId = state.activeThreadId;
  if (!threadId) {
    set((s) => ({ draft: { ...s.draft, ...sel } }));
    return;
  }
  const thread = await rpc().call("threads.update", { threadId, providerId: sel.providerId, model: sel.model });
  set((s) => ({ threads: upsert(s.threads, thread), draft: { ...s.draft, ...sel } }));
}

export async function setMode(mode: ExecutionMode) {
  const threadId = state.activeThreadId;
  set((s) => ({ draft: { ...s.draft, mode } }));
  if (!threadId) return;
  const thread = await rpc().call("threads.update", { threadId, mode });
  set((s) => ({ threads: upsert(s.threads, thread) }));
}

export function setWorkspace(workspace: Draft["workspace"]) {
  set((s) => ({ draft: { ...s.draft, workspace } }));
}

/**
 * Sends a message. If a turn is already running, "auto" queues it (sent after the turn)
 * and "steer" stops the turn and restarts right away with this message.
 */
export async function send(text: string, attachments: OutgoingAttachment[] = [], delivery: "auto" | "steer" = "auto") {
  const c = rpc();
  let threadId = state.activeThreadId;
  if (!threadId) {
    const projectId = state.activeProjectId;
    if (!projectId) throw new Error(getT().project.pickFirst);
    const { providerId, model, mode, workspace } = state.draft;
    const thread = await c.call(
      "threads.create",
      { projectId, providerId, model, mode, workspace, title: workspace === "worktree" ? titleFrom(text) : undefined },
      120_000,
    );
    set((s) => ({ threads: upsert(s.threads, thread), messages: { ...s.messages, [thread.id]: [] }, activeThreadId: thread.id }));
    subscribed.add(thread.id);
    await c.call("threads.subscribe", { threadId: thread.id });
    threadId = thread.id;
  }
  await c.call(
    "threads.send",
    { threadId, text, delivery, attachments: attachments.map(({ name, mime, dataBase64 }) => ({ name, mime, dataBase64 })) },
    120_000,
  );
}

function titleFrom(text: string) {
  const line = text.trim().split("\n")[0] ?? "";
  return line.length > 60 ? line.slice(0, 59).trimEnd() + "…" : line || undefined;
}

export async function removeQueued(threadId: string, queueId: string) {
  await rpc().call("threads.dequeue", { threadId, queueId });
}

/** Sends a queued message right away (the running turn is steered). */
export async function sendQueuedNow(threadId: string, queueId: string) {
  await rpc().call("threads.promote", { threadId, queueId });
}

export async function interrupt() {
  const threadId = state.activeThreadId;
  if (threadId) await rpc().call("threads.interrupt", { threadId });
}

export async function respondApproval(threadId: string, requestId: string, decision: "allow" | "deny") {
  await rpc().call("approvals.respond", { threadId, requestId, decision });
}

export async function renameThread(threadId: string, title: string) {
  const thread = await rpc().call("threads.update", { threadId, title });
  set((s) => ({ threads: upsert(s.threads, thread) }));
}

export async function settleThread(threadId: string, removeWorktree: boolean) {
  const thread = await rpc().call("threads.settle", { threadId, removeWorktree }, 60_000);
  set((s) => ({ threads: upsert(s.threads, thread) }));
}

export async function reopenThread(threadId: string) {
  const thread = await rpc().call("threads.update", { threadId, archived: false });
  set((s) => ({ threads: upsert(s.threads, thread) }));
}

export async function deleteThread(threadId: string) {
  await rpc().call("threads.delete", { threadId });
}

export async function refreshProviders() {
  set({ providers: await rpc().call("providers.list", {}) });
}

/* Search, panels, theme */

export function setSearch(search: string) {
  set({ search });
}

export function toggleArchived() {
  set((s) => ({ showArchived: !s.showArchived }));
}

export function togglePanel(panel: keyof AppState["panels"], open?: boolean) {
  const panels = { ...state.panels, [panel]: open ?? !state.panels[panel] };
  writeJson("yume.panels", panels);
  set({ panels });
  if (panel === "git" && panels.git && state.activeThreadId) void refreshGit(state.activeThreadId);
}

export type { Theme };

export function setTheme(theme: Theme) {
  writeJson("yume.theme", theme);
  set({ theme });
}

/* Git */

let gitTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleGitRefresh(threadId: string) {
  if (gitTimer) clearTimeout(gitTimer);
  gitTimer = setTimeout(() => void refreshGit(threadId), 250);
}

export async function refreshGit(threadId: string) {
  try {
    const status = await rpc().call("git.status", { threadId });
    set((s) => ({ git: { ...s.git, [threadId]: status } }));
  } catch {
    // thread deleted or daemon disconnected: keep the last known status
  }
}

export function showDiff(threadId: string, path: string | undefined) {
  set((s) => ({ diffPath: { ...s.diffPath, [threadId]: path } }));
}

/* MCP */

export function openMcp(open = true) {
  set({ mcpOpen: open });
  if (open) void rpc().call("mcp.list", {}).then((mcpServers) => set({ mcpServers }));
}

export async function addMcpServer(name: string, transport: McpTransportConfig) {
  const server = await rpc().call("mcp.add", { name, transport, enabled: true });
  set((s) => ({ mcpServers: upsert(s.mcpServers, server) }));
  return server;
}

export async function updateMcpServer(serverId: string, patch: { enabled?: boolean; name?: string }) {
  const server = await rpc().call("mcp.update", { serverId, ...patch });
  set((s) => ({ mcpServers: upsert(s.mcpServers, server) }));
}

export async function removeMcpServer(serverId: string) {
  await rpc().call("mcp.remove", { serverId });
  set((s) => ({ mcpServers: s.mcpServers.filter((x) => x.id !== serverId) }));
}

export async function testMcpServer(serverId: string) {
  const server = await rpc().call("mcp.connect", { serverId }, 60_000);
  set((s) => ({ mcpServers: upsert(s.mcpServers, server) }));
  if (server.state.status === "connected") await loadMcpTools(serverId);
  return server;
}

export async function loadMcpTools(serverId: string) {
  const tools = await rpc().call("mcp.tools", { serverId });
  set((s) => ({ mcpTools: { ...s.mcpTools, [serverId]: tools } }));
}
