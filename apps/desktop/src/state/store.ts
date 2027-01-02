import { useSyncExternalStore } from "react";
import { getT } from "../i18n/index.ts";
import { PERIODS } from "../lib/usage.ts";
import { recordPrompt, stopAsking } from "../lib/github-star.ts";
import { preferences } from "../lib/preferences.ts";
import { DraftFiles } from "../lib/draft-files.ts";
import type { Errand } from "../lib/errand.ts";
import { openStash, saveStash, STASH_LIMIT, type PromptStash, type StashedDraft } from "../lib/prompt-stash.ts";
import { APP_VERSION, compareVersions, markReleasesSeen, panelInFront, releasesToAnnounce, WaitingReleases, type Release } from "../lib/whats-new.ts";
import { isTheme, type Theme } from "../lib/themes.ts";
import { isLoopback } from "../lib/browser-url.ts";
import type { Contender } from "../lib/compare.ts";
import { ancestorsOf, finishedSince, prunePins, toggleId } from "../lib/sidebar.ts";
import { inBatches } from "../lib/batches.ts";
import {
  applyMessageEvent,
  dropPreviousSuggestion,
  findModel,
  newNonce,
  titleFrom,
  type CompactOutcome,
  type Comparison,
  type DaemonEvent,
  type DaemonInfo,
  type DesignKind,
  type ExecutionMode,
  type GitLogEntry,
  type GitStatus,
  type McpServerInfo,
  type McpToolInfo,
  type McpTransportConfig,
  type Message,
  type MessageHit,
  type ModelOption,
  type PendingApproval,
  type Project,
  type ProjectSetup,
  type ProviderInfo,
  type ProviderUsage,
  type QueuedMessage,
  type ReturnedFile,
  type RpcMethod,
  type RpcParams,
  type RpcResult,
  type Settings,
  type Thread,
  type TurnUsage,
  type UsagePeriod,
  type UsageReport,
  type WorktreeLeft,
} from "@yume/protocol";
import { isTauri, loadSavedConnection, resolveConnection, saveConnection } from "../lib/connection.ts";
import { isPhone } from "../lib/phone.ts";
import { DaemonClient, TransportError, type ConnectionStatus, type ConnectionTarget } from "../lib/daemon-client.ts";
import { attentionFor, notifyAttention } from "../lib/notify.ts";
import { getUpdateState } from "../lib/updater.ts";
import { ActionReceipts, readReceipt, type SendAction } from "./send-receipts.ts";
import { DraftCache } from "./draft-cache.ts";
import {
  computerIdFor, isErrand, migrateComputerStorage, prependDraft, readStoredDraft, remainingText, sameSubmission, storedDraft,
  type DraftRecovery, type PendingSend, type Recipient, type SendRoute,
} from "./draft-storage.ts";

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

/** What the composer holds for one thread, kept when the view changes. */
export interface ComposerDraft {
  text: string;
  files: OutgoingAttachment[];
  /** What the message asks to be designed. */
  design?: DesignKind;
}

/** Draft key of the next thread (the home screen), apart from every thread's own. */
export const NEW_DRAFT = "__new__";

/** Target of a new thread that has no project yet (it runs in the scratch folder). */
export const NO_PROJECT = "__no_project__";

/** `artifact`: the one the open thread shows, on a phone, which has no tools panel to put it beside. */
export type Screen = "settings" | "usage" | "whatsNew" | "contributors" | "artifacts" | "artifact";
export type SettingsPane = "general" | "appearance" | "agents" | "prompts" | "shortcuts" | "connection" | "about";

export interface AppState {
  boot: "resolving" | "no-daemon" | "ready";
  connection: ConnectionStatus;
  target: ConnectionTarget | null;
  /** Stable across reconnects to the same address and credentials, set only after authentication. */
  computerId: string | null;
  /** Why the last connection attempt failed (token rejected, unreachable), shown on the connect screen. */
  connectError: string | null;
  /** "Connect to another computer" dialog, over the app. */
  connectOpen: boolean;
  /** On a phone, which shows one screen at a time: the list of threads is the one. */
  phoneList: boolean;
  providers: ProviderInfo[];
  projects: Project[];
  threads: Thread[];
  suggestions: Record<string, { messageId: string; text: string } | undefined>;
  messages: Record<string, Message[]>;
  /** Queued messages per thread (sent while a turn was running). */
  queues: Record<string, QueuedMessage[] | undefined>;
  /** Requests waiting for an answer in every thread, oldest first. */
  approvals: PendingApproval[];
  /** Requests put aside for later (their ids): they still wait, without their card. */
  laterApprovals: string[];
  lastUsage: Record<string, TurnUsage | undefined>;
  turnErrors: Record<string, string | undefined>;
  /** Why a thread's messages could not be loaded (shown with Retry in the thread view). */
  loadErrors: Record<string, string | undefined>;
  activeProjectId: string | null;
  activeThreadId: string | null;
  comparisons: Comparison[];
  /** Comparison on screen, while no thread is open. */
  activeComparisonId: string | null;
  /** Agents that get the next message side by side; null: it starts a single thread. */
  lineup: Contender[] | null;
  /** Worktrees the last archived contenders keep, and why. */
  worktreesLeft: WorktreeLeft[];
  /** File a reply leads to, until the Files tool shows it. */
  fileToShow: { threadId: string; path: string; line?: number } | null;
  /** Address of a page of this machine, until the Browser tool shows it. */
  pageToShow: string | null;
  /** Provider, model, mode and workspace of the next thread. */
  draft: Draft;
  daemon: DaemonInfo | null;
  /** The conversation temporarily hidden by Git review. Never persisted. */
  reviewThreadId: string | null;
  /** Thread side panels (remembered across sessions): the tools panel and the terminal below the thread. */
  panels: { tools: boolean; terminal: boolean };
  /** Tab of the tools panel (remembered). */
  tool: Tool;
  /** History temporarily replaces the live diff for the thread on screen. */
  gitHistoryThreadId: string | null;
  /** Commit the history opens on, picked outside of it. Taken by the history as it opens. */
  gitHistoryCommit: GitLogEntry | null;
  git: Record<string, GitStatus | undefined>;
  gitErrors: Record<string, string | undefined>;
  /** File shown in the diff viewer, per thread. `committed`: what the commits did to it, not what changed since. */
  diffFile: Record<string, { path: string; committed: boolean } | undefined>;
  mcpOpen: boolean;
  mcpServers: McpServerInfo[];
  mcpTools: Record<string, McpToolInfo[] | undefined>;
  search: string;
  /** Pinned threads, newest pin first (remembered on this computer). */
  pinnedThreads: string[];
  /** Threads whose sub-agents are folded away in the sidebar. */
  foldedThreads: string[];
  /** Threads that finished out of sight, until they are opened (remembered on this computer). */
  unread: string[];
  /** The archive is open below the active threads. */
  showArchived: boolean;
  /** What was just archived, while it can be taken back. */
  justArchived: JustArchived | null;
  /** Project picker of the home screen: its list, or the form to add one. */
  projectPicker: "list" | "add" | null;
  theme: Theme;
  chatBackground: "solid" | "sky";
  showMoonPhase: boolean;
  /** Queue on Enter while the agent is busy. Local to this app, like the other keyboard settings. */
  enterQueues: boolean;
  /** Daemon settings (Settings panel). */
  settings: Settings | null;
  /** Subscription usage per provider (Usage screen), null until first loaded. */
  usage: ProviderUsage[] | null;
  /** Usage reads in progress: "all", or the id of a provider being checked. */
  usageBusy: string[];
  /** Usage screen, null until loaded. Of the previous period (see `period`) while `usagePeriod` loads. */
  usageReport: UsageReport | null;
  /** Why the report could not be loaded (an older daemon, a lost connection): shown with Retry. */
  usageReportError: string | null;
  usagePeriod: UsagePeriod;
  /** Full-screen panel open over the app. */
  screen: Screen | null;
  /** Pane Settings opens on ("agents" from the model picker), null for the first one. */
  settingsPane: SettingsPane | null;
  /** Versions shown by "What's new" (newest first). */
  whatsNew: Release[];
  /** Unsent text and files on the selected computer, by thread id (NEW_DRAFT for the next thread). Only text survives a reload. */
  drafts: Record<string, ComposerDraft | undefined>;
  /** Baku turns followed from each composer on this computer, latest last. */
  errands: Record<string, Errand[] | undefined>;
  /** Files being read into each draft, or the files left out of its last drop. */
  fileReads: Record<string, { pending?: DraftFiles; error?: string } | undefined>;
  /** Unsent drafts put aside on this computer, newest first. */
  stash: PromptStash | null;
  /** Drafts busy sending or taking back a message (same keys). */
  sending: Record<string, SendPhase | undefined>;
  /** Why the last send of a draft failed, until the next one (same keys). */
  sendErrors: Record<string, string | undefined>;
  starInvite: boolean;
  /** What just failed, for actions with no place of their own to say it; a new object each time. */
  /** `stays`: until a click, for what the user has to act on. */
  notice: { text: string; stays?: boolean } | null;
  /** Whether each project folder is a git repository (worktrees need one); unknown until checked. */
  projectGit: Record<string, boolean | undefined>;
  /** Message to bring into view (picked in the search), until its thread has shown it. */
  jump: MessageJump | null;
  /** Thread the user just wrote to, a new object each time: its conversation goes back to the bottom. */
  sentTo: { threadId: string } | null;
  viewer: ShownImage | { threadId: string; path: string; line?: number } | null;
  /** The Bakus are on screen; one of them has the screen to itself when its thread is the active one. */
  den: boolean;
}

export interface ShownImage {
  src: string;
  name: string;
  width: number;
  height: number;
}

/** Threads that were archived together, and what was on screen if they were. */
export interface JustArchived {
  title: string;
  threadIds: string[];
  open: { threadId: string } | { comparisonId: string } | null;
}

export type MessageJump = Pick<MessageHit, "threadId" | "messageId" | "match">;

export type Tool = "overview" | "files" | "browser" | "git" | "artifacts";
export const TOOLS: Tool[] = ["overview", "files", "browser", "git", "artifacts"];

const initial: AppState = {
  boot: "resolving",
  connection: { state: "idle" },
  target: null,
  computerId: null,
  connectError: null,
  connectOpen: false,
  phoneList: true,
  providers: [],
  projects: [],
  threads: [],
  suggestions: {},
  messages: {},
  queues: {},
  approvals: [],
  laterApprovals: [],
  lastUsage: {},
  turnErrors: {},
  loadErrors: {},
  activeProjectId: null,
  activeThreadId: null,
  comparisons: [],
  activeComparisonId: null,
  lineup: null,
  worktreesLeft: [],
  fileToShow: null,
  pageToShow: null,
  // Ask until the settings load: a new install starts there (the daemon keeps a saved choice).
  draft: { providerId: "claude-code", model: "opus", mode: "approval-required", effort: null, workspace: "root" },
  daemon: null,
  reviewThreadId: null,
  panels: readPanels(),
  tool: readTool(),
  gitHistoryThreadId: null,
  gitHistoryCommit: null,
  git: {},
  gitErrors: {},
  diffFile: {},
  mcpOpen: false,
  mcpServers: [],
  mcpTools: {},
  search: "",
  pinnedThreads: [],
  foldedThreads: [],
  unread: [],
  showArchived: false,
  justArchived: null,
  projectPicker: null,
  theme: readTheme(),
  chatBackground: readJson<unknown>("yume.chatBackground", null) === "sky" ? "sky" : "solid",
  showMoonPhase: readJson<unknown>("yume.showMoonPhase", false) === true,
  enterQueues: readJson<unknown>("yume.enterQueues", false) === true,
  settings: null,
  usage: null,
  usageBusy: [],
  usageReport: null,
  usageReportError: null,
  usagePeriod: readPeriod(),
  screen: null,
  settingsPane: null,
  whatsNew: [],
  drafts: {},
  errands: {},
  fileReads: {},
  stash: null,
  sending: {},
  sendErrors: {},
  starInvite: false,
  notice: null,
  projectGit: {},
  jump: null,
  sentTo: null,
  viewer: null,
  den: false,
};

