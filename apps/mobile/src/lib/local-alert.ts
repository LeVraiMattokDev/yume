import type { DaemonEvent, Thread } from "@yume/protocol";
import type { AppState } from "../state/store.ts";

type AlertState = Pick<AppState, "notify" | "approvals" | "threads" | "queues">;

/** Match the computer's push notifications for both live turns and status changes. */
function outcome(state: AlertState, thread: Thread | undefined, failed: boolean) {
  if (!state.notify.finished || !thread || thread.bakuId || thread.parentThreadId) return;
  if (!failed && state.queues[thread.id]?.length) return;
  return { threadId: thread.id, kind: failed ? "failed" as const : "done" as const };
}

/** Events arrive before the store applies them, so existing approvals can be ignored. */
export function localAlert(event: DaemonEvent, state: AlertState, scoped: Set<string>) {
  switch (event.type) {
    case "thread.approvals":
      if (!state.notify.approvals || !event.approvals.some((a) => !state.approvals.some((old) => old.requestId === a.requestId))) return;
      if (state.threads.find((thread) => thread.id === event.threadId)?.bakuId) return;
      return { threadId: event.threadId, kind: "approval" as const };
    case "turn.completed":
    case "turn.failed":
      scoped.add(event.threadId);
      if (event.type === "turn.completed" && event.interrupted) return;
      return outcome(state, state.threads.find((thread) => thread.id === event.threadId), event.type === "turn.failed");
    case "thread.updated": {
      // Only subscribed threads get turn events. The following status is broadcast to everyone.
      const { id, status } = event.thread;
      if (scoped.delete(id) || !state.notify.finished || (status !== "idle" && status !== "error")) return;
      if (state.threads.find((thread) => thread.id === id)?.status !== "running") return;
      return outcome(state, event.thread, status === "error");
    }
  }
}
