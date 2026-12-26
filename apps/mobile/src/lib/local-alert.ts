import type { DaemonEvent } from "@yume/protocol";
import type { AppState } from "../state/store.ts";

/** Events arrive before the store applies them, so existing approvals can be ignored. */
export function localAlert(event: DaemonEvent, state: Pick<AppState, "notify" | "approvals" | "threads">, scoped: Set<string>) {
  switch (event.type) {
    case "thread.approvals":
      if (!state.notify.approvals || !event.approvals.some((a) => !state.approvals.some((old) => old.requestId === a.requestId))) return;
      return { threadId: event.threadId, kind: "approval" as const };
    case "turn.completed":
      scoped.add(event.threadId);
      if (state.notify.finished && !event.interrupted) return { threadId: event.threadId, kind: "done" as const };
      return;
    case "turn.failed":
      scoped.add(event.threadId);
      if (state.notify.finished) return { threadId: event.threadId, kind: "failed" as const };
      return;
    case "thread.updated": {
      // Only subscribed threads get turn events. The following status is broadcast to everyone.
      const { id, status } = event.thread;
      if (scoped.delete(id) || !state.notify.finished || (status !== "idle" && status !== "error")) return;
      if (state.threads.find((thread) => thread.id === id)?.status !== "running") return;
      return { threadId: id, kind: status === "error" ? "failed" as const : "done" as const };
    }
  }
}
