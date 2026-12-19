import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import type { Message, Thread } from "@yume/protocol";
import { formatDuration, formatTokens } from "../lib/format.ts";
import { useApp } from "../state/store.ts";
import { Composer } from "./Composer.tsx";
import { IconAlert } from "./icons.tsx";
import { modelLabel } from "./ModelPicker.tsx";
import { MessageView } from "./MessageView.tsx";

const EMPTY: Message[] = [];

/** Le thread vit sur une grande feuille « papier nuage » qui flotte sur le ciel. */
export function ThreadView({ thread, pickerOpen }: { thread: Thread; pickerOpen?: boolean }) {
  const messages = useApp((s) => s.messages[thread.id] ?? EMPTY);
  const providers = useApp((s) => s.providers);
  const projects = useApp((s) => s.projects);
  const usage = useApp((s) => s.lastUsage[thread.id]);
  const error = useApp((s) => s.turnErrors[thread.id]);
  const project = projects.find((p) => p.id === thread.projectId);
  const selection = useMemo(() => ({ providerId: thread.providerId, model: thread.model }), [thread.providerId, thread.model]);
  const label = modelLabel(providers, selection);
  const running = thread.status === "running";

  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  // Reste collé en bas pendant le streaming, sauf si l'utilisateur remonte lire.
  const lastRole = messages[messages.length - 1]?.role;
  useLayoutEffect(() => {
    // Un nouveau message de l'utilisateur ramène toujours en bas.
    if (lastRole === "user") stick.current = true;
  }, [lastRole, messages.length]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages]);
  useEffect(() => {
    stick.current = true;
  }, [thread.id]);

  const meta = [formatTokens(usage?.outputTokens) && `${formatTokens(usage?.outputTokens)} jetons`, formatDuration(usage?.durationMs)]
    .filter(Boolean)
    .join(", ");

  return (
    <section className="flex h-full min-h-0 flex-col overflow-hidden rounded-[var(--radius-panel)] bg-cloud shadow-[var(--shadow-ink-lg)]">
      <header className="flex items-center gap-4 border-b border-cloud-line px-7 pt-5 pb-4">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-medium text-ink">{thread.title}</h1>
          <p className="truncate text-xs text-ink-mute" title={project?.path}>
            {project?.path}
          </p>
        </div>
        <div className="shrink-0 text-right text-xs text-ink-mute">
          <div className="text-ink-soft">
            {label.provider}, {label.model}
          </div>
          {meta && <div>Dernier tour : {meta}</div>}
        </div>
      </header>

      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="yume-scroll min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]"
      >
        <div className="mx-auto max-w-[760px] space-y-7 px-7 pt-8 pb-10">
          {messages.map((m) => (
            <MessageView key={m.id} message={m} providerLabel={label.provider} cwd={project?.path} />
          ))}
          {error && !running && (
            <div role="alert" className="flex gap-3 rounded-[var(--radius-control)] bg-ember/8 px-4 py-3 text-sm text-ink ring-1 ring-ember/25">
              <IconAlert className="mt-0.5 shrink-0 text-ember" />
              <div>
                <p className="font-medium">Le tour s'est arrêté.</p>
                <p className="mt-0.5 text-ink-soft">{error}</p>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="mx-auto w-full max-w-[808px] px-6 pb-5">
        <Composer selection={selection} running={running} placeholder="Réponds ou donne la suite" pickerOpen={pickerOpen} />
      </div>
    </section>
  );
}