function readTheme(): Theme {
  const stored = readJson<unknown>("yume.theme", "day");
  return isTheme(stored) ? stored : "day";
}

export function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? ((JSON.parse(raw) as T | null) ?? fallback) : fallback;
  } catch {
    return fallback;
  }
}

function readIds(key: string): string[] {
  try {
    const saved: unknown = JSON.parse(preferences.getItem(key) ?? "[]");
    return Array.isArray(saved) ? saved.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function draftEntries(key: string | null) {
  const saved = key && readJson<unknown>(key, null);
  return saved && typeof saved === "object" && !Array.isArray(saved) ? Object.entries(saved) : [];
}

function readDrafts(owner: ComputerDrafts): AppState["drafts"] {
  return Object.fromEntries(owner.cache.load().flatMap(([key, value]) => {
    const saved = readStoredDraft(value);
    if (!saved) return [];
    if (saved.pending && (key !== NEW_DRAFT || saved.pending.route?.errand)) owner.unanswered.set(key, saved.pending);
    if (saved.recovery) owner.recoveries.set(key, saved.recovery);
    return [[key, saved.draft]];
  }));
}

function readErrands(computerId: string | null): AppState["errands"] {
  const saved = draftEntries(computerId && `yume.errands.${computerId}`);
  return Object.fromEntries(saved.flatMap(([key, list]) => Array.isArray(list) ? [[key, list.filter(isErrand)]] : []));
}

export function saveErrands(errands: AppState["errands"]) {
  if (state.computerId) writeJson(`yume.errands.${state.computerId}`, errands);
  set({ errands });
}

/** Whether the reply came directly or by receipt, follow the same turn once. */
export function recordErrand(key: string, { bakuId, turnIds }: Errand, turnId: string) {
  const others = (state.errands[key] ?? []).filter((e) => e.bakuId !== bakuId);
  saveErrands({ ...state.errands, [key]: [...others, { bakuId, turnIds: [...turnIds, turnId] }] });
}

function readPeriod(): UsagePeriod {
  const saved = readJson<unknown>("yume.usagePeriod", "30d");
  return PERIODS.find((p) => p === saved) ?? "30d";
}

/** Panels as saved; before 0.2.3 the Git panel had its own flag, it now opens the tools panel. */
function readPanels(): AppState["panels"] {
  const saved = readJson<{ tools?: unknown; git?: unknown; terminal?: unknown }>("yume.panels", {});
  return { tools: (saved.tools ?? saved.git) === true, terminal: saved.terminal === true };
}

function readTool(): Tool {
  const saved = readJson<unknown>("yume.tool", null);
  if (TOOLS.includes(saved as Tool)) return saved as Tool;
  // Someone who had the Git panel open finds it again.
  return readJson<{ git?: unknown }>("yume.panels", {}).git === true ? "git" : "overview";
}

export function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage unavailable: setting not remembered
  }
}

let state: AppState = initial;
const listeners = new Set<() => void>();
let client: DaemonClient | null = null;
const subscriptions = new Map<string, { pending: Promise<RpcResult<"threads.subscribe">>; messagesReady: boolean }>();

export function set(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
  state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
  // Leaving the Changes tool or its thread ends the visit, even if the user later returns.
  if (state.gitHistoryThreadId && (state.gitHistoryThreadId !== state.activeThreadId || state.tool !== "git" || !state.panels.tools)) {
    state.gitHistoryThreadId = null;
    state.gitHistoryCommit = null;
  }
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

export function useApp<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state));
}

export const getState = () => state;

/**
 * Whether Yume's service runs on this computer: only then can it open a window, a file or a folder the
 * user sees. One reached through an SSH tunnel also answers on 127.0.0.1, but its mode is "remote".
 */
export const isHere = (s: Pick<AppState, "daemon" | "target">) => s.daemon?.mode === "local" && isLoopback(s.target?.url ?? "");
export const useHere = () => useApp(isHere);

function rpc() {
  if (!client) throw new Error(getT().connection.notConnected);
  return client;
}

export function rememberStarResponse() {
  stopAsking(preferences);
}

export function neverAskForStar() {
  rememberStarResponse();
  set({ starInvite: false });
}

export async function githubStar(action: "check" | "star") {
  return isHere(state) && call("github.yumeStar", { action }, 6500);
}

/** Count one submission even when a comparison sends it to several agents. */
export function promptAccepted() {
  if (!recordPrompt(preferences, APP_VERSION)) return;
  const { connection } = state;
  void githubStar("check").catch(() => false).then((starred) => {
    if (state.connection !== connection) return;
    if (starred) neverAskForStar();
    else set({ starInvite: true });
  });
}

function requireClient(source: DaemonClient) {
  if (client !== source) throw new Error(getT().connection.disconnected);
}

