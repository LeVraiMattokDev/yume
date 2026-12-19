import { useSyncExternalStore } from "react";
import { getT } from "../i18n/index.ts";
import { browserStorage, markReleasesSeen, panelInFront, releasesToAnnounce, WaitingReleases, type Release } from "../lib/whats-new.ts";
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
  type ModelOption,
  type Project,
  type ProviderInfo,
  type ProviderUsage,
  type QueuedMessage,
  type RpcMethod,
  type RpcParams,
  type RpcResult,
  type Settings,
  type Thread,
  type TurnUsage,
  type UsagePeriod,
  type UsageReport,
} from "@yume/protocol";
import { resolveConnection, saveConnection } from "../lib/connection.ts";
import { DaemonClient, type ConnectionStatus, type ConnectionTarget } from "../lib/daemon-client.ts";

export interface Selection {
  providerId: string;
  model: string | null;
}

export interface Draft extends Selection {
  mode: ExecutionMode;
  /** Reasoning effort; null: the agent's own setting. */
  effort: string | null;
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

/** Target of a new thread that has no project yet (it runs in the scratch folder). */
export const NO_PROJECT = "__no_project__";

export type Screen = "settings" | "usage" | "whatsNew";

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
  /** Thread side panels (remembered across sessions): the tools panel and the terminal below the thread. */
  panels: { tools: boolean; terminal: boolean };
  /** Tab of the tools panel (remembered). */
  tool: Tool;
  git: Record<string, GitStatus | undefined>;
  /** File shown in the diff viewer, per thread. */
  diffPath: Record<string, string | undefined>;
  mcpOpen: boolean;
  mcpServers: McpServerInfo[];
  mcpTools: Record<string, McpToolInfo[] | undefined>;
  search: string;
  showArchived: boolean;
  theme: Theme;
  /** Daemon settings (Settings panel). */
  settings: Settings | null;
  /** Subscription usage per provider (Usage screen), null until first loaded. */
  usage: ProviderUsage[] | null;
  /** Usage read in progress: "all" or one provider id. */
  usageBusy: string | null;
  /** Tokens per model over `usagePeriod` (Usage screen), null until loaded. */
  usageReport: UsageReport | null;
  /** Why the report could not be loaded (an older daemon, a lost connection): shown with Retry. */
  usageReportError: string | null;
  usagePeriod: UsagePeriod;
  /** Full-screen panel open over the app. */
  screen: Screen | null;
  /** Settings section to bring into view when Settings opens ("agents" from the model picker). */
  screenSection: string | null;
  /** Versions shown by "What's new" (newest first). */
  whatsNew: Release[];
}

export type Tool = "files" | "browser" | "git";
export const TOOLS: Tool[] = ["files", "browser", "git"];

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
  draft: { providerId: "claude-code", model: "opus", mode: "auto-accept-edits", effort: null, workspace: "root" },
  daemon: null,
  panels: readPanels(),
  tool: readTool(),
  git: {},
  diffPath: {},
  mcpOpen: false,
  mcpServers: [],
  mcpTools: {},
  search: "",
  showArchived: false,
  theme: readTheme(),
  settings: null,
  usage: null,
  usageBusy: null,
  usageReport: null,
  usageReportError: null,
  usagePeriod: readPeriod(),
  screen: null,
  screenSection: null,
  whatsNew: [],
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

function readPeriod(): UsagePeriod {
  const period = readJson<unknown>("yume.usagePeriod", "30d");
  return period === "7d" || period === "all" ? period : "30d";
}

/** Panels as saved; before 0.2.3 the Git panel had its own flag, it now opens the tools panel. */
function readPanels(): AppState["panels"] {
  const saved = readJson<{ tools?: unknown; git?: unknown; terminal?: unknown }>("yume.panels", {});
  return { tools: Boolean(saved.tools ?? saved.git), terminal: Boolean(saved.terminal) };
}

