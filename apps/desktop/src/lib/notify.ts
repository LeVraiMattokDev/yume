import type { DaemonEvent, Message } from "@yume/protocol";
import type { Messages } from "../i18n/index.ts";
import { getState, type AppState } from "../state/store.ts";
import { plainText } from "./baku.ts";
import { askOf, toolTitle } from "./requests.ts";
import { stoppedReply } from "./streaming.ts";

export type Attention = { threadId: string; title: string; body: string; key: string };

/** What a notification has room for. */
const ANSWER_LENGTH = 200;

/** The start of the last answer, or why it stops there. A thread that was not opened yet has no messages here. */
function answerIn(messages: Message[] = [], t: Messages): string {
  const text = messages.at(-1)?.parts.findLast((p) => p.kind === "text")?.text ?? "";
  const ending = stoppedReply(text)?.ending;
  if (ending) return t.message.endings[ending] ?? ending;
  return [...plainText(text)].slice(0, ANSWER_LENGTH).join("") || t.notify.done;
}

/**
 * The desktop notification an event deserves: an agent that is done (its thread leaves "running")
 * or an approval that starts waiting. `s` is the state before the event.
 */
export function attentionFor(e: DaemonEvent, s: Pick<AppState, "threads" | "queues" | "messages" | "turnErrors">, t: Messages): Attention | null {
  if (e.type === "thread.updated") {
    const before = s.threads.find((x) => x.id === e.thread.id);
    if (before?.status !== "running" || e.thread.status === "running" || e.thread.archivedAt) return null;
    const kind = e.thread.status === "error" ? "failed" : "done";
    // What a Baku says is told in its own words, when it has something to say (see bakus.ts).
    if (e.thread.bakuId && kind === "done") return null;
    // The agent goes on with the messages that wait.
    if (s.queues[e.thread.id] && kind === "done") return null;
    // The one that started a sub-agent tells when all is done.
    if (s.threads.find((x) => x.id === e.thread.parentThreadId)?.status === "running") return null;
    const body = kind === "done" ? answerIn(s.messages[e.thread.id], t) : [t.notify.failed, s.turnErrors[e.thread.id]].filter(Boolean).join("\n");
    return { threadId: e.thread.id, title: e.thread.title, body, key: `${kind}:${e.thread.id}:${e.thread.updatedAt}` };
  }
  if (e.type !== "thread.approvals") return null;
  // The latest one: the others were there before.
  const ask = e.approvals.at(-1);
  if (!ask) return null;
  const title = s.threads.find((x) => x.id === e.threadId)?.title ?? ask.title;
  const baku = askOf(ask);
  const body = baku ? `${t.baku.ask[baku.kind]} ${baku.about}` : `${t.notify.approval}\n${toolTitle(ask.title, t)}`;
  return { threadId: e.threadId, title, body, key: `approval:${ask.requestId}` };
}

const seen = new Set<string>();

/**
 * Shows a desktop notification while the window is in the background (Web Notification API).
 * Permission is asked the first time one would show. A click brings the window and the thread back.
 */
export function notifyAttention(a: Attention, open: (threadId: string) => void) {
  if (typeof Notification === "undefined" || document.hasFocus()) return;
  const { computerId } = getState();
  if (!computerId) return;
  const key = `${computerId}:${a.key}`;
  if (seen.has(key)) return;
  seen.add(key);
  const show = () => {
    // Permission may arrive after a switch. The original computer can notify us again.
    if (getState().computerId !== computerId) {
      seen.delete(key);
      return;
    }
    try {
      // It takes the place of the last one of the thread: in silence without `renotify`, which TypeScript does not know.
      const n = new Notification(a.title || "Yume", { body: a.body, tag: `${computerId}:${a.threadId}`, renotify: true } as NotificationOptions);
      n.onclick = () => {
        n.close();
        if (getState().computerId !== computerId) return;
        window.focus();
        open(a.threadId);
      };
    } catch {
      // notifications unavailable in this webview
    }
  };
  if (Notification.permission === "granted") show();
  else if (Notification.permission === "default") void Notification.requestPermission().then((p) => p === "granted" && show(), () => {});
}