/** Do not apply a reply or continue a sequence of actions on a different computer. */
export async function call<M extends RpcMethod>(method: M, params: RpcParams<M>, timeoutMs?: number): Promise<RpcResult<M>> {
  const source = rpc();
  const result = await source.call(method, params, timeoutMs);
  requireClient(source);
  return result;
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

let connectionAttempt = 0;
let cancelConnection: (() => void) | undefined;

/** A new choice of computer supersedes both address lookup and an unfinished connection. */
function beginConnection() {
  cancelConnection?.();
  return ++connectionAttempt;
}

export async function boot() {
  const attempt = beginConnection();
  set({ boot: "resolving", connectError: null });
  // Decided before the daemon answers: the notes show even on the connect screen.
  announceReleases(null);
  const target = await resolveConnection();
  if (attempt !== connectionAttempt) return;
  if (!target) {
    migrateComputerStorage(null);
    set({ boot: "no-daemon" });
    return;
  }
  const error = await tryConnection(target, false, true);
  // A saved address that no longer answers, or a rejected token: the connect screen says why.
  if (error && attempt === connectionAttempt) set({ boot: "no-daemon", target, connectError: error });
}

/** Looks again for a service that did not answer, without leaving the connect screen: the app opens as soon as it does. */
export async function lookAgain() {
  if (cancelConnection || state.boot !== "no-daemon") return;
  const attempt = connectionAttempt;
  const target = await resolveConnection(false);
  if (target && attempt === connectionAttempt && state.boot === "no-daemon") await connectTo(target);
}

/** How long a first connection may take before it counts as unreachable. */
const CONNECT_TIMEOUT = 10_000;

/**
 * Connects to a Yume service and resolves once it accepts (null) or first refuses (the reason:
 * token rejected, unreachable, incompatible). The app switches over only on success, so a wrong
 * address or token never leaves an empty app. `remember` saves it for the next launches.
 */
export function connectTo(target: ConnectionTarget, remember = false): Promise<string | null> {
  beginConnection();
  return tryConnection(target, remember);
}

function tryConnection(target: ConnectionTarget, remember: boolean, startup = false): Promise<string | null> {
  const next = new DaemonClient(target);
  // Resolve the identity during the handshake. Nothing is exposed until the computer answers.
  const identity = computerIdFor(target).catch(() => null);
  if (startup) void identity.then(migrateComputerStorage);
  // The first connection is the app's right away (calls made meanwhile fail softly); a switch
  // keeps the current one until the new one is accepted.
  if (!client) client = next;
  return new Promise((resolve) => {
    let done = false;
    const settle = (error: string | null, computerId: string | null = null) => {
      if (done) return;
      done = true;
      cancelConnection = undefined;
      off();
      clearTimeout(timer);
      if (error) {
        next.close();
        if (client === next) client = null;
      } else adopt(next, target, remember, computerId);
      resolve(error);
    };
    const off = next.onStatus((status) => {
      if (status.state === "open") void identity.then((id) => settle(null, id));
      else if (status.state === "closed") settle(status.reason);
    });
    const timer = setTimeout(() => settle(getT().connection.unreachable), CONNECT_TIMEOUT);
    cancelConnection = () => settle(getT().connection.disconnected);
    next.connect();
  });
}

const MAX_CACHED_THREADS = 16;
const threadLru = new Map<string, symbol>();

/** Moving the entry to the end also invalidates older reads, even after eviction and reopening. */
function touchThread(threadId: string) {
  const read = Symbol();
  threadLru.delete(threadId);
  threadLru.set(threadId, read);
  return read;
}

/** Callers opening the same thread together wait for the same subscription. */
function followThread(c: DaemonClient, threadId: string) {
  const known = subscriptions.get(threadId);
  if (known) return known;
  const pending = c.call("threads.subscribe", { threadId });
  const subscription = { pending, messagesReady: false };
  subscriptions.set(threadId, subscription);
  pending.catch(() => {
    if (subscriptions.get(threadId) === subscription) subscriptions.delete(threadId);
  });
  return subscription;
}

function releaseThread(threadId: string) {
  threadLru.delete(threadId);
  gitReads.delete(threadId);
  if (subscriptions.delete(threadId)) client?.call("threads.unsubscribe", { threadId }).catch(() => {});
}

function omitKeys<T>(record: Record<string, T>, ids: ReadonlySet<string>): Record<string, T> {
  if (!ids.size) return record;
  let hasMatch = false;
  for (const id of ids) {
    if (Object.prototype.hasOwnProperty.call(record, id)) {
      hasMatch = true;
      break;
    }
  }
  if (!hasMatch) return record;
  const next: Record<string, T> = {};
  for (const [key, value] of Object.entries(record)) {
    if (!ids.has(key)) next[key] = value;
  }
  return next;
}

function evictInactiveThreads() {
  if (threadLru.size <= MAX_CACHED_THREADS) return;
  const pinned = new Set<string>();
  if (state.activeThreadId) pinned.add(state.activeThreadId);
  if (state.activeComparisonId) {
    const cmp = state.comparisons.find((c) => c.id === state.activeComparisonId);
    if (cmp) for (const id of cmp.threadIds) pinned.add(id);
  }
  for (const t of state.threads) {
    if (t.status === "running" || t.status === "compacting" || t.bakuId) pinned.add(t.id);
  }
  for (const a of state.approvals) pinned.add(a.threadId);
  for (const [id, phase] of Object.entries(state.sending)) {
    if (phase) pinned.add(id);
  }

  const toEvict = new Set<string>();
  let remaining = threadLru.size;
  for (const id of threadLru.keys()) {
    if (remaining <= MAX_CACHED_THREADS) break;
    if (pinned.has(id)) continue;
    toEvict.add(id);
    remaining--;
  }
  if (!toEvict.size) return;

  for (const id of toEvict) releaseThread(id);
  set((s) => ({
    suggestions: omitKeys(s.suggestions, toEvict),
    messages: omitKeys(s.messages, toEvict),
    git: omitKeys(s.git, toEvict),
    gitErrors: omitKeys(s.gitErrors, toEvict),
    diffFile: omitKeys(s.diffFile, toEvict),
    loadErrors: omitKeys(s.loadErrors, toEvict),
    turnErrors: omitKeys(s.turnErrors, toEvict),
    lastUsage: omitKeys(s.lastUsage, toEvict),
  }));
}

/** Makes an accepted client the app's connection; data of another computer is dropped. */
function adopt(next: DaemonClient, target: ConnectionTarget, remember: boolean, computerId: string | null) {
  if (remember) saveConnection(target);
  const switching = state.target !== null && (state.target.url !== target.url || state.target.token !== target.token);
  const previous = client;
  client = next;
  if (previous !== next) previous?.close();
  subscriptions.clear();
  if (switching) {
    threadLru.clear();
    gitReads.clear();
    reopen = null;
    draftTouched = picking = false;
  }
  // Listeners of a replaced client stay quiet: its last "closed" must not reach the new state.
  next.onStatus((connection) => {
    if (client !== next) return;
    set(connection.state === "open" ? { connection, daemon: connection.daemon } : { connection });
    if (connection.state === "open") startedAgain = false;
    // Not at the first tries: it may be coming back by itself.
    else if (connection.state === "closed" && (connection.retryInMs ?? 0) >= 2000) void startAgain();
  });
  next.onEvent((e) => {
    if (client === next) onEvent(e);
  });
  const reload = () => {
    if (client !== next) return;
    for (const [key, pending] of computerDrafts.unanswered) {
      if (!state.sending[key]) void checkSend(key, pending);
    }
    // Lost on the way: the app opens all the same, and the next connection loads again.
    const connection = state.connection;
    loadAll(state.boot !== "ready").catch(() => {
      if (client === next && (state.connection === connection || state.connection.state !== "open")) set({ boot: "ready" });
    });
  };
  next.onOpen(reload);
  const connection = next.status;
  set({
    ...(switching
      ? {
          providers: [],
          projects: [],
          threads: [],
          suggestions: {},
          messages: {},
          queues: {},
          approvals: [],
          laterApprovals: [],
          lastUsage: {},
          turnErrors: {},
          loadErrors: {},
          activeProjectId: null,
          activeThreadId: null,
          draft: initial.draft,
          phoneList: true,
          projectPicker: null,
          projectGit: {},
          fileToShow: null,
          pageToShow: null,
          jump: null,
          sentTo: null,
          viewer: null,
          den: false,
          comparisons: [],
          activeComparisonId: null,
          lineup: null,
          worktreesLeft: [],
          justArchived: null,
          git: {},
          gitErrors: {},
          diffFile: {},
          mcpServers: [],
          mcpTools: {},
          settings: null,
          usage: null,
          usageReport: null,
          usageReportError: null,
        }
      : {}),
    ...switchDrafts(computerId && `yume.drafts.${computerId}`),
    computerId,
    errands: readErrands(computerId),
    pinnedThreads: computerId ? readIds(`yume.pinned.${computerId}`) : [],
    foldedThreads: computerId ? readIds(`yume.folded.${computerId}`) : [],
    unread: computerId ? readIds(`yume.unread.${computerId}`) : [],
    stash: null,
    target,
    boot: switching || state.boot !== "ready" ? "resolving" : "ready",
    connectError: null,
    connectOpen: false,
    connection,
    ...(connection.state === "open" ? { daemon: connection.daemon } : {}),
  });
  // The initial hello has already finished. Later ones use the listener above.
  reload();
  void openStash(target).then((stash) => {
    if (client === next) set({ stash });
  }, () => {});
}

/** Started again, and not heard of since: a service that cannot run is not started over and over. */
let startedAgain = false;

/** Starts this computer's service when it stopped under the desktop app: nothing else would. */
async function startAgain() {
  // An update stops it on purpose.
  if (startedAgain || !isTauri() || loadSavedConnection() || getUpdateState().kind === "installing") return;
  startedAgain = true;
  if (await resolveConnection()) client?.wake();
}

/** Back to this computer's own Yume service: the saved remote address is forgotten. */
export function connectLocal() {
  saveConnection(null);
  void boot();
}

/** Retries at once, or drops a connection that no longer answers: a phone is back on the app. */
export function wakeConnection() {
  client?.wake();
}

/** Finds out by itself that the computer fell asleep or left the network. */
export function checkConnection() {
  client?.check();
}

/** What the thread on screen was opened from, when it was not the list. */
let reopen: (() => void) | null = null;

/** Goes back on a phone: to what the thread was opened from, else to the list of threads, with nothing else on screen. */
export function goBack() {
  if (reopen) reopen();
  else set({ phoneList: true, activeThreadId: null, activeComparisonId: null, den: false });
  reopen = null;
}

/** Shows or hides the "Connect to another computer" dialog. */
export function openConnect(open = true) {
  if (!open && state.connectOpen) cancelConnection?.();
  set({ connectOpen: open });
}

/** The user picked an agent or a mode for the next thread: settings no longer override it. */
let draftTouched = false;
/** The next thread took its agent while some were still being checked: it is picked again once they are known. */
let picking = false;

/** Settles once the agents are detected, and the draft has the right one. */
let agentsKnown: Promise<void> = Promise.resolve();
let providerRequest = 0;

/** Before 0.5 a daemon cannot compare agents, nor tell which requests wait. */
export const isOldDaemon = (s: AppState) => s.daemon !== null && compareVersions(s.daemon.version, "0.5.0") < 0;

const APPROVALS_MS = 3000;
let approvalsTimer: ReturnType<typeof setInterval> | undefined;
let approvalRead: { changed: Set<string>; answered: Set<string> } | null = null;

function approvalState(approvals: PendingApproval[]) {
  const laterApprovals = state.laterApprovals.filter((id) => approvals.some((a) => a.requestId === id));
  return { approvals: approvals.sort((a, b) => a.createdAt - b.createdAt), laterApprovals };
}

/** Changes while reconnecting replace only their own thread in the list, even when it became empty. */
async function loadApprovals(c: DaemonClient) {
  const { connection } = state;
  const read = { changed: new Set<string>(), answered: new Set<string>() };
  approvalRead = read;
  const list = await c.call("approvals.list", {}).catch(() => null);
  if (approvalRead !== read) return;
  approvalRead = null;
  if (!list || state.connection !== connection) return;
  const latest = state.approvals.filter((a) => read.changed.has(a.threadId));
  const waiting = list.filter((a) => !read.changed.has(a.threadId) && !read.answered.has(a.requestId));
  set(approvalState([...waiting, ...latest]));
}

/** Asks an old daemon for the requests that wait, as long as an agent may have one. */
async function readApprovals(c: DaemonClient) {
  if (client !== c || (!state.approvals.length && !state.threads.some((t) => t.status === "running"))) return;
  const { connection, approvals: before } = state;
  const now = await c.call("approvals.list", {}).catch(() => null);
  if (!now || state.connection !== connection || state.approvals !== before) return;
  const idsOf = (list: PendingApproval[], threadId: string) => list.flatMap((a) => (a.threadId === threadId ? [a.requestId] : [])).join();
  for (const threadId of new Set([...before, ...now].map((a) => a.threadId))) {
    if (idsOf(before, threadId) !== idsOf(now, threadId)) onEvent({ type: "thread.approvals", threadId, approvals: now.filter((a) => a.threadId === threadId) });
  }
}

/**
 * Reads everything on each connection. The first one opens the app on the latest thread; the next
 * ones leave the view where it is. Each answer goes in as it comes: the threads do not wait for the
 * agents to be detected, and an event is never overwritten by an older list.
 */
async function loadAll(first: boolean) {
  const c = rpc();
  // The same client can reopen on a new socket before its previous reads settle.
  const { connection, settings: previousSettings } = state;
  const current = () => state.connection === connection;
  // Apart from the rest, to be in place before the first change the daemon announces.
  void loadApprovals(c);
  clearInterval(approvalsTimer);
  if (isOldDaemon(state)) approvalsTimer = setInterval(() => void readApprovals(c), APPROVALS_MS);
  subscriptions.clear();
  usageReads.clear();
  if (state.usageBusy.length) set({ usageBusy: [] });
  // These optional lists can fail independently of the thread list.
  void c.call("mcp.list", {}).then((mcpServers) => {
    if (current()) set({ mcpServers });
  }, () => {});
  const settings = c.call("settings.get", {}).then((settings) => {
    if (current() && state.settings === previousSettings) set({ settings });
  }, () => {});
  const request = ++providerRequest;
  const agents = c.call("providers.list", {}).then((providers) => {
    if (current() && request === providerRequest) set({ providers });
  }, () => {});
  agentsKnown = Promise.all([settings, agents]).then(() => {
    if (!current()) return;
    picking = state.providers.some((p) => p.availability.state === "checking");
    set((s) => ({ draft: loadedDraft(s) }));
  });
  // Keep the last known rows for a failed list. The open thread still needs its subscription back.
  await Promise.allSettled([
    settings,
    c.call("projects.list", {}).then((projects) => current() && set({ projects })),
    c.call("threads.list", { includeArchived: true }).then((threads) => {
      if (!current()) return;
      markFinished(threads);
      set({ threads, suggestions: {} });
    }),
    // An older daemon has no comparisons.
    c.call("compare.list", {}).then((comparisons) => current() && set({ comparisons })),
  ]);
  if (current()) await openAfterLoad(first);
}

function openAfterLoad(first: boolean): Promise<void> | undefined {
  const { projects, threads, comparisons } = state;
  announceReleases(projects.length > 0 || threads.length > 0);
  const known = (id: string) => id === NO_PROJECT || projects.some((p) => p.id === id);
  const open = threads.find((t) => t.id === state.activeThreadId) ?? (first && !isPhone() ? threads.find((t) => !t.archivedAt && !t.bakuId) : undefined);
  const activeProjectId = state.activeProjectId && known(state.activeProjectId) ? state.activeProjectId : projects.find((p) => !p.scratch)?.id ?? NO_PROJECT;
  // The latest thread is one of several contenders: back to the comparison they belong to.
  const comparison = comparisons.find((c) => c.id === state.activeComparisonId || (!state.activeThreadId && open && c.threadIds.includes(open.id)));
  set({ boot: "ready", activeProjectId, activeThreadId: comparison ? null : (open?.id ?? null), activeComparisonId: comparison?.id ?? null });
  return comparison ? selectComparison(comparison.id) : open && selectThread(open.id);
}

/** What the user picked for the next thread, else the defaults of the settings. */
function loadedDraft({ draft, providers, settings }: AppState): Draft {
  if (draftTouched && canRun(providers, draft.providerId)) return draft;
  return {
    ...draft,
    ...pickDefault(providers, settings),
    mode: draftTouched ? draft.mode : settings?.defaultMode ?? draft.mode,
    effort: draftTouched ? draft.effort : settings?.defaultEffort ?? null,
  };
}

/** An agent still being checked keeps its place: it may well be ready. */
const canRun = (providers: ProviderInfo[], id: string) =>
  providers.some((p) => p.id === id && ["ready", "checking"].includes(p.availability.state) && p.enabled !== false);

/** Agent of a new thread: the default one of the settings, else the first ready and enabled agent. */
function pickDefault(providers: ProviderInfo[], settings: Settings | null): Selection {
  const usable = ["ready", "checking"].flatMap((state) => providers.filter((x) => x.availability.state === state));
  const enabled = usable.filter((x) => x.enabled !== false);
  const p =
    enabled.find((x) => isPhone() && x.id === settings?.mobileModel?.providerId) ??
    enabled.find((x) => x.id === settings?.defaultProviderId) ??
    enabled.find((x) => x.id !== "mock") ??
    enabled[0] ??
    usable.find((x) => x.id !== "mock") ??
    usable[0];
  if (isPhone() && settings?.mobileModel && p?.id === settings.mobileModel.providerId) return { ...settings.mobileModel };
  const preferred = settings && p?.id === settings.defaultProviderId ? settings.defaultModelId : null;
  return { providerId: p?.id ?? "claude-code", model: preferred ?? p?.defaultModel ?? null };
}

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */

function onEvent(e: DaemonEvent) {
  for (const fn of eventListeners) fn(e);
  // A turn ended or an approval waits while Yume is in the background: a desktop notification.
  const attention = attentionFor(e, state, getT());
  if (attention) notifyAttention(attention, showThread);
  switch (e.type) {
    case "project.updated":
      set((s) => ({ projects: upsert(s.projects, e.project).sort((a, b) => b.updatedAt - a.updatedAt) }));
      return;
    case "project.deleted":
      forgetProject(e.projectId);
      return;
    case "reply.suggested":
      set((s) => ({ suggestions: { ...s.suggestions, [e.threadId]: { messageId: e.messageId, text: e.text } } }));
      return;
    case "thread.updated":
      markFinished([e.thread]);
      set((s) => ({ threads: upsert(s.threads, e.thread).sort((a, b) => b.updatedAt - a.updatedAt), ...dropPreviousSuggestion(s, e.thread) }));
      return;
    case "thread.deleted": {
      const gone = new Set([e.threadId]);
      releaseThread(e.threadId);
      approvalRead?.changed.add(e.threadId);
      computerDrafts.unanswered.delete(e.threadId);
      computerDrafts.cache.remove(e.threadId);
      discardDraft(e.threadId);
      dropFolds(gone);
      set((s) => ({
        threads: s.threads.filter((t) => t.id !== e.threadId),
        ...approvalState(s.approvals.filter((a) => a.threadId !== e.threadId)),
        activeThreadId: s.activeThreadId === e.threadId ? null : s.activeThreadId,
        suggestions: omitKeys(s.suggestions, gone),
        messages: omitKeys(s.messages, gone),
        queues: omitKeys(s.queues, gone),
        lastUsage: omitKeys(s.lastUsage, gone),
        turnErrors: omitKeys(s.turnErrors, gone),
        loadErrors: omitKeys(s.loadErrors, gone),
        git: omitKeys(s.git, gone),
        gitErrors: omitKeys(s.gitErrors, gone),
        diffFile: omitKeys(s.diffFile, gone),
        sending: omitKeys(s.sending, gone),
        sendErrors: omitKeys(s.sendErrors, gone),
      }));
      return;
    }
    case "compare.updated":
      set((s) => ({ comparisons: upsert(s.comparisons, e.comparison) }));
      return;
    case "compare.deleted": {
      const open = state.activeComparisonId === e.comparisonId;
      computerDrafts.cache.remove(e.comparisonId);
      discardDraft(e.comparisonId);
      set((s) => ({ comparisons: s.comparisons.filter((c) => c.id !== e.comparisonId), ...(open ? { activeComparisonId: null } : {}) }));
      if (open && state.threads.some((t) => t.id === e.leftThreadId)) void selectThread(e.leftThreadId);
      return;
    }
    case "thread.queue":
      set((s) => ({ queues: { ...s.queues, [e.threadId]: e.queue.length ? e.queue : undefined } }));
      return;
    case "thread.approvals":
      approvalRead?.changed.add(e.threadId);
      set(approvalState(state.approvals.filter((a) => a.threadId !== e.threadId).concat(e.approvals)));
      return;
    case "turn.started":
      set((s) => ({ suggestions: { ...s.suggestions, [e.threadId]: undefined }, turnErrors: { ...s.turnErrors, [e.threadId]: undefined } }));
      return;
    case "turn.completed":
      set((s) => ({ lastUsage: { ...s.lastUsage, [e.threadId]: e.usage } }));
      if (state.screen === "usage") {
        void loadUsageReport();
        void loadUsage({ silent: true });
      }
      return;
    case "turn.failed":
      set((s) => ({ turnErrors: { ...s.turnErrors, [e.threadId]: e.error } }));
      return;
    case "message.delta":
    case "message.part":
      written.add(e);
      return;
    case "message.created":
    case "message.completed":
    case "messages.removed":
      written.flush();
      applyToMessages([e]);
      return;
    case "settings.updated":
      set({ settings: e.settings, ...(e.settings.replySuggestions === false ? { suggestions: {} } : {}) });
      // Enabled agents changed: reload the list (the `enabled` flags).
      void refreshProviders().catch(() => {});
      return;
    case "providers.changed":
      void refreshProviders().catch(() => {});
      return;
    case "mcp.updated":
      // Connected again, it may offer other tools: its card reads them when it is open.
      set((s) => ({ mcpServers: upsert(s.mcpServers, e.server), mcpTools: { ...s.mcpTools, [e.server.id]: undefined } }));
      return;
    case "git.changed":
      if (e.threadId === state.activeThreadId) scheduleGitRefresh(e.threadId);
      return;
    default:
      return;
  }
}

type MessageEvent = Extract<DaemonEvent, { type: `message.${string}` | "messages.removed" }>;

function applyToMessages(events: MessageEvent[]) {
  set((s) => {
    const messages = { ...s.messages };
    for (const e of events) {
      const threadId = e.type === "message.created" ? e.message.threadId : e.threadId;
      // After reconnect, part indexes can skip parts missing from the cache.
      // The first history response includes all events up to that response.
      if (!subscriptions.get(threadId)?.messagesReady) continue;
      const current = messages[threadId];
      if (current) messages[threadId] = applyMessageEvent(current, e);
    }
    return { messages };
  });
}

/** What the agents write. Each update goes through the whole reply: one of thousands of blocks or a long text part gets throttled, the others every word. */
const written = inBatches<MessageEvent & { type: "message.delta" | "message.part" }>((events) => {
  applyToMessages(events);
  let maxBlocks = 0;
  let maxTextLen = 0;
  for (const e of events) {
    const msg = state.messages[e.threadId]?.find((m) => m.id === e.messageId);
    if (!msg) continue;
    if (msg.parts.length > maxBlocks) maxBlocks = msg.parts.length;
    const part = msg.parts[e.partIndex];
    if (part && part.kind === "text" && part.text.length > maxTextLen) maxTextLen = part.text.length;
  }
  const partDelay = maxBlocks / 40;
  const textDelay = maxTextLen > 2000 ? Math.min(maxTextLen / 250, 60) : 0;
  return Math.min(Math.max(partDelay, textDelay), 150);
});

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

/** Runs an action nobody waits for (menu entries, pickers, Stop): its failure shows as a notice. */
export function attempt(work: Promise<unknown>) {
  work.catch((err: unknown) => showNotice(err instanceof Error ? err.message : String(err)));
}

export function showNotice(text: string, stays = false) {
  set({ notice: { text, stays } });
}

export function dismissNotice() {
  set({ notice: null });
}

function setUnread(threadIds: string[]) {
  const unread = prunePins(threadIds, state.threads.map((t) => t.id));
  if (state.computerId) preferences.setItem(`yume.unread.${state.computerId}`, JSON.stringify(unread));
  set({ unread });
}

/** `now`: threads as the daemon just told them. */
function markFinished(now: Thread[]) {
  const onScreen = state.comparisons.find((c) => c.id === state.activeComparisonId)?.threadIds ?? [state.activeThreadId];
  const finished = finishedSince(state.threads, now).filter((id) => !onScreen.includes(id) && !state.unread.includes(id));
  if (finished.length) setUnread([...state.unread, ...finished]);
}

function markRead(threadIds: string[]) {
  if (state.unread.some((id) => threadIds.includes(id))) setUnread(state.unread.filter((id) => !threadIds.includes(id)));
}

/** Shows the Bakus. */
export function openDen() {
  reopen = null;
  set({ den: true, activeThreadId: null, activeComparisonId: null, phoneList: false });
}

const ofBaku = (threadId: string) => Boolean(state.threads.find((t) => t.id === threadId)?.bakuId);

export async function selectThread(threadId: string) {
  const { den, activeComparisonId, activeThreadId } = state;
  if (den) reopen = openDen;
  else if (activeComparisonId) reopen = () => void selectComparison(activeComparisonId);
  else if (activeThreadId !== threadId) reopen = activeThreadId ? () => void selectThread(activeThreadId) : null;
  const thread = state.threads.find((t) => t.id === threadId);
  // The conversation of a Baku has no place in the sidebar, nor a project of its own.
  const listed = thread && !thread.bakuId;
  set({ reviewThreadId: null, activeThreadId: threadId, activeComparisonId: null, den: false, phoneList: false, ...(listed ? { activeProjectId: thread.projectId } : {}) });
  markRead([threadId]);
  unfoldTo(threadId);
  await loadThread(threadId);
}

/** Opens a thread in front of whatever covers it: the user comes from a notification. */
export function showThread(threadId: string) {
  set({ screen: null, settingsPane: null, mcpOpen: false, viewer: null });
  void selectThread(threadId);
}

/** Opens a comparison in place of a thread, and follows all its contenders. */
export async function selectComparison(comparisonId: string) {
  const comparison = state.comparisons.find((c) => c.id === comparisonId);
  if (!comparison) return;
  reopen = null;
  set({ activeComparisonId: comparisonId, activeThreadId: null, den: false, phoneList: false, activeProjectId: comparison.projectId });
  markRead(comparison.threadIds);
  await Promise.all(comparison.threadIds.map(loadThread));
}

/** Loads a thread's messages and follows its events from now on. */
export async function loadThread(threadId: string) {
  const read = touchThread(threadId);
  const connection = state.connection;
  const current = () => state.connection === connection && threadLru.get(threadId) === read;
  const thread = state.threads.find((t) => t.id === threadId);
  if (state.loadErrors[threadId]) set((s) => ({ loadErrors: { ...s.loadErrors, [threadId]: undefined } }));
  // It went on while the connection was lost.
  if (thread?.status !== "error" && state.turnErrors[threadId]) set((s) => ({ turnErrors: { ...s.turnErrors, [threadId]: undefined } }));
  try {
    const c = rpc();
    const subscription = followThread(c, threadId);
    await subscription.pending;
    if (!current()) return;
    // With the tools closed too: their button counts the changes.
    if (threadId === state.activeThreadId) void refreshGit(threadId);
    // Each answer goes in as it comes: the events that follow it build on it.
    await Promise.all([
      c.call("threads.messages", { threadId }).then((messages) => {
        if (!current()) return;
        // These messages have it already.
        written.flush();
        subscription.messagesReady = true;
        set((s) => ({ messages: { ...s.messages, [threadId]: messages } }));
      }),
      c.call("threads.queue", { threadId }).then((queue) => {
        if (current()) set((s) => ({ queues: { ...s.queues, [threadId]: queue.length ? queue : undefined } }));
      }),
    ]);
    if (!current()) return;
    if (thread?.status === "error") {
      const { error } = await c.call("threads.failure", { threadId }).catch(() => ({ error: null }));
      const latest = state.threads.find((t) => t.id === threadId);
      if (error && current() && latest?.status === "error" && latest.updatedAt === thread.updatedAt) {
        set((s) => ({ turnErrors: { ...s.turnErrors, [threadId]: error } }));
      }
    }
  } catch (err) {
    if (!current()) return;
    // Shown in the thread view with Retry, instead of an empty thread.
    set((s) => ({ loadErrors: { ...s.loadErrors, [threadId]: err instanceof Error ? err.message : String(err) } }));
  }
  evictInactiveThreads();
}

/** Opens a thread at one of its messages. */
export async function openMessage({ threadId, messageId, match }: MessageJump) {
  const connection = state.connection;
  const loading = selectThread(threadId);
  // Selecting another result in this thread starts a new read, even when the thread ID stays the same.
  const read = threadLru.get(threadId);
  await loading;
  if (state.connection !== connection || state.activeThreadId !== threadId || threadLru.get(threadId) !== read) return;
  set({ jump: { threadId, messageId, match } });
}

export function endJump() {
  set({ jump: null });
}

export function startNewThread(projectId?: string) {
  set((s) => ({ activeThreadId: null, activeComparisonId: null, den: false, phoneList: false, projectPicker: null, activeProjectId: projectId ?? s.activeProjectId ?? NO_PROJECT }));
}

/** True when the active target is "no project" (the scratch folder). */
export function isNoProject(s: AppState = state): boolean {
  return s.activeProjectId === NO_PROJECT || Boolean(s.projects.find((p) => p.id === s.activeProjectId)?.scratch);
}

/** New thread without a project. */
export function startScratchThread() {
  set((s) => ({ activeThreadId: null, activeComparisonId: null, den: false, phoneList: false, projectPicker: null, activeProjectId: NO_PROJECT, draft: { ...s.draft, workspace: "root" } }));
}

/** Target project of the next thread (the Welcome picker): stays on the new thread screen. */
export function selectProject(projectId: string) {
  if (projectId === NO_PROJECT || state.projects.find((p) => p.id === projectId)?.scratch) {
    startScratchThread();
    return;
  }
  startNewThread(projectId);
}

/** Shows the project picker of the home screen, to choose, rename or remove one, or right on the form to add one. */
export function openProjectPicker(show: "list" | "add") {
  startNewThread();
  set({ projectPicker: show });
}

export function closeProjectPicker() {
  set({ projectPicker: null });
}

/** Pins a thread on top of the sidebar, or unpins it; remembered on this computer. */
export function togglePin(threadId: string, on?: boolean) {
  const pinnedThreads = prunePins(toggleId(state.pinnedThreads, threadId, on), state.threads.map((t) => t.id).concat(threadId));
  if (state.computerId) preferences.setItem(`yume.pinned.${state.computerId}`, JSON.stringify(pinnedThreads));
  set({ pinnedThreads });
}

/** A fold whose thread is not in the list stays: the list may be missing or partial. Only a deleted thread loses its fold. */
function setFolded(foldedThreads: string[]) {
  if (state.computerId) preferences.setItem(`yume.folded.${state.computerId}`, JSON.stringify(foldedThreads));
  set({ foldedThreads });
}

function dropFolds(threadIds: ReadonlySet<string>) {
  if (state.foldedThreads.some((id) => threadIds.has(id))) setFolded(state.foldedThreads.filter((id) => !threadIds.has(id)));
}

/** Folds the sub-agents of a thread away in the sidebar, or shows them again; remembered on this computer. */
export function toggleFold(threadId: string, on?: boolean) {
  setFolded(toggleId(state.foldedThreads, threadId, on));
}

/** A sub-agent opened from the search or a notification shows in the sidebar too. */
function unfoldTo(threadId: string) {
  if (state.foldedThreads.length) dropFolds(new Set(ancestorsOf(state.threads, threadId)));
}

export async function createProject(name: string, path: string) {
  const project = await call("projects.create", { name, path });
  set((s) => ({ projects: upsert(s.projects, project), activeProjectId: project.id, activeThreadId: null, activeComparisonId: null, den: false }));
  return project;
}

export async function renameProject(projectId: string, name: string) {
  const project = await call("projects.update", { projectId, name });
  set((s) => ({ projects: upsert(s.projects, project) }));
}

export async function setUpProject(projectId: string, setup: ProjectSetup) {
  const project = await call("projects.update", { projectId, setup });
  set((s) => ({ projects: upsert(s.projects, project) }));
}

/** Forgets the project in Yume (database only): its folder and files stay on disk. */
export async function removeProject(projectId: string) {
  await call("projects.delete", { projectId }, 60_000);
  forgetProject(projectId);
}

function forgetProject(projectId: string) {
  const gone = new Set(state.threads.filter((t) => t.projectId === projectId).map((t) => t.id));
  const goneProjects = new Set([projectId]);
  dropFolds(gone);
  for (const id of gone) {
    releaseThread(id);
    approvalRead?.changed.add(id);
    computerDrafts.unanswered.delete(id);
  }
  const removedDrafts = new Set([...gone, ...state.comparisons.filter((c) => c.projectId === projectId).map((c) => c.id)]);
  for (const key of removedDrafts) {
    computerDrafts.cache.remove(key);
    computerDrafts.recoveries.delete(key);
    state.fileReads[key]?.pending?.cancel();
    state.drafts[key]?.files.forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl));
  }
  set((s) => {
    const projects = s.projects.filter((p) => p.id !== projectId);
    return {
      projects,
      threads: s.threads.filter((t) => !gone.has(t.id)),
      ...approvalState(s.approvals.filter((a) => !gone.has(a.threadId))),
      activeThreadId: s.activeThreadId && gone.has(s.activeThreadId) ? null : s.activeThreadId,
      comparisons: s.comparisons.filter((c) => c.projectId !== projectId),
      activeComparisonId: s.comparisons.some((c) => c.id === s.activeComparisonId && c.projectId === projectId) ? null : s.activeComparisonId,
      activeProjectId: s.activeProjectId === projectId ? (projects.find((p) => !p.scratch)?.id ?? NO_PROJECT) : s.activeProjectId,
      suggestions: omitKeys(s.suggestions, gone),
      messages: omitKeys(s.messages, gone),
      queues: omitKeys(s.queues, gone),
      lastUsage: omitKeys(s.lastUsage, gone),
      turnErrors: omitKeys(s.turnErrors, gone),
      loadErrors: omitKeys(s.loadErrors, gone),
      git: omitKeys(s.git, gone),
      gitErrors: omitKeys(s.gitErrors, gone),
      diffFile: omitKeys(s.diffFile, gone),
      sending: omitKeys(s.sending, removedDrafts),
      sendErrors: omitKeys(s.sendErrors, removedDrafts),
      fileReads: omitKeys(s.fileReads, removedDrafts),
      drafts: omitKeys(s.drafts, removedDrafts),
      projectGit: omitKeys(s.projectGit, goneProjects),
    };
  });
  if (removedDrafts.size) saveDrafts(removedDrafts);
}

