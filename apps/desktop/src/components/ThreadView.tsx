import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cx } from "@yume/ui";
import type { Message, Thread } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { formatDuration, formatTokens } from "../lib/format.ts";
import { displayPath } from "../lib/paths.ts";
import { openTool, renameThread, selectThread, togglePanel, useApp } from "../state/store.ts";
import { Composer } from "./Composer.tsx";
import { QueueStrip } from "./QueueStrip.tsx";
import { IconAgents, IconAlert, IconArchive, IconBranch, IconDiff, IconPanel, IconTerminal } from "./icons.tsx";
import { SubagentDot } from "./SubagentDot.tsx";
import { modelLabel } from "./ModelPicker.tsx";
import { MessageView } from "./MessageView.tsx";

// xterm.js is only loaded the first time the terminal opens.
const TerminalPanel = lazy(() => import("./TerminalPanel.tsx").then((m) => ({ default: m.TerminalPanel })));

const EMPTY: Message[] = [];

/** The thread lives on a large sheet of cloud paper floating on the sky. */
export function ThreadView({ thread, pickerOpen }: { thread: Thread; pickerOpen?: boolean }) {
  const t = useT();
  const messages = useApp((s) => s.messages[thread.id] ?? EMPTY);
  const providers = useApp((s) => s.providers);
  const usage = useApp((s) => s.lastUsage[thread.id]);
  const error = useApp((s) => s.turnErrors[thread.id]);
  const homeDir = useApp((s) => s.daemon?.homeDir);
  const panels = useApp((s) => s.panels);
  const tool = useApp((s) => s.tool);
  const changes = useApp((s) => s.git[thread.id]?.files.length ?? 0);
  const parent = useApp((s) => (thread.parentThreadId ? s.threads.find((t) => t.id === thread.parentThreadId) : undefined));
  const projectPath = useApp((s) => s.projects.find((p) => p.id === thread.projectId)?.path);
  const selection = useMemo(() => ({ providerId: thread.providerId, model: thread.model }), [thread.providerId, thread.model]);
  const label = modelLabel(providers, selection, t);
  const running = thread.status === "running";

  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  // Stick to the bottom while streaming, unless the user scrolls up to read.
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

  const meta = [formatTokens(usage?.outputTokens) && t.thread.tokens(formatTokens(usage?.outputTokens)!), formatDuration(usage?.durationMs)]
    .filter(Boolean)
    .join(", ");

  return (
    <section className="flex h-full min-h-0 flex-col overflow-hidden rounded-panel bg-cloud shadow-[var(--shadow-ink-lg)]">
      <header className="flex items-center gap-4 border-b border-cloud-line px-7 pt-5 pb-4">
        <div className="min-w-0 flex-1">
          <Title thread={thread} />
          <p className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-ink-mute">
            {thread.worktree && (
              <span className="flex shrink-0 items-center gap-1 rounded-full bg-sky/10 px-2 py-px font-mono text-sky-ink" title={t.thread.worktreeFrom(thread.worktree.baseRef)}>
                <IconBranch width={12} height={12} />
                {thread.worktree.branch}
              </span>
            )}
            {thread.archivedAt && (
              <span className="flex shrink-0 items-center gap-1 rounded-full bg-cloud-line px-2 py-px text-ink-soft">
                <IconArchive width={12} height={12} />
                {t.common.archived}
              </span>
            )}
            {/* The worktree shows as its branch; the project path reads better than the technical folder. */}
            <span className="truncate" title={thread.cwd}>
              {displayPath(thread.worktree ? (projectPath ?? thread.cwd) : thread.cwd, homeDir)}
            </span>
            {parent && (
              <button
                type="button"
                onClick={() => void selectThread(parent.id)}
                className="flex min-w-0 shrink items-center gap-1 rounded-full bg-cloud-line px-2 py-px text-ink-soft hover:bg-cloud-shade hover:text-ink"
                title={t.subagents.openParent}
              >
                <IconAgents width={12} height={12} className="shrink-0" />
                <span className="truncate">{parent.title}</span>
              </button>
            )}
          </p>
        </div>
        <div className="shrink-0 text-right text-xs text-ink-mute">
          <div className="text-ink-soft">
            {label.provider}, {label.model}
          </div>
          {meta && <div>{meta}</div>}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <ToolbarButton active={panels.terminal} onClick={() => togglePanel("terminal")} label={t.thread.terminal} shortcut="Ctrl+`">
            <IconTerminal width={18} height={18} />
          </ToolbarButton>
          <ToolbarButton active={panels.tools && tool === "git"} onClick={() => openTool("git")} label={t.thread.gitChanges} shortcut="Ctrl+Shift+G" badge={changes || undefined}>
            <IconDiff width={18} height={18} />
          </ToolbarButton>
          <ToolbarButton active={panels.tools} onClick={() => togglePanel("tools")} label={t.tools.label}>
            <IconPanel width={18} height={18} />
          </ToolbarButton>
        </div>
      </header>
      <Subagents thread={thread} />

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
            <div role="alert" className="flex gap-3 rounded-control bg-ember/8 px-4 py-3 text-sm text-ink ring-1 ring-ember/25">
              <IconAlert className="mt-0.5 shrink-0 text-ember" />
              <p className="text-ink-soft">{error}</p>
            </div>
          )}
        </div>
      </div>

      <div className="mx-auto w-full max-w-[808px] px-6 pb-4">
        <QueueStrip threadId={thread.id} />
        <Composer
          selection={selection}
          mode={thread.mode}
          effort={thread.effort ?? null}
          running={running}
          placeholder={
            thread.archivedAt
              ? t.common.archived
              : running
                ? t.thread.queueFollowUp
                : t.thread.reply
          }
          pickerOpen={pickerOpen}
        />
      </div>

      {panels.terminal && (
        <div className="h-[34%] min-h-[180px] shrink-0 px-3 pb-3">
          <Suspense fallback={<div className="h-full rounded-control bg-night" />}>
            <TerminalPanel thread={thread} />
          </Suspense>
        </div>
      )}
    </section>
  );
}

