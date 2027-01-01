import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useT } from "../i18n/index.ts";
import { attempt, call, useApp } from "../state/store.ts";
import { Modal, Toggle } from "./Modal.tsx";

/** Whether the agent of this thread may use the other providers, and the way to the note it gets about them. */
export function ThreadAgents({ threadId, onShowNote }: { threadId: string; onShowNote: () => void }) {
  const own = useApp((s) => s.threads.find((x) => x.id === threadId)?.crossProvider !== false);
  // Absent on an older daemon: it knows neither the setting nor the note.
  const everywhere = useApp((s) => s.settings?.crossProvider);
  const connected = useApp((s) => s.connection.state === "open");
  const t = useT();
  if (everywhere === undefined) return null;
  return (
    <div className="border-t border-cloud-line px-4 pt-3 pb-2">
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="block text-sm font-medium text-ink">{t.settings.crossProvider}</span>
          {!everywhere && <span className="block text-xs text-ink-mute">{t.agentNote.off}</span>}
        </span>
        <Toggle
          checked={everywhere && own}
          disabled={!everywhere || !connected}
          onChange={(on) => attempt(call("threads.update", { threadId, crossProvider: on }))}
          label={t.settings.crossProvider}
        />
      </div>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={onShowNote}
        className="-ml-2 mt-1 rounded-chip px-2 py-1 text-xs font-medium text-sky-ink transition-colors hover:bg-sky/10 pointer-coarse:py-2.5"
      >
        {t.agentNote.show}
      </button>
    </div>
  );
}

/** The note the thread's next turn goes with, as the agent reads it. */
export function AgentNote({ threadId, onClose }: { threadId: string; onClose: () => void }) {
  /** Undefined while asked; null: this agent gets none. */
  const [note, setNote] = useState<string | null>();
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState(0);
  const t = useT();
  useEffect(() => {
    let gone = false;
    setFailed(false);
    call("threads.agentNote", { threadId }).then(
      ({ text }) => {
        if (!gone) setNote(text);
      },
      () => {
        if (!gone) setFailed(true);
      },
    );
    return () => {
      gone = true;
    };
  }, [threadId, asked]);
  return createPortal(
    <Modal title={t.agentNote.show} onClose={onClose}>
      {failed ? (
        <div role="alert" className="flex items-center justify-between gap-3 text-sm text-ink">
          <p className="min-w-0">{t.agentNote.failed}</p>
          <button type="button" onClick={() => setAsked((n) => n + 1)} className="shrink-0 rounded-chip px-3 py-1.5 font-medium text-sky-ink hover:bg-sky/10 pointer-coarse:py-2.5">
            {t.common.retry}
          </button>
        </div>
      ) : note === undefined ? (
        <p role="status" className="text-sm text-ink-mute">
          {t.common.loading}
        </p>
      ) : (
        <pre className="font-sans text-sm leading-relaxed whitespace-pre-wrap text-ink wrap-anywhere">{note ?? t.agentNote.none}</pre>
      )}
    </Modal>,
    document.body,
  );
}