export async function setSelection(sel: Selection) {
  const threadId = state.activeThreadId;
  if (!threadId) {
    draftTouched = true;
    set((s) => ({ draft: { ...s.draft, ...sel } }));
    return;
  }
  const thread = await call("threads.update", { threadId, providerId: sel.providerId, model: sel.model });
  set((s) => ({ threads: upsert(s.threads, thread), ...dropPreviousSuggestion(s, thread), ...(thread.bakuId ? {} : { draft: { ...s.draft, ...sel } }) }));
}

export async function setMode(mode: ExecutionMode) {
  const threadId = state.activeThreadId;
  set((s) => ({ draft: { ...s.draft, mode } }));
  if (!threadId) {
    draftTouched = true;
    return;
  }
  const thread = await call("threads.update", { threadId, mode });
  set((s) => ({ threads: upsert(s.threads, thread) }));
}

export async function setEffort(effort: string | null) {
  const threadId = state.activeThreadId;
  if (!threadId || !ofBaku(threadId)) set((s) => ({ draft: { ...s.draft, effort } }));
  if (!threadId) {
    draftTouched = true;
    return;
  }
  const thread = await call("threads.update", { threadId, effort });
  set((s) => ({ threads: upsert(s.threads, thread) }));
}

/** Model entry of a selection (the default one when none is set), as the daemon resolves it. */
export function selectedModel(providers: ProviderInfo[], sel: Selection): ModelOption | undefined {
  const p = providers.find((x) => x.id === sel.providerId);
  if (!p) return undefined;
  if (sel.model) return findModel(p.models, sel.model);
  return p.models.find((m) => m.id === "") ?? findModel(p.models, p.defaultModel ?? "");
}

