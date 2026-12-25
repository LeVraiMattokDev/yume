import type { DaemonEvent, PushLocale } from "@yume/protocol";
import type { DeviceService, PushTarget } from "./devices.ts";
import type { Store } from "./store.ts";

/** Hands notifications to Apple and Google for the mobile app. */
const EXPO_PUSH = "https://exp.host/--/api/v2/push/send";
/** The most the service takes at once. */
const BATCH = 100;

const TEXTS: Record<PushLocale, Record<Kind, string>> = {
  en: { approval: "Needs your permission", finished: "Finished", failed: "Stopped on an error" },
  fr: { approval: "A besoin de votre autorisation", finished: "Terminé", failed: "Arrêté par une erreur" },
  de: { approval: "Braucht Ihre Erlaubnis", finished: "Fertig", failed: "Durch einen Fehler gestoppt" },
  es: { approval: "Necesita tu permiso", finished: "Terminado", failed: "Detenido por un error" },
};

type Kind = "approval" | "finished" | "failed";

export interface PushMessage {
  to: string;
  title: string;
  body: string;
  /** The phone may be paired with several computers. */
  data: { threadId: string; computerId: string };
  sound: "default";
  priority: "high";
  channelId: "approvals" | "replies";
}

/**
 * Tells the phones whose app is closed that an agent waits or is done. A notification goes through
 * Expo, then Apple or Google: it holds the title of the thread, never what was said, run or asked.
 */
export class PushService {
  /** Requests already announced: the list comes whole each time it changes. */
  private told = new Map<string, Set<string>>();

  constructor(private readonly deps: { store: Store; devices: DeviceService; /** Whether messages wait for the turn to end. */ queued: (threadId: string) => boolean; fetch?: typeof fetch }) {}

  onEvent(event: DaemonEvent) {
    if (event.type === "thread.approvals") {
      const told = this.told.get(event.threadId);
      const ids = event.approvals.map((a) => a.requestId);
      if (ids.length) this.told.set(event.threadId, new Set(ids));
      else this.told.delete(event.threadId);
      if (ids.some((id) => !told?.has(id))) this.notify(event.threadId, "approval");
    } else if (event.type === "turn.completed" && !event.interrupted && !this.deps.queued(event.threadId)) this.notify(event.threadId, "finished");
    else if (event.type === "turn.failed") this.notify(event.threadId, "failed");
  }

  private notify(threadId: string, kind: Kind) {
    const thread = this.deps.store.getThread(threadId);
    if (!thread) return;
    // The thread that started a sub-agent tells when all is done. A Baku has no screen in the app.
    if (thread.bakuId || (kind !== "approval" && thread.parentThreadId)) return;
    const { devices } = this.deps;
    const targets = devices.pushTargets().filter((d) => (kind === "approval" ? d.pushApprovals : d.pushFinished));
    const messageFor = (d: PushTarget): PushMessage => ({
      to: d.pushToken,
      title: thread.title,
      body: TEXTS[d.pushLocale][kind],
      data: { threadId, computerId: devices.computerId },
      sound: "default",
      priority: "high",
      channelId: kind === "approval" ? "approvals" : "replies",
    });
    const messages = targets.filter((d) => !devices.isOnline(d.id)).map(messageFor);
    for (let i = 0; i < messages.length; i += BATCH) void this.send(messages.slice(i, i + BATCH));
    // An open app shows it itself, unless its phone is gone without a word.
    for (const d of targets.filter((d) => devices.isOnline(d.id))) {
      void devices.isThere(d.id).then((there) => {
        const answered = kind === "approval" && !this.told.has(threadId);
        if (!there && !answered) void this.send([messageFor(d)]);
      });
    }
  }

  private async send(messages: PushMessage[]) {
    try {
      const res = await (this.deps.fetch ?? fetch)(EXPO_PUSH, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(messages),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { data = [] } = (await res.json()) as { data?: { status: string; message?: string; details?: { error?: string } }[] };
      data.forEach((ticket, i) => {
        if (ticket.status !== "error") return;
        if (ticket.details?.error === "DeviceNotRegistered") this.deps.devices.dropPushToken(messages[i]!.to);
        else console.error(`[push] ${ticket.message ?? ticket.details?.error}`);
      });
    } catch (err) {
      // The app shows it all once opened: nothing is sent again.
      console.error(`[push] ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
