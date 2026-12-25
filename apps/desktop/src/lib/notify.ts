import type { DaemonEvent } from "@yume/protocol";
import type { AppState } from "../state/store.ts";

export type Attention = { threadId: string; title: string; kind: "done" | "failed" | "approval"; key: string };

/**
 * Whether an event deserves a desktop notification: an agent that is done (its thread leaves
 * "running") or an approval that starts waiting. `s` is the state before the event.
 */
export function attentionFor(e: DaemonEvent, s: Pick<AppState, "threads" | "queues">): Attention | null {
  if (e.type === "thread.updated") {
    const before = s.threads.find((t) => t.id === e.thread.id);
    if (before?.status !== "running" || e.thread.status === "running" || e.thread.archivedAt) return null;
    const kind = e.thread.status === "error" ? "failed" : "done";
    // What a Baku says is told in its own words, when it has something to say (see bakus.ts).
    if (e.thread.bakuId && kind === "done") return null;
    // The agent goes on with the messages that wait.
    if (s.queues[e.thread.id] && kind === "done") return null;
    // The one that started a sub-agent tells when all is done.
    if (s.threads.find((t) => t.id === e.thread.parentThreadId)?.status === "running") return null;
    return { threadId: e.thread.id, title: e.thread.title, kind, key: `${kind}:${e.thread.id}:${e.thread.updatedAt}` };
  }
  if (e.type !== "thread.approvals") return null;
  // The latest one: the others were there before.
  const ask = e.approvals.at(-1);
  if (!ask) return null;
  const title = s.threads.find((t) => t.id === e.threadId)?.title ?? ask.title;
  return { threadId: e.threadId, title, kind: "approval", key: `approval:${ask.requestId}` };
}

const seen = new Set<string>();

/**
 * Shows a desktop notification while the window is in the background (Web Notification API).
 * Permission is asked the first time one would show. A click brings the window and the thread back.
 */
export function notifyAttention(a: Attention, body: string, open: (threadId: string) => void) {
  if (typeof Notification === "undefined" || document.hasFocus() || seen.has(a.key)) return;
  seen.add(a.key);
  const show = () => {
    try {
      const n = new Notification(a.title || "Yume", { body, tag: a.threadId });
      n.onclick = () => {
        window.focus();
        open(a.threadId);
        n.close();
      };
    } catch {
      // notifications unavailable in this webview
    }
  };
  if (Notification.permission === "granted") show();
  else if (Notification.permission === "default") void Notification.requestPermission().then((p) => p === "granted" && show(), () => {});
}