export function setWorkspace(workspace: Draft["workspace"]) {
  set((s) => ({ draft: { ...s.draft, workspace } }));
}

/** Makes the thread of a first send, and shows it unless the user went elsewhere meanwhile. */
async function createThread(text: string, onPhase: (phase: SendPhase) => void): Promise<string> {
  const source = rpc();
  const target = state.activeProjectId;
  const scratch = isNoProject();
  if (!scratch && !target) throw new Error(getT().project.pickFirst);
  const workspace = scratch ? "root" : state.draft.workspace;
  onPhase(workspace === "worktree" ? "worktree" : "starting");
  await agentsKnown;
  requireClient(source);
  const { providerId, model, mode, effort } = state.draft;
  const thread = await call(
    "threads.create",
    { projectId: scratch || !target ? undefined : target, providerId, model, mode, effort, workspace, worktreeTitle: workspace === "worktree" ? (titleFrom(text) ?? undefined) : undefined },
    150_000,
  );
  requireClient(source);
  const waiting = !state.activeThreadId && !state.activeComparisonId && !state.den && state.activeProjectId === target;
  set((s) => ({ threads: upsert(s.threads, thread), messages: { ...s.messages, [thread.id]: [] }, ...(waiting ? { activeThreadId: thread.id } : {}) }));
  touchThread(thread.id);
  // A newly created thread already has its complete, empty history.
  followThread(source, thread.id).messagesReady = true;
  evictInactiveThreads();
  return thread.id;
}

function sendAction(source: DaemonClient, threadId: string, action: SendAction, deliver: (requestId?: string) => Promise<RpcResult<"threads.send">>) {
  const { connection } = state;
  return computerDrafts.actions.send({ source, threadId, action, deliver, connection, connected: () => client === source && state.connection === connection });
}

/**
 * Sends a message. If a turn is already running, "auto" queues it (sent after the turn)
 * and "steer" stops the turn and restarts right away with this message.
 * `answerTo`: the interface it was sent with.
 */
export async function send(
  threadId: string,
  message: ComposerDraft & { answerTo?: string },
  delivery: "auto" | "steer" = "auto",
  action: SendAction = { key: message.answerTo ? `answer:${message.answerTo}` : "message" },
) {
  const source = rpc();
  const { connection } = state;
  const sent = await sendAction(source, threadId, action, (requestId) => sendMessage(source, threadId, message, delivery, requestId));
  requireClient(source);
  if (state.connection !== connection) throw new Error(getT().connection.disconnected);
  return sent;
}

/** Drafts can use an acknowledgement on their original computer after a switch. */
async function sendMessage(source: DaemonClient, threadId: string, { text, files, design, answerTo }: ComposerDraft & { answerTo?: string }, delivery: "auto" | "steer", requestId?: string) {
  const { connection } = state;
  const sent = await source.call(
    "threads.send",
    { threadId, text, design, answerTo, delivery, ...(requestId && { requestId }), attachments: files.map(({ name, mime, dataBase64 }) => ({ name, mime, dataBase64 })) },
    120_000,
  );
  // One that waits its turn leaves the reader where they are.
  if (client === source && state.connection === connection && (sent.status === "started" || delivery === "steer")) set({ sentTo: { threadId } });
  return sent;
}

/** Whether a merge stopped because both sides changed the same lines. */
export const isConflict = (error: string) => error.startsWith("Merge conflict in ");

/** The agent brings the base branch into its worktree and solves the conflict: the next merge goes through. */
export const askToSolve = (threadId: string, conflict: string, base: string) =>
  send(threadId, { text: getT().git.conflictRequest(conflict, base), files: [] }, "auto", { key: "merge-conflict" });

const retrying = new Map<string, { connection: ConnectionStatus; result: Promise<void> }>();

/** Retry the same message once, with its files. A competing turn must not leave a duplicate in the queue. */
export function resend(message: Message) {
  const { connection } = state;
  const key = JSON.stringify([message.threadId, message.id]);
  const pending = retrying.get(key);
  if (pending?.connection === connection) return pending.result;
  const source = rpc();
  const text = message.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join("\n");
  const design = message.parts.find((p) => p.kind === "design")?.of;
  const answerTo = message.parts.find((p) => p.kind === "answer")?.to;
  const action = { key: `retry:${message.id}`, intent: message.id };
  const result = sendAction(source, message.threadId, action, (requestId) => source.call(
    "threads.send",
    { threadId: message.threadId, text, design, answerTo, filesOf: message.id, delivery: "now", ...(requestId && { requestId }) },
    120_000,
  ))
    .then((sent) => {
      if (state.connection !== connection) return;
      promptAccepted();
      if (sent.status === "started") set({ sentTo: { threadId: message.threadId } });
    })
    .finally(() => {
      if (retrying.get(key)?.result === result) retrying.delete(key);
    });
  retrying.set(key, { connection, result });
  return result;
}

export type SendPhase = "worktree" | "starting" | "sending" | "recovering";
export interface DraftSubmission extends ComposerDraft {
  /** Register every destination before the first send can leave the window. */
  route: (threadIds: string[], errand?: Errand) => SendRoute | undefined;
}
export type DraftSender = (message: DraftSubmission, delivery: "auto" | "steer", onPhase: (phase: SendPhase) => void) => Promise<void>;

/** Draft key of the composer on screen: the open thread's or comparison's, else the next thread's. */
export const draftKeyOf = (s: AppState) => s.activeThreadId ?? s.activeComparisonId ?? NEW_DRAFT;

type DraftState = Pick<AppState, "drafts" | "fileReads" | "sending" | "sendErrors">;
interface ComputerDrafts {
  /** Form actions and retries have no saved composer. Their proofs stay in this window. */
  actions: ActionReceipts;
  cache: DraftCache;
  recoveries: Map<string, DraftRecovery>;
  /** While this computer is selected its drafts live in the app state. */
  away?: DraftState;
  /** One identity per submission, until the service confirms delivery or absence. */
  unanswered: Map<string, PendingSend>;
}

const draftsByComputer = new Map<string, ComputerDrafts>();
function newDrafts(storageKey: string | null): ComputerDrafts {
  return { cache: new DraftCache(storageKey), actions: new ActionReceipts(), unanswered: new Map(), recoveries: new Map() };
}
let computerDrafts = newDrafts(null);