function Title({ thread }: { thread: Thread }) {
  const t = useT();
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
      aria-label={t.thread.title}
      className="-mx-1 w-full rounded-chip bg-cloud-line/70 px-1 text-lg font-medium text-ink outline-none"
    />
  ) : (
    <h1 className="truncate text-lg font-semibold tracking-[-0.005em] text-ink" onDoubleClick={() => setEditing(true)} title={t.thread.renameHint}>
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
  shortcut?: string;
  badge?: number;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-label={label}
      title={shortcut ? `${label} (${shortcut})` : label}
      className={cx(
        "yume-press relative grid size-9 place-items-center rounded-chip transition-colors",
        active ? "bg-sky text-white shadow-[var(--shadow-ink-sm)]" : "text-ink-soft hover:bg-cloud-line hover:text-ink",
      )}
    >
      {children}
      {badge !== undefined && !active && (
        <span className="absolute -top-1 -right-1 grid h-4 min-w-4 place-items-center rounded-full bg-glow px-1 text-[0.6875rem] font-semibold text-ink">{badge}</span>
      )}
    </button>
  );
}

const NO_THREADS: Thread[] = [];

/** Sub-agents started from this thread (over MCP), live: state, agent, one click to open. */
function Subagents({ thread }: { thread: Thread }) {
  const t = useT();
  const all = useApp((s) => s.threads);
  const providers = useApp((s) => s.providers);
  const children = useMemo(() => {
    const list = all.filter((x) => x.parentThreadId === thread.id);
    return list.length ? list.sort((a, b) => a.createdAt - b.createdAt) : NO_THREADS;
  }, [all, thread.id]);
  if (!children.length) return null;
  const running = children.filter((x) => x.status === "running").length;

  return (
    <nav aria-label={t.subagents.title} className="flex items-center gap-2 border-b border-cloud-line px-7 py-2">
      <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-ink-mute" title={t.subagents.count(children.length, running)}>
        <IconAgents width={15} height={15} />
        {t.subagents.title}
      </span>
      <ul className="yume-scroll flex min-w-0 flex-1 gap-1.5 overflow-x-auto py-0.5">
        {children.map((child) => {
          const agent = modelLabel(providers, { providerId: child.providerId, model: child.model }, t);
          return (
            <li key={child.id} className="shrink-0">
              <button
                type="button"
                onClick={() => void selectThread(child.id)}
                title={`${child.title} (${agent.provider}, ${agent.model})`}
                className={cx(
                  "yume-press flex max-w-[260px] items-center gap-2 rounded-chip bg-cloud-warm px-2.5 py-1 text-xs text-ink ring-1 ring-cloud-shade hover:bg-white hover:ring-sky/40",
                  child.archivedAt !== null && "opacity-60",
                )}
              >
                <SubagentDot thread={child} />
                <span className="min-w-0 truncate font-medium">{child.title}</span>
                <span className="shrink-0 text-ink-mute">{agent.provider}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
