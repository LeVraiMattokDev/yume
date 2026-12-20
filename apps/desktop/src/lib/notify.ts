import type { DaemonEvent, MessagePart, Thread } from "@yume/protocol";

export type Attention = { threadId: string; title: string; kind: "done" | "failed" | "approval"; key: string };

/**
 * Whether an event deserves a desktop notification: a turn that ends (the thread leaves
 * "running") or an approval that starts waiting. `threads` is the list before the event.
 */
export function attentionFor(e: DaemonEvent, threads: readonly Thread[]): Attention | null {
  if (e.type === "thread.updated") {
    const before = threads.find((t) => t.id === e.thread.id);
    if (before?.status !== "running" || e.thread.status === "running" || e.thread.archivedAt) return null;
    const kind = e.thread.status === "error" ? "failed" : "done";
    return { threadId: e.thread.id, title: e.thread.title, kind, key: `${kind}:${e.thread.id}:${e.thread.updatedAt}` };
  }
  let parts: MessagePart[] = [];
  let threadId = "";
  if (e.type === "message.created") {
    parts = e.message.parts;
    threadId = e.message.threadId;
  } else if (e.type === "message.part") {
    parts = [e.part];
    threadId = e.threadId;
  } else return null;
  const ask = parts.find((p) => p.kind === "approval" && p.status === "pending");
  if (!ask || ask.kind !== "approval") return null;
  const title = threads.find((t) => t.id === threadId)?.title ?? ask.title;
  return { threadId, title, kind: "approval", key: `approval:${ask.requestId}` };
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