function recoveryWarning(recovery: DraftRecovery) {
  const { recoveryUnconfirmed, reattach } = getT().composer;
  return [...recovery.sources.values()].includes(true) ? recoveryUnconfirmed + " " + reattach : recoveryUnconfirmed;
}

function switchDrafts(storageKey: string | null): Partial<DraftState> {
  let next = storageKey ? draftsByComputer.get(storageKey) : undefined;
  if (next === computerDrafts) return {};
  flushDrafts();
  const { drafts, sending, sendErrors } = state;
  const fileReads = { ...state.fileReads };
  for (const [key, read] of Object.entries(fileReads)) {
    if (!read?.pending) continue;
    read.pending.cancel();
    delete fileReads[key];
  }
  computerDrafts.away = { drafts, sending, sendErrors, fileReads };
  if (!next) {
    next = newDrafts(storageKey);
    if (storageKey) draftsByComputer.set(storageKey, next);
  }
  computerDrafts = next;
  const restored = next.away ?? {
    drafts: readDrafts(next),
    sendErrors: Object.fromEntries(Array.from(next.recoveries, ([key, record]) => [key, recoveryWarning(record)])),
    sending: {}, fileReads: {},
  };
  delete next.away;
  return restored;
}

/** A late reply can finish the original draft, even while another computer is on screen. */
function updateDrafts(owner: ComputerDrafts, patch: Partial<DraftState>) {
  if (owner.away) Object.assign(owner.away, patch);
  else set(patch);
}

function draftPhase(owner: ComputerDrafts, key: string, phase?: SendPhase) {
  updateDrafts(owner, { sending: { ...(owner.away ?? state).sending, [key]: phase } });
}

let savingDrafts: ReturnType<typeof setTimeout> | undefined;
const editedDrafts = new Set<string>();

/** What is typed outlives the app, once the typing pauses. Files are too heavy for that. */
function saveDrafts(keys: Iterable<string>) {
  for (const key of keys) editedDrafts.add(key);
  clearTimeout(savingDrafts);
  savingDrafts = setTimeout(flushDrafts, 300);
}

/** Before the page goes away, write only if this window actually edited a draft. */
export function flushDrafts() {
  if (savingDrafts === undefined) return;
  clearTimeout(savingDrafts);
  savingDrafts = undefined;
  writeDrafts(computerDrafts, state.drafts, editedDrafts);
  editedDrafts.clear();
}

/** Other windows may have saved or sent their own drafts since this window opened. */
function writeDrafts(owner: ComputerDrafts, drafts: DraftState["drafts"], edited: Iterable<string>) {
  return owner.cache.save(Array.from(edited, (key): [string, unknown] =>
    [key, storedDraft(drafts[key], owner.unanswered.get(key), owner.recoveries.get(key))]));
}

function saveSubmission(owner: ComputerDrafts, key: string) {
  // Move a first prompt from the home screen and save its receipt in the same write.
  const keys = owner.unanswered.get(key)?.first ? [key, NEW_DRAFT] : [key];
  if (!owner.away) for (const id of keys) editedDrafts.delete(id);
  return writeDrafts(owner, (owner.away ?? state).drafts, keys);
}

export function setComposerDraft(key: string, patch: Partial<ComposerDraft>, from?: ComputerDrafts) {
  const owner = from ?? computerDrafts;
  if (!from) owner.cache.edit(key);
  const s = owner.away ?? state;
  const next = { text: "", files: [], ...s.drafts[key], ...patch };
  const empty = !next.text && !next.files.length && !next.design;
  if (empty && !s.sending[key]) owner.unanswered.delete(key);
  if (empty && !s.sending[key] && owner.recoveries.delete(key)) sendError(owner, key);
  const drafts = { ...s.drafts, [key]: empty ? undefined : next };
  updateDrafts(owner, {
    drafts,
    ...(patch.files && s.fileReads[key]?.error ? { fileReads: { ...s.fileReads, [key]: undefined } } : {}),
  });
  if (owner.away) writeDrafts(owner, drafts, [key]);
  else saveDrafts([key]);
}

export function discardDraft(key: string) {
  computerDrafts.recoveries.delete(key);
  computerDrafts.unanswered.delete(key);
  state.fileReads[key]?.pending?.cancel();
  state.drafts[key]?.files.forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl));
  set((s) => ({
    drafts: { ...s.drafts, [key]: undefined },
    fileReads: { ...s.fileReads, [key]: undefined },
    sendErrors: { ...s.sendErrors, [key]: undefined },
  }));
  saveDrafts([key]);
}

export function addDraftFiles(key: string, files: FileList | File[]) {
  if (!files.length) return;
  const current = state.fileReads[key]?.pending;
  if (current) return current.add(files);
  const pending = new DraftFiles();
  pending.add(files);
  set((s) => ({ fileReads: { ...s.fileReads, [key]: { pending } } }));
  const attached = () => state.drafts[key]?.files ?? [];
  return pending.drain(
    () => attached().length,
    (file) => setComposerDraft(key, { files: [...attached(), file] }),
    (error) => set((s) => ({ fileReads: { ...s.fileReads, [key]: error ? { error } : undefined } })),
  );
}

/** A choice with a draft already on screen swaps them, keeping both even at the limit. */
export function stashDraft(key: string, selected?: StashedDraft) {
  const { stash, drafts, sending } = state;
  if (!stash || key !== draftKeyOf(state)) return "idle";
  if (sending[key] || state.fileReads[key]?.pending || computerDrafts.unanswered.has(key)) return "pending";
  const current = drafts[key];
  const restore = selected ?? (current ? undefined : stash.items[0]);
  if (restore ? !stash.items.includes(restore) : !current) return "idle";
  if (!restore && stash.items.length >= STASH_LIMIT) return "full";
  const items = stash.items.filter((item) => item !== restore);
  if (current) items.unshift({ draft: current });
  // Transfer ownership of the files. Only sending or removing them releases their preview URLs.
  saveStash(stash.key, items);
  computerDrafts.recoveries.delete(key);
  computerDrafts.cache.edit(key);
  set((s) => ({
    stash: { key: stash.key, items },
    drafts: { ...s.drafts, [key]: restore?.draft },
    fileReads: { ...s.fileReads, [key]: undefined },
    sendErrors: { ...s.sendErrors, [key]: undefined },
  }));
  saveDrafts([key]);
  flushDrafts();
  return restore?.missingFiles ? "reattach" : "moved";
}

/** Files that come back from the daemon, ready to be sent again. */
const outgoing = (files: ReturnedFile[] = []): OutgoingAttachment[] =>
  files.map((f) => ({ ...f, previewUrl: f.mime.startsWith("image/") ? `data:${f.mime};base64,${f.dataBase64}` : undefined }));

/** Puts a message back in a draft, before what was written there meanwhile. */
export function returnToDraft(key: string, message: ComposerDraft, owner = computerDrafts) {
  setComposerDraft(key, prependDraft(message, (owner.away ?? state).drafts[key]), owner);
}

/** A comparison can fail on just one contender after the user has left this computer. */
function restoreMissed(owner: ComputerDrafts, missed: string[], message: ComposerDraft, reason: string, notify: boolean) {
  // The sent draft owns its preview URLs. The recovered files keep their bytes.
  const files = message.files.map(({ previewUrl: _, ...file }) => file);
  const text = message.text.trim();
  for (const id of missed) {
    const { drafts, sending } = owner.away ?? state;
    const earlier = drafts[id];
    if (earlier && (sending[id] || owner.unanswered.has(id))) {
      // The earlier send must remain at the start for its own receipt, even on reload.
      setComposerDraft(id, {
        text: [earlier.text, text].filter(Boolean).join("\n\n"),
        files: [...earlier.files, ...files],
        design: earlier.design ?? message.design,
      }, owner);
    } else returnToDraft(id, { text, files, design: message.design }, owner);
  }
  if (notify) showNotice(getT().compare.missed(missed.length, reason));
}

export function draftRecipients(message: DraftSubmission, threadIds: string[], errand?: Errand) {
  const owner = computerDrafts;
  const source = rpc();
  const { connection } = state;
  const route = message.route(threadIds, errand);
  return {
    async send(id: string, outgoing: ComposerDraft, delivery: "auto" | "steer") {
      const target = route?.recipients.find((r) => r.threadId === id);
      try {
        const sent = await sendMessage(source, id, outgoing, delivery, target?.requestId);
        if (target) target.result = sent;
        return sent;
      } catch (error) {
        if (target && !(error instanceof TransportError) && state.connection === connection) target.result = null;
        throw error;
      }
    },
    missed(ids: string[], error: unknown) {
      // A lost reply is not a refusal. Keep one shared draft until every result is known.
      if (route?.recipients.some((r) => r.result === undefined)) throw new TransportError(getT().composer.checkSend);
      if (ids.length === threadIds.length) throw error;
      restoreMissed(owner, ids, message, error instanceof Error ? error.message : String(error), state.connection === connection);
    },
  };
}

/** Keep later files, an appended quote or a draft revised while the service was away. */
function clearDraft(key: string, sent: ComposerDraft, owner: ComputerDrafts) {
  const current = (owner.away ?? state).drafts[key];
  if (!current) return;
  const { text, files, design } = current;
  setComposerDraft(key, {
    text: remainingText(text, sent.text),
    design: design === sent.design ? undefined : design,
    files: files.filter((f) => !sent.files.includes(f)),
  }, owner);
}

function confirmDraft(key: string, sent: ComposerDraft, owner: ComputerDrafts) {
  owner.recoveries.delete(key);
  sent.files.forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl));
  clearDraft(key, sent, owner);
  if (!owner.away) flushDrafts();
}

/** A manual retry can join the check started by reconnection. Neither sends a message. */
const checkingSends = new WeakMap<PendingSend, { connection: ConnectionStatus; result: Promise<boolean> }>();
const retryIds = new WeakMap<ComposerDraft, Recipient[]>();
function requestIdFor(draft: ComposerDraft, threadId: string) {
  return retryIds.get(draft)?.find((r) => r.threadId === threadId)?.requestId ?? newNonce().slice(0, 32);
}

function sendError(owner: ComputerDrafts, key: string, error?: string) {
  updateDrafts(owner, { sendErrors: { ...(owner.away ?? state).sendErrors, [key]: error } });
}

/** Only an explicit null permits a retry. The contents of the conversation prove nothing about this request. */
async function checkSend(key: string, pending: PendingSend): Promise<boolean> {
  const owner = computerDrafts;
  const source = client;
  const { connection } = state;
  if (!source || connection.state !== "open" || !connection.daemon.sendReceipts) {
    sendError(owner, key, getT().composer.receiptUnavailable);
    return false;
  }
  const checking = checkingSends.get(pending);
  if (checking?.connection === connection) return checking.result;
  const current = () => client === source && state.connection === connection && owner.unanswered.get(key) === pending;
  const recipients = pending.route ? pending.route.recipients : [{ threadId: key, requestId: pending.requestId }];
  const result = Promise.all(recipients.map((r) => r.result === undefined ? readReceipt(source, r) : r.result)).then((receipts) => {
    if (!current()) return false;
    owner.unanswered.delete(key);
    const missed = recipients.filter((_, i) => !receipts[i]).map((r) => r.threadId);
    const absent = missed.length === recipients.length;
    if (!absent) {
      if (pending.route?.errand && receipts[0]?.turnId) {
        recordErrand(key, pending.route.errand, receipts[0].turnId);
        void loadThread(recipients[0]!.threadId);
      }
      if (missed.length) restoreMissed(owner, missed, pending.draft, pending.missingFiles ? getT().composer.reattach : getT().composer.notReceived, true);
      confirmDraft(key, pending.draft, owner);
      sendError(owner, key);
    } else {
      const current = state.drafts[key];
      if (current && sameSubmission(current, pending)) retryIds.set(current, recipients);
      if (pending.missingFiles || pending.route) sendError(owner, key, pending.missingFiles ? getT().composer.reattach : getT().composer.notReceived);
    }
    saveSubmission(owner, key);
    return absent;
  }).catch(() => {
    if (current()) sendError(owner, key, getT().composer.checkSend);
    return false;
  });
  checkingSends.set(pending, { connection, result });
  try {
    return await result;
  } finally {
    if (checkingSends.get(pending)?.result === result) checkingSends.delete(pending);
  }
}

