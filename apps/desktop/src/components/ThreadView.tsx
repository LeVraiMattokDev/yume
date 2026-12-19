import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cx } from "@yume/ui";
import type { Message, Thread } from "@yume/protocol";
import { formatDuration, formatTokens } from "../lib/format.ts";
import { displayPath } from "../lib/paths.ts";
import { renameThread, togglePanel, useApp } from "../state/store.ts";
import { Composer } from "./Composer.tsx";
import { QueueStrip } from "./QueueStrip.tsx";
import { IconAlert, IconArchive, IconBranch, IconDiff, IconTerminal } from "./icons.tsx";
import { modelLabel } from "./ModelPicker.tsx";
import { MessageView } from "./MessageView.tsx";

// xterm.js n'est chargé qu'à la première ouverture du terminal.
const TerminalPanel = lazy(() => import("./TerminalPanel.tsx").then((m) => ({ default: m.TerminalPanel })));

const EMPTY: Message[] = [];

/** Le thread vit sur une grande feuille « papier nuage » qui flotte sur le ciel. */
export function ThreadView({ thread, pickerOpen }: { thread: Thread; pickerOpen?: boolean }) {
  const messages = useApp((s) => s.messages[thread.id] ?? EMPTY);
  const providers = useApp((s) => s.providers);
  const usage = useApp((s) => s.lastUsage[thread.id]);
  const error = useApp((s) => s.turnErrors[thread.id]);
  const homeDir = useApp((s) => s.daemon?.homeDir);
  const panels = useApp((s) => s.panels);
  const changes = useApp((s) => s.git[thread.id]?.files.length ?? 0);
  const parent = useApp((s) => (thread.parentThreadId ? s.threads.find((t) => t.id === thread.parentThreadId) : undefined));
  const projectPath = useApp((s) => s.projects.find((p) => p.id === thread.projectId)?.path);
  const selection = useMemo(() => ({ providerId: thread.providerId, model: thread.model }), [thread.providerId, thread.model]);
  const label = modelLabel(providers, selection);
  const running = thread.status === "running";

  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  // Reste collé en bas pendant le streaming, sauf si l'utilisateur remonte lire.
  const lastRole = messages[messages.length - 1]?.role;
  useLayoutEffect(() => {
    if (lastRole === "user") stick.current = true;
  }, [lastRole, messages.length]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages, panels.terminal]);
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
          <Title thread={thread} />
          <p className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-ink-mute">
            {thread.worktree && (
              <span className="flex shrink-0 items-center gap-1 rounded-full bg-sky/10 px-2 py-px font-mono text-sky-ink" title={`Worktree isolé, depuis ${thread.worktree.baseRef}`}>
                <IconBranch width={12} height={12} />
                {thread.worktree.branch}
              </span>
            )}
            {thread.archivedAt && (
              <span className="flex shrink-0 items-center gap-1 rounded-full bg-cloud-line px-2 py-px text-ink-soft">
                <IconArchive width={12} height={12} />
                Clôturé
              </span>
            )}
            {/* Le worktree est signalé par sa branche ; on affiche le projet, plus parlant que le dossier technique. */}
            <span className="truncate" title={thread.cwd}>
              {displayPath(thread.worktree ? (projectPath ?? thread.cwd) : thread.cwd, homeDir)}
            </span>
            {parent && <span className="shrink-0 truncate">· sous-thread de « {parent.title} »</span>}
          </p>
        </div>
        <div className="shrink-0 text-right text-xs text-ink-mute">
          <div className="text-ink-soft">
            {label.provider}, {label.model}
          </div>
          {meta && <div>Dernier tour : {meta}</div>}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <ToolbarButton active={panels.terminal} onClick={() => togglePanel("terminal")} label="Terminal" shortcut="Ctrl+`">
            <IconTerminal width={18} height={18} />
          </ToolbarButton>
          <ToolbarButton active={panels.git} onClick={() => togglePanel("git")} label="Modifications git" shortcut="Ctrl+Maj+G" badge={changes || undefined}>
            <IconDiff width={18} height={18} />
          </ToolbarButton>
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
            <MessageView key={m.id} message={m} providerLabel={label.provider} cwd={thread.cwd} />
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

      <div className="mx-auto w-full max-w-[808px] px-6 pb-4">
        <QueueStrip threadId={thread.id} />
        <Composer
          selection={selection}
          mode={thread.mode}
          running={running}
          placeholder={
            thread.archivedAt
              ? "Thread clôturé : rouvre-le pour continuer"
              : running
                ? "Écris la suite : elle partira après ce tour"
                : "Réponds ou donne la suite"
          }
          pickerOpen={pickerOpen}
        />
      </div>

      {panels.terminal && (
        <div className="h-[34%] min-h-[180px] shrink-0 px-3 pb-3">
          <Suspense fallback={<div className="h-full rounded-[var(--radius-control)] bg-night" />}>
            <TerminalPanel thread={thread} />
          </Suspense>
        </div>
      )}
    </section>
  );
}

function Title({ thread }: { thread: Thread }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(thread.title);
  useEffect(() => setValue(thread.title), [thread.title]);
  const commit = () => {
    setEditing(false);
    const next = value.trim();
    if (next && next !== thread.title) void renameThread(thread.id, next);
    else setValue(thread.title);
  };
  return editing ? (
    <input
      autoFocus
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape") {
          setValue(thread.title);
          setEditing(false);
        }
      }}
      aria-label="Titre du thread"
      className="-mx-1 w-full rounded-md bg-cloud-line/70 px-1 text-lg font-medium text-ink outline-none"
    />
  ) : (
    <h1 className="truncate text-lg font-medium text-ink" onDoubleClick={() => setEditing(true)} title="Double-clic pour renommer">
      {thread.title}
    </h1>
  );
}

function ToolbarButton({
  active,
  onClick,
  label,
  shortcut,
  badge,
  children,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  shortcut: string;
  badge?: number;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-label={label}
      title={`${label} (${shortcut})`}
      className={cx(
        "relative grid size-9 place-items-center rounded-[var(--radius-chip)] transition-colors",
        active ? "bg-sky text-white shadow-[var(--shadow-ink-sm)]" : "text-ink-soft hover:bg-cloud-line hover:text-ink",
      )}
    >
      {children}
      {badge !== undefined && !active && (
        <span className="absolute -top-1 -right-1 grid h-4 min-w-4 place-items-center rounded-full bg-glow px-1 text-[0.625rem] font-semibold text-ink">{badge}</span>
      )}
    </button>
  );
}