function readTool(): Tool {
  const saved = readJson<unknown>("yume.tool", null);
  if (TOOLS.includes(saved as Tool)) return saved as Tool;
  // Someone who had the Git panel open finds it again.
  return readJson<{ git?: unknown }>("yume.panels", {}).git ? "git" : "files";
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
  // Decided before the daemon answers: the notes show even on the connect screen.
  announceReleases(null);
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

/** The user picked an agent or a mode for the next thread: settings no longer override it. */
let draftTouched = false;

async function loadAll() {
  const c = rpc();
  const [providers, projects, threads, mcpServers, settings] = await Promise.all([
    c.call("providers.list", {}),
    c.call("projects.list", {}),
    c.call("threads.list", { includeArchived: true }),
    c.call("mcp.list", {}),
    // An older daemon has no settings: the app still loads, with the default ones.
    c.call("settings.get", {}).catch(() => null),
  ]);
  const s = state;
  const usable = (id: string) => providers.some((p) => p.id === id && p.availability.state === "ready" && p.enabled !== false);
  const draft =
    draftTouched && usable(s.draft.providerId)
      ? s.draft
      : {
          ...s.draft,
          ...pickDefault(providers, settings),
          mode: draftTouched ? s.draft.mode : settings?.defaultMode ?? s.draft.mode,
          effort: draftTouched ? s.draft.effort : settings?.defaultEffort ?? null,
        };
  const known = (id: string | null) => id === NO_PROJECT || projects.some((p) => p.id === id);
  const activeProjectId = s.activeProjectId && known(s.activeProjectId) ? s.activeProjectId : projects.find((p) => !p.scratch)?.id ?? NO_PROJECT;
  set({ providers, projects, threads, mcpServers, settings, draft, activeProjectId });
  announceReleases(projects.length > 0 || threads.length > 0);
  subscribed.clear();
  const active = state.activeThreadId ?? threads.find((t) => t.projectId === activeProjectId && !t.archivedAt)?.id ?? null;
  if (active) await selectThread(active);
}

/** Agent of a new thread: the default one of the settings, else the first ready and enabled agent. */
function pickDefault(providers: ProviderInfo[], settings: Settings | null): Selection {
  const ready = providers.filter((x) => x.availability.state === "ready");
  const enabled = ready.filter((x) => x.enabled !== false);
  const p =
    enabled.find((x) => x.id === settings?.defaultProviderId) ??
    enabled.find((x) => x.id !== "mock") ??
    enabled[0] ??
    ready.find((x) => x.id !== "mock") ??
    ready[0];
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
      forgetProject(e.projectId);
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
      if (state.screen === "usage") void loadUsageReport();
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
    case "settings.updated":
      set({ settings: e.settings });
      // Enabled agents changed: reload the list (the `enabled` flags).
      void refreshProviders().catch(() => {});
      return;
    case "providers.changed":
      void refreshProviders().catch(() => {});
      return;
    case "mcp.updated":
      set((s) => ({ mcpServers: upsert(s.mcpServers, e.server) }));
      return;
    case "git.changed":
      if (state.panels.tools && e.threadId === state.activeThreadId) scheduleGitRefresh(e.threadId);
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
  if (state.panels.tools) void refreshGit(threadId);
  const [messages, queue] = await Promise.all([c.call("threads.messages", { threadId }), c.call("threads.queue", { threadId })]);
  set((s) => ({ messages: { ...s.messages, [threadId]: messages }, queues: { ...s.queues, [threadId]: queue.length ? queue : undefined } }));
}

export function startNewThread(projectId?: string) {
  set((s) => ({ activeThreadId: null, activeProjectId: projectId ?? s.activeProjectId ?? NO_PROJECT }));
}

/** True when the active target is "no project" (the scratch folder). */
export function isNoProject(s: AppState = state): boolean {
  return s.activeProjectId === NO_PROJECT || Boolean(s.projects.find((p) => p.id === s.activeProjectId)?.scratch);
}

/** New thread without a project. */
export function startScratchThread() {
  set((s) => ({ activeThreadId: null, activeProjectId: NO_PROJECT, draft: { ...s.draft, workspace: "root" } }));
}

export function selectProject(projectId: string) {
  if (projectId === NO_PROJECT || state.projects.find((p) => p.id === projectId)?.scratch) {
    startScratchThread();
    return;
  }
  const first = state.threads.find((t) => t.projectId === projectId && !t.archivedAt);
  if (first) void selectThread(first.id);
  else set({ activeProjectId: projectId, activeThreadId: null });
}

export async function createProject(name: string, path: string) {
  const project = await rpc().call("projects.create", { name, path });
  set((s) => ({ projects: upsert(s.projects, project), activeProjectId: project.id, activeThreadId: null }));
  return project;
}

export async function renameProject(projectId: string, name: string) {
  const project = await rpc().call("projects.update", { projectId, name });
  set((s) => ({ projects: upsert(s.projects, project) }));
}

/** Forgets the project in Yume (database only): its folder and files stay on disk. */
export async function removeProject(projectId: string) {
  await rpc().call("projects.delete", { projectId }, 60_000);
  forgetProject(projectId);
}

function forgetProject(projectId: string) {
  set((s) => {
    const gone = new Set(s.threads.filter((t) => t.projectId === projectId).map((t) => t.id));
    const projects = s.projects.filter((p) => p.id !== projectId);
    return {
      projects,
      threads: s.threads.filter((t) => !gone.has(t.id)),
      activeThreadId: s.activeThreadId && gone.has(s.activeThreadId) ? null : s.activeThreadId,
      activeProjectId: s.activeProjectId === projectId ? (projects.find((p) => !p.scratch)?.id ?? NO_PROJECT) : s.activeProjectId,
    };
  });
}

export async function setSelection(sel: Selection) {
  const threadId = state.activeThreadId;
  if (!threadId) {
    draftTouched = true;
    set((s) => ({ draft: { ...s.draft, ...sel } }));
    return;
  }
  const thread = await rpc().call("threads.update", { threadId, providerId: sel.providerId, model: sel.model });
  set((s) => ({ threads: upsert(s.threads, thread), draft: { ...s.draft, ...sel } }));
}

export async function setMode(mode: ExecutionMode) {
  const threadId = state.activeThreadId;
  set((s) => ({ draft: { ...s.draft, mode } }));
  if (!threadId) {
    draftTouched = true;
    return;
  }
  const thread = await rpc().call("threads.update", { threadId, mode });
  set((s) => ({ threads: upsert(s.threads, thread) }));
}

export async function setEffort(effort: string | null) {
  const threadId = state.activeThreadId;
  set((s) => ({ draft: { ...s.draft, effort } }));
  if (!threadId) {
    draftTouched = true;
    return;
  }
  const thread = await rpc().call("threads.update", { threadId, effort });
  set((s) => ({ threads: upsert(s.threads, thread) }));
}

/** Model entry of a selection (the default one when none is set), as the daemon resolves it. */
export function selectedModel(providers: ProviderInfo[], sel: Selection): ModelOption | undefined {
  const p = providers.find((x) => x.id === sel.providerId);
  if (!p) return undefined;
  if (sel.model) return p.models.find((m) => m.id === sel.model) ?? p.models.find((m) => m.resolved === sel.model);
  return p.models.find((m) => m.id === "") ?? p.models.find((m) => m.id === p.defaultModel);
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
    const scratch = isNoProject();
    const projectId = scratch ? undefined : state.activeProjectId;
    if (!scratch && !projectId) throw new Error(getT().project.pickFirst);
    const { providerId, model, mode, effort } = state.draft;
    const workspace = scratch ? "root" : state.draft.workspace;
    const thread = await c.call(
      "threads.create",
      { projectId: projectId ?? undefined, providerId, model, mode, effort, workspace, title: workspace === "worktree" ? titleFrom(text) : undefined },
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
  if (panel === "tools" && panels.tools && state.activeThreadId) void refreshGit(state.activeThreadId);
}

/**
 * Shows a tool in the tools panel; the tool already in front closes the panel (shortcut and
 * toolbar buttons toggle, the tab bar only switches: `toggle` false).
 */
export function openTool(tool: Tool, toggle = true) {
  if (toggle && state.panels.tools && state.tool === tool) return togglePanel("tools", false);
  writeJson("yume.tool", tool);
  set({ tool });
  togglePanel("tools", true);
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

/** Opens the MCP window in place of any screen, or closes it. */
export function openMcp(open = true) {
  if (!open) {
    set({ mcpOpen: false });
    return showWaitingReleases();
  }
  set({ mcpOpen: true, screen: null, screenSection: null });
  void rpc().call("mcp.list", {}).then((mcpServers) => set({ mcpServers }));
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

/* Settings, usage, screens */

export function openScreen(screen: Screen | null, section: string | null = null) {
  set({ screen, screenSection: section });
  if (!screen) return showWaitingReleases();
  if (screen === "usage") {
    void loadUsage();
    void loadUsageReport();
  }
  // Settings that failed to load (older or unreachable daemon) are retried when the panel opens.
  if (screen === "settings" && !state.settings) void reloadSettings();
}

async function reloadSettings() {
  try {
    set({ settings: await rpc().call("settings.get", {}) });
  } catch {
    // older daemon: Settings shows what it can
  }
}

export async function updateSettings(patch: RpcParams<"settings.update">) {
  const settings = await rpc().call("settings.update", patch);
  set({ settings });
  if (patch.defaultMode !== undefined && !draftTouched) set((s) => ({ draft: { ...s.draft, mode: settings.defaultMode } }));
  if (patch.defaultEffort !== undefined && !draftTouched) set((s) => ({ draft: { ...s.draft, effort: settings.defaultEffort } }));
  if (patch.defaultProviderId !== undefined || patch.enabledProviders !== undefined) {
    await refreshProviders();
    if (!draftTouched || !state.providers.some((p) => p.id === state.draft.providerId && p.enabled !== false)) {
      set((s) => ({ draft: { ...s.draft, ...pickDefault(s.providers, settings) } }));
    }
  }
  return settings;
}

/** Reads the usage; `refresh` asks the CLIs again (free), `providerId` alone checks one (Claude: a tiny request). */
export async function loadUsage(opts: { refresh?: boolean; providerId?: string } = {}) {
  set({ usageBusy: opts.providerId ?? "all" });
  try {
    const usage = await rpc().call("usage.list", opts, 90_000);
    set({ usage });
  } finally {
    set({ usageBusy: null });
  }
}

/** Tokens per model and their API equivalent over a period (remembered). */
/** Last report request: only its answer is shown, so a quick change of period never shows an older one. */
let reportRequest = 0;

export async function loadUsageReport(period: UsagePeriod = state.usagePeriod) {
  const request = ++reportRequest;
  if (period !== state.usagePeriod) {
    writeJson("yume.usagePeriod", period);
    // The figures of the previous period never show under the new one: loading until it answers.
    set({ usagePeriod: period, usageReport: state.usageReport?.period === period ? state.usageReport : null });
  }
  // Retrying shows the loading state again, not the last error.
  if (state.usageReportError) set({ usageReportError: null });
  try {
    const report = await rpc().call("usage.models", { period });
    // An answer to an older request (another period, or the same one asked again) is dropped.
    if (request === reportRequest) set({ usageReport: report, usageReportError: null });
  } catch (err) {
    if (request !== reportRequest) return;
    // A report of this period stays shown; one of another period would be wrong.
    set({
      usageReport: state.usageReport?.period === period ? state.usageReport : null,
      usageReportError: err instanceof Error ? err.message : String(err),
    });
  }
}

const seenStorage = browserStorage();
/** Startup decision taken (shown, queued or nothing to show). */
let announced = false;
/** Notes waiting for the panel in front (a screen, the MCP window) to close. */
const waitingReleases = new WaitingReleases();

/** A panel closed: notes that arrived meanwhile take its place, once nothing else is in front. */
function showWaitingReleases() {
  const whatsNew = waitingReleases.next(panelInFront(state));
  if (whatsNew) set({ screen: "whatsNew", whatsNew, screenSection: null });
}

/**
 * Opens "What's new" on the first start after an update. `hasHistory` (projects or threads on the
 * daemon) only matters when this device has no trace of an earlier run; null: not known yet.
 * The version is remembered when the notes are dismissed, not when they are computed.
 */
function announceReleases(hasHistory: boolean | null) {
  if (announced) return;
  const releases = releasesToAnnounce(seenStorage, hasHistory);
  if (releases === null) return; // fresh device: wait for the daemon's history
  announced = true;
  if (!releases.length) return markReleasesSeen(seenStorage);
  const whatsNew = waitingReleases.offer(releases, panelInFront(state));
  if (whatsNew) set({ screen: "whatsNew", whatsNew });
}

/** Closes "What's new" and remembers the current version as seen. */
export function dismissWhatsNew() {
  markReleasesSeen(seenStorage);
  waitingReleases.clear();
  openScreen(null);
}

/** Reopens the notes of the current version (Settings). */
export function showWhatsNew(releases: Release[]) {
  waitingReleases.clear();
  set({ screen: "whatsNew", whatsNew: releases });
}