/**
 * Sends the draft under `key`. If a thread has just been created, its first message belongs there
 * even if its acknowledgement is lost. `via` delivers to a comparison or another recipient.
 */
export async function sendDraft(key: string, delivery: "auto" | "steer" = "auto", via?: DraftSender) {
  const owner = computerDrafts;
  const source = client;
  const { connection } = state;
  const draft = state.drafts[key];
  if (!draft || state.sending[key] || state.fileReads[key]?.pending || (!draft.text.trim() && !draft.files.length)) return;
  const message = { ...draft, text: draft.text.trim() };
  const setPhase = (phase?: SendPhase) => draftPhase(owner, key, phase);
  let threadId = via || key === NEW_DRAFT ? null : key;
  let pending: PendingSend | undefined;
  try {
    const previous = owner.unanswered.get(key);
    if (previous) {
      setPhase("sending");
      const absent = await checkSend(key, previous);
      if (!absent || previous.missingFiles || client !== source || connection !== state.connection || state.drafts[key] !== draft || state.fileReads[key]?.pending) return;
    }
    sendError(owner, key);
    if (via) {
      setPhase("sending");
      const route = (threadIds: string[], errand?: Errand) => {
        if (client !== source || connection !== state.connection) throw new Error(getT().connection.disconnected);
        if (state.drafts[key] !== draft) throw new Error(getT().composer.draftChanged);
        if (connection.state !== "open" || !connection.daemon.sendReceipts) return;
        const recipients = threadIds.map((threadId) => ({ threadId, requestId: requestIdFor(draft, threadId) }));
        retryIds.delete(draft);
        pending = { draft, route: { recipients, errand } };
        owner.unanswered.set(key, pending);
        if (!saveSubmission(owner, key)) throw new Error(getT().composer.deliveryNotSaved);
        return pending.route;
      };
      await via({ ...message, route }, delivery, setPhase);
      if (pending) owner.unanswered.delete(key);
    } else {
      threadId ??= await createThread(message.text, setPhase);
      if (!source || client !== source) throw new Error(getT().connection.disconnected);
      setPhase("sending");
      if (state.connection.state === "open" && state.connection.daemon.sendReceipts) {
        const requestId = requestIdFor(draft, threadId);
        retryIds.delete(draft);
        pending = { requestId, draft, first: threadId !== key };
        owner.unanswered.set(threadId, pending);
        if (pending.first) {
          draftPhase(owner, threadId, "sending");
          clearDraft(key, draft, owner);
        }
        // Persist the ID before a fast close or reload can hide the acknowledgement.
        if (!saveSubmission(owner, threadId)) throw new Error(getT().composer.deliveryNotSaved);
      }
      await sendMessage(source, threadId, message, delivery, pending?.requestId);
      if (pending) owner.unanswered.delete(threadId);
    }
  } catch (err) {
    const holder = threadId ?? key;
    const uncertain = err instanceof TransportError || client !== source || state.connection !== connection;
    if (pending) {
      if (owner.unanswered.get(holder) !== pending) return;
      if (!uncertain) owner.unanswered.delete(holder);
      pending.first = false;
    }
    if (holder !== key) {
      returnToDraft(holder, draft, owner);
      if (!pending) clearDraft(key, draft, owner);
    }
    const error = !pending && err instanceof TransportError ? getT().composer.checkSend : err instanceof Error ? err.message : String(err);
    sendError(owner, holder, error);
    if (pending) {
      saveSubmission(owner, holder);
      if (uncertain && owner === computerDrafts && state.connection.state === "open") void checkSend(holder, pending);
    }
    return;
  } finally {
    setPhase();
    if (threadId && threadId !== key && pending) draftPhase(owner, threadId);
  }
  if (state.connection === connection) promptAccepted();
  if (pending?.first && threadId) {
    draft.files.forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl));
    saveSubmission(owner, threadId);
  } else confirmDraft(key, draft, owner);
}

export const showImage = (image: ShownImage | null) => set({ viewer: image });

/** Whether a project's folder is a git repository, asked once per project (older daemons: unknown). */
export async function checkProjectGit(projectId: string) {
  if (state.projectGit[projectId] !== undefined || projectId === NO_PROJECT) return;
  try {
    const c = rpc();
    const { isRepo } = await c.call("projects.git", { projectId });
    if (client !== c || !state.projects.some((p) => p.id === projectId)) return;
    set((s) => ({ projectGit: { ...s.projectGit, [projectId]: isRepo } }));
  } catch {
    // unknown: the worktree choice stays open and the daemon explains if it fails
  }
}

export async function removeQueued(threadId: string, queueId: string) {
  await call("threads.dequeue", { threadId, queueId });
}

type DraftContents = Pick<RpcResult<"threads.rewind">, "text" | "design" | "attachments">;
const prepareDraft = ({ text, design, attachments }: DraftContents): ComposerDraft => ({ text, design, files: outgoing(attachments) });

/** Hold the composer through both the read and the mutation, including a lost reply. */
async function recoverDraft<T extends DraftContents | undefined>(
  request: RpcParams<"threads.draft">,
  mutate: (source: DaemonClient, previewed: boolean) => Promise<T>,
) {
  const key = request.threadId;
  const owner = computerDrafts;
  if (state.sending[key] || owner.unanswered.has(key)) throw new Error(getT().composer.stashPending);
  const source = rpc();
  const { connection, daemon } = state;
  const identity = request.source === "queue" ? `queue:${request.queueId}` : `message:${request.messageId}`;
  const previous = owner.recoveries.get(key);
  const copied = previous?.sources.has(identity);
  let staged: DraftRecovery | undefined;
  const restore = (message: ComposerDraft, uncertain = false) => {
    // Deleting this thread also discards its pending recovery.
    if (staged && owner.recoveries.get(key) !== staged) return;
    const sources = new Map(previous?.sources);
    if (uncertain) sources.set(identity, false);
    else sources.delete(identity);
    const remaining = sources.size ? { sources } : undefined;
    if (remaining) owner.recoveries.set(key, remaining);
    else owner.recoveries.delete(key);
    if (!copied) returnToDraft(key, message, owner);
    else if (previous?.sources.get(identity) && message.files.length) {
      // The text survived a reload. Only the files were lost.
      returnToDraft(key, { text: "", files: message.files }, owner);
    }
    sendError(owner, key, remaining && recoveryWarning(remaining));
    saveSubmission(owner, key);
  };
  draftPhase(owner, key, "recovering");
  try {
    let preview: ComposerDraft | undefined;
    if (daemon?.draftPreview) {
      const original = await source.call("threads.draft", request, 60_000);
      if (source !== client || connection !== state.connection || connection.state !== "open") throw new Error(getT().connection.disconnected);
      if (state.sending[key] !== "recovering") throw new Error(getT().connection.daemonError);
      if (typeof original?.text !== "string" || !Array.isArray(original.attachments) || original.attachments.some((f) =>
        typeof f?.name !== "string" || typeof f.mime !== "string" || typeof f.dataBase64 !== "string" || !Number.isSafeInteger(f.size) || f.size < 0
      )) throw new Error(getT().connection.daemonError);
      preview = prepareDraft(original);
      flushDrafts();
      staged = { sources: new Map(previous?.sources), staged: copied ? undefined : preview };
      if (!copied) staged.sources.set(identity, false);
      owner.recoveries.set(key, staged);
      if (!writeDrafts(owner, state.drafts, [key])) throw new Error(getT().composer.recoveryNotSaved);
    }
    let result: T;
    try {
      result = await mutate(source, Boolean(preview));
    } catch (error) {
      // Only a lost reply to the mutation leaves its outcome unknown. A refusal keeps the original.
      if (!preview || !(error instanceof TransportError)) throw error;
      const warning = getT().composer.recoveryUnconfirmed;
      restore(preview, true);
      throw new Error(warning, { cause: error });
    }
    if (result) restore(preview ?? prepareDraft(result));
    return result;
  } finally {
    // On a definite refusal, keep the current draft and any earlier unconfirmed recovery.
    if (staged && owner.recoveries.get(key) === staged) {
      if (previous) owner.recoveries.set(key, previous);
      else owner.recoveries.delete(key);
      saveSubmission(owner, key);
    }
    draftPhase(owner, key);
  }
}

/** Takes a queued message back to the composer, unless it just went out. */
export async function editQueued(threadId: string, { id: queueId, text, design }: QueuedMessage) {
  await recoverDraft({ threadId, source: "queue", queueId }, async (source, previewed) => {
    const { ok, attachments } = await source.call("threads.dequeue", { threadId, queueId, ...(!previewed && { files: true }) }, 60_000);
    if (!ok && previewed) {
      const message = getT().queue.gone;
      if (source === client && !state.queues[threadId]?.length) showNotice(message);
      throw new Error(message);
    }
    return ok ? { text, design, attachments } : undefined;
  });
}

/** Sends a queued message right away (the running turn is steered). */
export async function sendQueuedNow(threadId: string, queueId: string) {
  await call("threads.promote", { threadId, queueId });
  set({ sentTo: { threadId } });
}

/** Has the agent summarize the conversation; a long one takes minutes. */
export async function compactThread(threadId: string): Promise<CompactOutcome> {
  return (await call("threads.compact", { threadId }, 15 * 60_000)).outcome;
}

export async function interrupt() {
  const threadId = state.activeThreadId;
  if (threadId) await call("threads.interrupt", { threadId });
}

/** `remember`: "Allow for this thread", later requests of the same tool go through without a card. */
export async function respondApproval(threadId: string, requestId: string, decision: "allow" | "deny", remember = false) {
  await call("approvals.respond", { threadId, requestId, decision, ...(remember ? { remember } : {}) });
  // An older daemon does not announce it.
  approvalRead?.answered.add(requestId);
  set(approvalState(state.approvals.filter((a) => a.requestId !== requestId)));
}

/** Puts a request aside: its card leaves, the thread keeps waiting. */
export function postponeApproval(requestId: string) {
  set((s) => ({ laterApprovals: [...s.laterApprovals, requestId] }));
}

/** Brings back the requests put aside. */
export function resumeApprovals() {
  set({ laterApprovals: [] });
}

/** Turns of a thread whose files a rewind can restore. */
export async function threadCheckpoints(threadId: string): Promise<string[]> {
  return call("threads.checkpoints", { threadId });
}

/** Rewinds to one of the user's messages; its text goes back to the composer. */
export async function rewindThread(threadId: string, messageId: string, restoreFiles: boolean, expectedLastMessageId = state.messages[threadId]?.at(-1)?.id) {
  return recoverDraft({ threadId, source: "message", messageId }, async (source, previewed) => {
    // Keep the original confirmation, even if a different client finishes a turn during the preview.
    const result = await source.call("threads.rewind", {
      threadId, messageId, restoreFiles,
      ...(expectedLastMessageId && { expectedLastMessageId }),
      ...(previewed && { includeAttachments: false }),
    }, 60_000);
    if (source === client) set((s) => ({ turnErrors: { ...s.turnErrors, [threadId]: undefined } }));
    return result;
  });
}

export async function renameThread(threadId: string, title: string) {
  const thread = await call("threads.update", { threadId, title });
  set((s) => ({ threads: upsert(s.threads, thread) }));
}

export async function settleThread(threadId: string, removeWorktree: boolean) {
  const thread = await call("threads.settle", { threadId, removeWorktree }, 150_000);
  set((s) => ({ threads: upsert(s.threads, thread) }));
}

export async function reopenThread(threadId: string) {
  const thread = await call("threads.update", { threadId, archived: false }, 150_000);
  set((s) => ({ threads: upsert(s.threads, thread) }));
}

