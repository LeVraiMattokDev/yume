import { useSyncExternalStore } from "react";
import {
  applyMessageEvent,
  type DaemonEvent,
  type Message,
  type Project,
  type ProviderInfo,
  type Thread,
  type TurnUsage,
} from "@yume/protocol";
import { resolveConnection, saveConnection } from "../lib/connection.ts";
import { DaemonClient, type ConnectionStatus, type ConnectionTarget } from "../lib/daemon-client.ts";

export interface Selection {
  providerId: string;
  model: string | null;
}

export interface AppState {
  boot: "resolving" | "no-daemon" | "ready";
  connection: ConnectionStatus;
  target: ConnectionTarget | null;
  providers: ProviderInfo[];
  projects: Project[];
  threads: Thread[];
  messages: Record<string, Message[]>;
  lastUsage: Record<string, TurnUsage | undefined>;
  turnErrors: Record<string, string | undefined>;
  activeProjectId: string | null;
  activeThreadId: string | null;
  /** Provider/modèle choisis pour le prochain thread. */
  draft: Selection;
}

const initial: AppState = {
  boot: "resolving",
  connection: { state: "idle" },
  target: null,
  providers: [],
  projects: [],
  threads: [],
  messages: {},
  lastUsage: {},
  turnErrors: {},
  activeProjectId: null,
  activeThreadId: null,
  draft: { providerId: "claude-code", model: "opus" },
};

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
  if (!client) throw new Error("Daemon non connecté");
  return client;
}

/* ------------------------------------------------------------------ */
/* Connexion                                                           */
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
  client.onStatus((connection) => set({ connection }));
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
  const [providers, projects, threads] = await Promise.all([
    c.call("providers.list", {}),
    c.call("projects.list", {}),
    c.call("threads.list", {}),
  ]);
  const s = state;
  const ready = providers.find((p) => p.id === s.draft.providerId && p.availability.state === "ready")
    ? s.draft
    : pickDefault(providers);
  const activeProjectId = s.activeProjectId && projects.some((p) => p.id === s.activeProjectId) ? s.activeProjectId : projects[0]?.id ?? null;
  set({ providers, projects, threads, draft: ready, activeProjectId });
  subscribed.clear();
  const active = state.activeThreadId ?? threads.find((t) => t.projectId === activeProjectId)?.id ?? null;
  if (active) await selectThread(active);
}

function pickDefault(providers: ProviderInfo[]): Selection {
  const p = providers.find((x) => x.availability.state === "ready" && x.id !== "mock") ?? providers.find((x) => x.availability.state === "ready");
  return { providerId: p?.id ?? "claude-code", model: p?.defaultModel ?? null };
}

/* ------------------------------------------------------------------ */
/* Événements                                                          */
/* ------------------------------------------------------------------ */

function onEvent(e: DaemonEvent) {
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
  const messages = await c.call("threads.messages", { threadId });
  set((s) => ({ messages: { ...s.messages, [threadId]: messages } }));
}

export function startNewThread(projectId?: string) {
  set((s) => ({ activeThreadId: null, activeProjectId: projectId ?? s.activeProjectId }));
}

export function selectProject(projectId: string) {
  const first = state.threads.find((t) => t.projectId === projectId);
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
    set({ draft: sel });
    return;
  }
  const thread = await rpc().call("threads.update", { threadId, providerId: sel.providerId, model: sel.model });
  set((s) => ({ threads: upsert(s.threads, thread), draft: sel }));
}

export async function send(text: string) {
  const c = rpc();
  let threadId = state.activeThreadId;
  if (!threadId) {
    const projectId = state.activeProjectId;
    if (!projectId) throw new Error("Choisis d'abord un projet");
    const thread = await c.call("threads.create", { projectId, providerId: state.draft.providerId, model: state.draft.model });
    set((s) => ({ threads: upsert(s.threads, thread), messages: { ...s.messages, [thread.id]: [] }, activeThreadId: thread.id }));
    subscribed.add(thread.id);
    await c.call("threads.subscribe", { threadId: thread.id });
    threadId = thread.id;
  }
  await c.call("threads.send", { threadId, text });
}

export async function interrupt() {
  const threadId = state.activeThreadId;
  if (threadId) await rpc().call("threads.interrupt", { threadId });
}

export async function refreshProviders() {
  set({ providers: await rpc().call("providers.list", {}) });
}
