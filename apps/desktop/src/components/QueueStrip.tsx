import { useState } from "react";
import { removeQueued, sendQueuedNow, useApp } from "../state/store.ts";
import { IconClose, IconPaperclip } from "./icons.tsx";

/** Messages en attente : ils partiront l'un après l'autre à la fin du tour en cours. */
export function QueueStrip({ threadId }: { threadId: string }) {
  const queue = useApp((s) => s.queues[threadId]);
  const [error, setError] = useState<string | null>(null);
  if (!queue?.length) return null;

  const act = (fn: () => Promise<unknown>) => () => {
    setError(null);
    fn().catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  };

  return (
    <section aria-label="Messages en attente" className="mb-2 px-2">
      <p className="mb-1.5 px-1 text-2xs font-semibold tracking-wide text-ink-mute uppercase">
        En attente · {queue.length}
      </p>
      <ol className="space-y-1.5">
        {queue.map((q, i) => (
          <li
            key={q.id}
            className="flex items-center gap-2 rounded-[var(--radius-control)] bg-cloud-warm/80 py-1.5 pr-1.5 pl-3 text-sm text-ink shadow-[var(--shadow-ink-sm)] ring-1 ring-cloud-shade/60"
          >
            <span className="grid size-5 shrink-0 place-items-center rounded-full bg-sky/12 text-2xs font-semibold text-sky-ink">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate" title={q.text}>
              {q.text || "(pièces jointes)"}
            </span>
            {q.attachments.length > 0 && (
              <span className="flex shrink-0 items-center gap-0.5 text-2xs text-ink-mute" title={q.attachments.map((a) => a.name).join(", ")}>
                <IconPaperclip width={13} height={13} />
                {q.attachments.length}
              </span>
            )}
            <button
              type="button"
              onClick={act(() => sendQueuedNow(threadId, q.id))}
              className="shrink-0 rounded-[var(--radius-chip)] px-2 py-1 text-xs font-medium text-sky-ink transition-colors hover:bg-sky/10"
              title="Arrêter le tour en cours et envoyer ce message tout de suite"
            >
              Envoyer maintenant
            </button>
            <button
              type="button"
              onClick={act(() => removeQueued(threadId, q.id))}
              className="shrink-0 rounded-md p-1 text-ink-mute transition-colors hover:bg-cloud-line hover:text-ink"
              aria-label={`Retirer « ${q.text.slice(0, 40)} » de la file`}
            >
              <IconClose width={14} height={14} />
            </button>
          </li>
        ))}
      </ol>
      {error && <p className="mt-1 px-1 text-xs text-ember">{error}</p>}
    </section>
  );
}
