import { MAX_CONTENDERS, MIN_CONTENDERS, type Comparison, type ContenderChanges, type GitFileChange, type Message, type ProviderInfo, type Thread } from "@yume/protocol";

/** An agent picked to run in a comparison. */
export interface Contender {
  providerId: string;
  model: string | null;
  effort: string | null;
}

/** Threads of a comparison, in the order their agents were picked. */
export const contendersOf = (comparison: Comparison, threads: Thread[]) => comparison.threadIds.flatMap((id) => threads.find((t) => t.id === id) ?? []);

export type ContenderState = "working" | "waiting" | "done" | "failed" | "stopped" | "archived";

/** What the daemon writes at the end of a reply the user stopped. */
const STOPPED = "_Interrupted._";

export function contenderState(thread: Thread, messages: Message[]): ContenderState {
  if (thread.archivedAt) return "archived";
  const last = messages[messages.length - 1];
  if (thread.status === "running" || thread.status === "compacting") {
    return last?.parts.some((p) => p.kind === "approval" && p.status === "pending") ? "waiting" : "working";
  }
  if (thread.status === "error") return "failed";
  const end = last?.role === "assistant" ? last.parts[last.parts.length - 1] : undefined;
  return end?.kind === "text" && end.text.endsWith(STOPPED) ? "stopped" : "done";
}

/** Time spent answering, over every turn: from each message to the end of its reply. */
export function workTime(messages: Message[], now: number): number {
  let total = 0;
  let asked: number | null = null;
  let end = 0;
  for (const m of messages) {
    if (m.role === "user") {
      if (asked !== null) total += end - asked;
      asked = end = m.createdAt;
    } else end = m.state === "streaming" ? now : Math.max(end, m.updatedAt);
  }
  return Math.max(0, asked === null ? 0 : total + end - asked);
}

export interface Totals {
  files: number;
  additions: number;
  deletions: number;
}

export function totalsOf(files: GitFileChange[]): Totals {
  return files.reduce(
    (sum, f) => ({ files: sum.files + 1, additions: sum.additions + (f.additions ?? 0), deletions: sum.deletions + (f.deletions ?? 0) }),
    { files: 0, additions: 0, deletions: 0 },
  );
}

/** A file and the contenders that changed it, by thread id. */
export interface TouchedFile {
  path: string;
  by: Map<string, GitFileChange>;
}

/** Every file changed by someone: the ones most contenders touched first, as they are the ones to compare. */
export function touchedFiles(changes: ContenderChanges[]): TouchedFile[] {
  const files = new Map<string, TouchedFile>();
  for (const { threadId, files: changed } of changes) {
    for (const change of changed ?? []) {
      const file = files.get(change.path) ?? { path: change.path, by: new Map<string, GitFileChange>() };
      file.by.set(threadId, change);
      files.set(change.path, file);
    }
  }
  return [...files.values()].sort((a, b) => b.by.size - a.by.size || a.path.localeCompare(b.path));
}

/** Threads to list together: a comparison's, or a thread with the ones it started. */
export interface ThreadGroup {
  key: string;
  comparison?: Comparison;
  threads: Thread[];
}

/**
 * Sidebar order of the threads, each comparison in one piece and each thread with the ones it
 * started, at the place of the most recent of them.
 */
export function groupThreads(list: Thread[], comparisons: Comparison[]): ThreadGroup[] {
  const byId = new Map(list.map((t) => [t.id, t]));
  const roots = new Map<string, Thread>();
  const rootOf = (t: Thread): Thread => {
    if (!t.parentThreadId) return t;
    const path = new Set<string>();
    let root = t;
    while (root.parentThreadId && !path.has(root.id)) {
      const known = roots.get(root.id);
      if (known) {
        root = known;
        break;
      }
      const parent = byId.get(root.parentThreadId);
      if (!parent) break;
      path.add(root.id);
      root = parent;
    }
    for (const id of path) roots.set(id, root);
    return root;
  };
  const comparisonOf = new Map(comparisons.flatMap((c) => c.threadIds.map((id) => [id, c] as const)));
  const groups = new Map<string, ThreadGroup>();
  for (const t of list) {
    const root = rootOf(t);
    const comparison = comparisonOf.get(root.id);
    const key = comparison?.id ?? root.id;
    if (!groups.has(key)) groups.set(key, { key, comparison, threads: [] });
    groups.get(key)!.threads.push(t);
  }
  for (const { comparison, threads } of groups.values()) {
    if (!comparison) continue;
    const place = (t: Thread) => (comparison.threadIds.includes(t.id) ? comparison.threadIds.indexOf(t.id) : comparison.threadIds.length);
    threads.sort((a, b) => place(a) - place(b));
  }
  return [...groups.values()];
}

const usableAgents = (providers: ProviderInfo[]) => providers.filter((p) => p.availability.state === "ready" && p.enabled !== false);

/** Agent proposed next to the ones already picked: one not there yet, else another model of the last one. */
export function nextContender(providers: ProviderInfo[], lineup: Contender[]): Contender {
  const usable = usableAgents(providers);
  const other = usable.find((p) => lineup.every((c) => c.providerId !== p.id));
  if (other) return { providerId: other.id, model: other.defaultModel, effort: null };
  const last = lineup[lineup.length - 1]!;
  const models = usable.find((p) => p.id === last.providerId)?.models ?? [];
  const model = models.find((m) => m.id && lineup.every((c) => c.providerId !== last.providerId || c.model !== m.id));
  return { ...last, model: model?.id ?? last.model };
}

/** Agents offered when a comparison is set up: the last ones used when they still work here, else the one of the next thread and another. */
export function startingLineup(providers: ProviderInfo[], first: Contender, saved: unknown): Contender[] {
  const usable = usableAgents(providers);
  const known: Contender[] = [];
  for (const c of Array.isArray(saved) ? saved : []) {
    if (!c || !usable.some((p) => p.id === c.providerId)) continue;
    if (c.model != null && typeof c.model !== "string") continue;
    if (c.effort != null && typeof c.effort !== "string") continue;
    known.push({ providerId: c.providerId, model: c.model ?? null, effort: c.effort ?? null });
    if (known.length === MAX_CONTENDERS) break;
  }
  return known.length >= MIN_CONTENDERS ? known : [first, nextContender(providers, [first])];
}