/** Deletes threads one after the other, and says what stays on the disk, with the reason when one of them could not go. */
export async function deleteThreads(threadIds: string[]) {
  const left: string[] = [];
  let failed: string | undefined;
  try {
    for (const threadId of threadIds) left.push(...((await call("threads.delete", { threadId }, 60_000)).left ?? []));
  } catch (err) {
    // The caller shows it, unless something else has to be known too.
    if (!left.length) throw err;
    failed = err instanceof Error ? err.message : String(err);
  }
  if (left.length) showNotice([getT().sidebar.deleteLeft(left.join(", ")), failed].filter(Boolean).join("\n\n"), true);
}

export async function refreshProviders(refresh = false) {
  const connection = state.connection;
  const request = ++providerRequest;
  const providers = await rpc().call("providers.list", refresh ? { refresh } : {}, refresh ? 90_000 : undefined);
  if (request !== providerRequest || connection !== state.connection) return;
  const pick = picking || !canRun(providers, state.draft.providerId);
  picking &&= providers.some((p) => p.availability.state === "checking");
  set((s) => ({ providers, ...(pick ? { draft: loadedDraft({ ...s, providers }) } : {}) }));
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
 * A shortcut closes a tool already in front. Changes first leaves the
 * history view. Tab clicks only switch tools.
 */
export function openTool(tool: Tool, toggle = true) {
  const inHistory = tool === "git" && state.gitHistoryThreadId !== null;
  if (toggle && state.panels.tools && state.tool === tool && !inHistory) return togglePanel("tools", false);
  writeJson("yume.tool", tool);
  // An explicit Changes action always leads to the worktree, even on the selected tab.
  set({ tool, gitHistoryThreadId: null });
  togglePanel("tools", true);
}

/** Shows a commit of the thread on screen in the history of Changes. */
export function showCommit(threadId: string, commit: GitLogEntry) {
  openTool("git", false);
  set({ gitHistoryThreadId: threadId, gitHistoryCommit: commit });
}

/** Shows a file of the thread on screen in the Files tool, at a line of it. */
export function showFile(threadId: string, path: string, line?: number) {
  set({ fileToShow: { threadId, path, line } });
  openTool("files", false);
}

/** Shows a page in the Browser tool, beside the thread on screen. */
export function showPage(url: string) {
  set({ pageToShow: url });
  openTool("browser", false);
}

export type { Theme };

export function setEnterQueues(enterQueues: boolean) {
  writeJson("yume.enterQueues", enterQueues);
  set({ enterQueues });
}

export function setShowMoonPhase(showMoonPhase: boolean) {
  writeJson("yume.showMoonPhase", showMoonPhase);
  set({ showMoonPhase });
}

export function setChatBackground(chatBackground: AppState["chatBackground"]) {
  writeJson("yume.chatBackground", chatBackground);
  set({ chatBackground });
}

export function setTheme(theme: Theme) {
  writeJson("yume.theme", theme);
  set({ theme });
}

/* Git */

let gitTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleGitRefresh(threadId: string) {
  if (gitTimer) clearTimeout(gitTimer);
  gitTimer = setTimeout(() => {
    if (state.activeThreadId === threadId) void refreshGit(threadId);
  }, 250);
}

const gitReads = new Map<string, { issued: number; applied: number; pending: number }>();
export async function refreshGit(threadId: string) {
  const reads = gitReads.get(threadId) ?? { issued: 0, applied: 0, pending: 0 };
  const request = ++reads.issued;
  reads.pending++;
  gitReads.set(threadId, reads);
  const source = client;
  // Accept a usable result while a newer read is still pending. Slow repositories can take longer than the poll interval.
  const apply = () => {
    if (client !== source || gitReads.get(threadId) !== reads || request <= reads.applied) return false;
    reads.applied = request;
    return true;
  };
  try {
    const status = await rpc().call("git.status", { threadId });
    if (apply()) set((s) => ({ git: { ...s.git, [threadId]: status }, gitErrors: { ...s.gitErrors, [threadId]: undefined } }));
  } catch (err) {
    if (apply()) set((s) => ({ gitErrors: { ...s.gitErrors, [threadId]: err instanceof Error ? err.message : String(err) } }));
  } finally {
    if (--reads.pending === 0 && gitReads.get(threadId) === reads) gitReads.delete(threadId);
  }
}

export function showDiff(threadId: string, path: string, committed: boolean) {
  set((s) => ({
    diffFile: { ...s.diffFile, [threadId]: { path, committed } },
    gitHistoryThreadId: s.gitHistoryThreadId === threadId ? null : s.gitHistoryThreadId,
  }));
}

/* MCP */

/** Opens the MCP window in place of any screen, or closes it. */
export function openMcp(open = true) {
  if (!open) {
    set({ mcpOpen: false });
    return showWaitingReleases();
  }
  set({ mcpOpen: true, screen: null, settingsPane: null });
  attempt(call("mcp.list", {}).then((mcpServers) => set({ mcpServers })));
}

export async function addMcpServer(name: string, transport: McpTransportConfig) {
  const server = await call("mcp.add", { name, transport, enabled: true });
  set((s) => ({ mcpServers: upsert(s.mcpServers, server) }));
  return server;
}

export async function updateMcpServer(serverId: string, patch: { enabled?: boolean; name?: string; transport?: McpTransportConfig }) {
  const server = await call("mcp.update", { serverId, ...patch });
  set((s) => ({ mcpServers: upsert(s.mcpServers, server) }));
  return server;
}

/** MCP servers for the footer badge: enabled ones, those connected, and those in error. */
export function mcpSummary(servers: readonly McpServerInfo[]): { enabled: number; connected: number; failing: number } {
  const on = servers.filter((m) => m.enabled);
  return {
    enabled: on.length,
    connected: on.filter((m) => m.state.status === "connected").length,
    failing: on.filter((m) => m.state.status === "error").length,
  };
}

export async function removeMcpServer(serverId: string) {
  await call("mcp.remove", { serverId });
  set((s) => ({ mcpServers: s.mcpServers.filter((x) => x.id !== serverId) }));
}

export async function testMcpServer(serverId: string) {
  // Longer than the daemon waits for the server, which then says why. The state itself comes as an event.
  return call("mcp.connect", { serverId }, 150_000);
}

export async function loadMcpTools(serverId: string) {
  const tools = await call("mcp.tools", { serverId });
  set((s) => ({ mcpTools: { ...s.mcpTools, [serverId]: tools } }));
}

/* Settings, usage, screens */

export function openScreen(screen: Screen | null, settingsPane: SettingsPane | null = null) {
  set({ screen, settingsPane });
  if (!screen) return showWaitingReleases();
  if (screen === "usage") {
    attempt(loadUsage());
    void loadUsageReport();
  }
  // Settings that failed to load (older or unreachable daemon) are retried when the panel opens.
  if (screen === "settings" && !state.settings) void reloadSettings();
}

async function reloadSettings() {
  try {
    set({ settings: await call("settings.get", {}) });
  } catch {
    // older daemon: Settings shows what it can
  }
}

export async function updateSettings(patch: RpcParams<"settings.update">) {
  const settings = await call("settings.update", patch);
  set({ settings });
  if (patch.defaultMode !== undefined && !draftTouched) set((s) => ({ draft: { ...s.draft, mode: settings.defaultMode } }));
  if (patch.defaultEffort !== undefined && !draftTouched) set((s) => ({ draft: { ...s.draft, effort: settings.defaultEffort } }));
  if (patch.mobileModel !== undefined || patch.defaultModelId !== undefined || patch.defaultProviderId !== undefined || patch.enabledProviders !== undefined) {
    await refreshProviders();
    if (patch.mobileModel !== undefined || patch.defaultModelId !== undefined || !draftTouched || !state.providers.some((p) => p.id === state.draft.providerId && p.enabled !== false)) {
      set((s) => ({ draft: { ...s.draft, ...pickDefault(s.providers, settings) } }));
    }
  }
  return settings;
}

const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Latest check per provider, or all providers. A manual check supersedes a background read (null). */
const usageReads = new Map<string | null, symbol>();

/** Reads the usage; `refresh` asks the CLIs again (free), `providerId` alone checks one (Claude: a tiny request). */
/** `silent`: a background refresh of the open Usage screen, no spinner and no error thrown. */
export async function loadUsage(opts: { refresh?: boolean; providerId?: string; silent?: boolean } = {}) {
  const { silent, ...asked } = opts;
  const query = { ...asked, timeZone: timeZone() };
  if (silent && (state.usageBusy.length || usageReads.has(null))) return;
  const { connection } = state;
  const read = silent ? null : (opts.providerId ?? "all");
  const request = Symbol();
  usageReads.delete(null);
  usageReads.set(read, request);
  const current = () => connection === state.connection && usageReads.get(read) === request;
  if (read !== null && !state.usageBusy.includes(read)) set({ usageBusy: [...state.usageBusy, read] });
  try {
    const source = rpc();
    // An agent takes seconds to answer: until then, what the daemon already knows.
    if (!silent && !opts.refresh) {
      const stored = await source.call("usage.list", { ...query, stored: true }, 90_000);
      if (!current()) return;
      set({ usage: stored });
    }
    const usage = await source.call("usage.list", query, 90_000);
    if (!current()) return;
    set({ usage });
    const error = usage.find((u) => u.providerId === opts.providerId)?.error;
    if (error) throw new Error(`${getT().usage.failed}${getT().common.colon}${error}`);
  } catch (err) {
    if (!silent && current()) throw err;
  } finally {
    if (usageReads.get(read) === request) {
      usageReads.delete(read);
      if (read !== null) set((s) => ({ usageBusy: s.usageBusy.filter((id) => id !== read) }));
    }
  }
}

/** Last report request: only its answer is shown, so a quick change of period never shows an older one. */
let reportRequest = 0;

/** Tokens and their API equivalent over a period (remembered), cut in the days and hours of this device. */
export async function loadUsageReport(period: UsagePeriod = state.usagePeriod) {
  const { connection } = state;
  const request = ++reportRequest;
  const current = () => request === reportRequest && state.connection === connection;
  if (period !== state.usagePeriod) {
    writeJson("yume.usagePeriod", period);
    set({ usagePeriod: period });
  }
  // Retrying shows the loading state again, not the last error.
  if (state.usageReportError) set({ usageReportError: null });
  try {
    const report = await rpc().call("usage.report", { period, timeZone: timeZone() });
    // An answer to an older request (another period, or the same one asked again) is dropped.
    if (current()) set({ usageReport: report, usageReportError: null });
  } catch (err) {
    if (!current()) return;
    // A report of this period stays shown; one of another period would be wrong.
    set({
      usageReport: state.usageReport?.period === period ? state.usageReport : null,
      usageReportError: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Startup decision taken (shown, queued or nothing to show). */
let announced = false;
/** Notes waiting for the panel in front (a screen, the MCP window) to close. */
const waitingReleases = new WaitingReleases();

/** A panel closed: notes that arrived meanwhile take its place, once nothing else is in front. */
function showWaitingReleases() {
  const whatsNew = waitingReleases.next(panelInFront(state));
  if (whatsNew) set({ screen: "whatsNew", whatsNew, settingsPane: null });
}

/**
 * Opens "What's new" on the first start after an update. `hasHistory` (projects or threads on the
 * daemon) only matters when this device has no trace of an earlier run; null: not known yet.
 * The version is remembered when the notes are dismissed, not when they are computed.
 */
function announceReleases(hasHistory: boolean | null) {
  if (announced) return;
  const releases = releasesToAnnounce(preferences, hasHistory);
  if (releases === null) return; // fresh device: wait for the daemon's history
  announced = true;
  if (!releases.length) return markReleasesSeen(preferences);
  const whatsNew = waitingReleases.offer(releases, panelInFront(state));
  if (whatsNew) set({ screen: "whatsNew", whatsNew });
}

/** Closes "What's new" and remembers the current version as seen. */
export function dismissWhatsNew() {
  markReleasesSeen(preferences);
  waitingReleases.clear();
  openScreen(null);
}

/** Reopens the notes of the current version (Settings). */
export function showWhatsNew(releases: Release[]) {
  waitingReleases.clear();
  set({ screen: "whatsNew", whatsNew: releases });
}

/** Opens the page showing contributors (Settings). */
export function showContributors() {
  set({ screen: "contributors" });
}
