import { useState } from "react";
import { useT } from "../i18n/index.ts";
import { FOCUS_COMPOSER_EVENT } from "../lib/shortcuts.ts";
import { editQueued, removeQueued, sendQueuedNow, useApp } from "../state/store.ts";
import { IconBrush, IconClose, IconHand, IconPaperclip, IconPencil } from "./icons.tsx";

/** Queued messages: sent one after another once the current turn ends. */
export function QueueStrip({ threadId }: { threadId: string }) {
  const t = useT();
  const queue = useApp((s) => s.queues[threadId]);
  const [error, setError] = useState<string | null>(null);
  if (!queue?.length) return null;

  const act = (fn: () => Promise<unknown>) => () => {
    setError(null);
    fn().catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  };

  return (
    <section aria-label={t.queue.label} className="mb-2 px-2">
      <p className="mb-1.5 px-1 text-2xs font-semibold tracking-wide text-ink-mute uppercase">
        {t.queue.queued(queue.length)}
      </p>
      <ol className="space-y-1.5">
        {queue.map((q, i) => (
          <li
            key={q.id}
            className="yume-enter flex items-center gap-2 rounded-control bg-cloud-warm/80 py-1.5 pr-1.5 pl-3 text-sm text-ink shadow-[var(--shadow-ink-sm)] ring-1 ring-cloud-shade/60"
          >
            <span className="grid size-5 shrink-0 place-items-center rounded-full bg-sky/12 text-2xs font-semibold text-sky-ink">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate" title={q.text}>
              {q.text || t.queue.attachmentsOnly}
            </span>
            {q.design && (
              <span className="flex shrink-0 items-center gap-1 text-2xs text-ink-mute">
                <IconBrush width={13} height={13} />
                {t.design.kinds[q.design]}
              </span>
            )}
            {q.answerTo && (
              <span className="flex shrink-0 items-center gap-1 text-2xs text-ink-mute">
                <IconHand width={13} height={13} />
                {t.chatUi.answer}
              </span>
            )}
            {q.attachments.length > 0 && (
              <span className="flex shrink-0 items-center gap-0.5 text-2xs text-ink-mute" title={q.attachments.map((a) => a.name).join(", ")}>
                <IconPaperclip width={13} height={13} />
                {q.attachments.length}
              </span>
            )}
            <button
              type="button"
              onClick={act(() => sendQueuedNow(threadId, q.id))}
              className="shrink-0 rounded-chip px-2 py-1 text-xs font-medium text-sky-ink transition-colors hover:bg-sky/10 phone:py-2.5"
              title={t.queue.sendNowTitle}
            >
              {t.queue.sendNow}
            </button>
            <button
              type="button"
              onClick={act(async () => {
                await editQueued(threadId, q);
                window.dispatchEvent(new CustomEvent(FOCUS_COMPOSER_EVENT));
              })}
              className="grid size-6 shrink-0 place-items-center rounded-icon text-ink-mute transition-colors hover:bg-cloud-line hover:text-ink phone:size-9"
              aria-label={t.queue.edit(q.text.slice(0, 40))}
              title={t.message.edit}
            >
              <IconPencil width={14} height={14} />
            </button>
            <button
              type="button"
              onClick={act(() => removeQueued(threadId, q.id))}
              className="grid size-6 shrink-0 place-items-center rounded-icon text-ink-mute transition-colors hover:bg-cloud-line hover:text-ink phone:size-9"
              aria-label={t.queue.remove(q.text.slice(0, 40))}
            >
              <IconClose width={14} height={14} />
            </button>
          </li>
        ))}
      </ol>
      {error && (
        <p role="alert" className="yume-unfold mt-1 px-1 text-xs text-ember-ink">
          {error}
        </p>
      )}
    </section>
  );
}
