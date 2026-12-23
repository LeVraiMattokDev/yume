import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cx } from "@yume/ui";
import type { Thread, ThreadUsage } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { formatDuration, formatTokens, formatUsd } from "../lib/format.ts";
import { hasMod } from "../lib/kbd.ts";
import { usePhone } from "../lib/phone.ts";
import { compactModel } from "../lib/models.ts";
import { displayPath } from "../lib/paths.ts";
import { FOCUS_COMPOSER_EVENT, isTypingTarget } from "../lib/shortcuts.ts";
import { call, getState, renameThread, selectThread, togglePanel, useApp } from "../state/store.ts";
import { ComparisonChip } from "./ComparisonChip.tsx";
import { openMenuFrom } from "./ContextMenu.tsx";
import { Conversation, conversationMenu } from "./Conversation.tsx";
import { IconAgents, IconArchive, IconBranch, IconMore, IconPanel, IconPencil, IconTerminal } from "./icons.tsx";
import { SubagentDot } from "./SubagentDot.tsx";
import { modelLabel } from "./ModelPicker.tsx";
import { BackButton } from "./PhoneShell.tsx";
import { Tooltip } from "./Tooltip.tsx";

// xterm.js is only loaded the first time the terminal opens.
const TerminalPanel = lazy(() => import("./TerminalPanel.tsx").then((m) => ({ default: m.TerminalPanel })));

/** The thread lives on a large sheet of cloud paper floating on the sky. */
export function ThreadView({ thread }: { thread: Thread }) {
  const t = useT();
  const providers = useApp((s) => s.providers);
  const usage = useApp((s) => s.lastUsage[thread.id]);
  const homeDir = useApp((s) => s.daemon?.homeDir);
  const panels = useApp((s) => s.panels);
  const phone = usePhone();
  const changes = useApp((s) => s.git[thread.id]?.files.length ?? 0);
  const parent = useApp((s) => (thread.parentThreadId ? s.threads.find((t) => t.id === thread.parentThreadId) : undefined));
  const project = useApp((s) => s.projects.find((p) => p.id === thread.projectId));
  // The folder says which project it is, unless they go by different names.
  const projectName = project && !project.scratch && !project.path.endsWith(project.name) ? project.name : null;
  const label = modelLabel(providers, { providerId: thread.providerId, model: thread.model }, t);
  const archived = thread.archivedAt !== null;

  const section = useRef<HTMLElement>(null);
  const [renaming, setRenaming] = useState(false);

  // The terminal takes the focus when it is opened here, not when it comes along with the thread:
  // what is typed next is for the agent. Once hidden, it gives the focus back to the message box.
  const terminalAsked = useRef(false);
  useEffect(() => {
    if (!panels.terminal) {
      terminalAsked.current = true;
      return;
    }
    return () => {
      if (document.activeElement === document.body) window.dispatchEvent(new CustomEvent(FOCUS_COMPOSER_EVENT));
    };
  }, [panels.terminal]);

  // F2 renames the thread (not from the terminal, a field or a dialog).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key !== "F2" || hasMod(e)) return;
      const s = getState();
      if (s.screen || s.mcpOpen || document.querySelector('[role="dialog"]')) return;
      if (isTypingTarget(e.target instanceof HTMLElement ? e.target : null)) return;
      e.preventDefault();
      setRenaming(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <section ref={section} className="flex h-full min-h-0 flex-col overflow-hidden rounded-panel bg-cloud shadow-[var(--shadow-ink-lg)]">
      <header className="@container/header flex items-center gap-4 border-b border-cloud-line px-7 pt-5 pb-4 phone:gap-1 phone:px-2 phone:pt-2 phone:pb-2">
        <BackButton className="text-ink-soft" />
        <div className="min-w-0 flex-1">
          <Title thread={thread} editing={renaming} setEditing={setRenaming} />
          <p className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-ink-mute">
            {thread.worktree && (
              <span
                className="flex min-w-0 items-center gap-1 rounded-full bg-sky/10 px-2 py-px font-mono text-sky-ink"
                title={`${thread.worktree.branch}\n${t.thread.worktreeFrom(thread.worktree.baseRef)}`}
              >
                <IconBranch width={12} height={12} className="shrink-0" />
                <span className="truncate">{thread.worktree.branch}</span>
              </span>
            )}
            {archived && (
              <span className="flex shrink-0 items-center gap-1 rounded-full bg-cloud-line px-2 py-px text-ink-soft">
                <IconArchive width={12} height={12} />
                {t.common.archived}
              </span>
            )}
            {projectName && <span className="max-w-1/2 shrink-0 truncate text-ink-soft">{projectName}</span>}
            {/* The worktree shows as its branch; the project path reads better than the technical folder, and gives way first. */}
            <span className="shrink-[99] truncate" title={thread.cwd}>
              {displayPath(thread.worktree ? (project?.path ?? thread.cwd) : thread.cwd, homeDir)}
            </span>
            <ComparisonChip threadId={thread.id} />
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
        {/* A phone has no room for them, nor for the terminal and the tools. */}
        <HeaderMeta threadId={thread.id} provider={label.provider} model={label.model} usage={usage} />
        <div className="flex shrink-0 items-center gap-1">
          <ToolbarButton active={panels.terminal} onClick={() => togglePanel("terminal")} label={t.thread.terminal} keys="Ctrl+`" className="phone:hidden">
            <IconTerminal width={18} height={18} />
          </ToolbarButton>
          <ToolbarButton
            className="phone:hidden"
            active={panels.tools}
            onClick={() => togglePanel("tools")}
            label={changes ? `${t.tools.label}, ${t.thread.changes(changes)}` : t.tools.label}
            badge={changes || undefined}
          >
            <IconPanel width={18} height={18} />
          </ToolbarButton>
          <ToolbarButton active={false} onClick={(e) => openMenuFrom(e.currentTarget, t.thread.more, conversationMenu(thread, label.provider, t))} label={t.thread.more} menu>
            <IconMore width={18} height={18} />
          </ToolbarButton>
        </div>
      </header>
      <Subagents thread={thread} />

      <Conversation thread={thread} />

      {panels.terminal && !phone && <TerminalArea thread={thread} section={section} autoFocus={terminalAsked.current} />}
    </section>
  );
}

/** Agent and model (as the composer writes them), the last reply's cost, the thread totals on hover. */
function HeaderMeta({ threadId, provider, model, usage }: { threadId: string; provider: string; model: string; usage?: { outputTokens?: number; durationMs?: number } }) {
  const t = useT();
  const [totals, setTotals] = useState<ThreadUsage | null>(null);
  useEffect(() => {
    let live = true;
    // An older daemon has no totals: the last reply alone shows.
    call("threads.usage", { threadId }).then(
      (u) => live && setTotals(u),
      () => live && setTotals(null),
    );
    return () => {
      live = false;
    };
  }, [threadId, usage]);

  const last = [formatTokens(usage?.outputTokens) && t.thread.tokens(formatTokens(usage?.outputTokens)!), formatDuration(usage?.durationMs)].filter(Boolean).join(", ");
  const total = totals && totals.turns > 0 ? totals : null;
  const meta = last || (total?.outputTokens ? t.thread.tokens(formatTokens(total.outputTokens)!) : "");
  const tip = total && (
    <span className="block text-left">
      <span className="block font-medium">{t.thread.totalTitle(total.turns)}</span>
      <span className="block">{t.thread.totalTokens(formatTokens(total.inputTokens + total.cacheReadTokens + total.cacheWriteTokens)!, formatTokens(total.outputTokens)!)}</span>
      {total.costUsd !== null && <span className="block">{t.thread.totalCost(formatUsd(total.costUsd))}</span>}
    </span>
  );
  const body = (
    <div className="hidden shrink-0 text-right text-xs text-ink-mute @md/header:block" tabIndex={tip ? 0 : undefined}>
      <div className="text-ink-soft" title={`${provider}, ${model}`}>
        {provider} {compactModel(provider, model)}
      </div>
      {meta && <div className="tabular-nums">{meta}</div>}
    </div>
  );
  return tip ? (
    <Tooltip label={tip} side="bottom">
      {body}
    </Tooltip>
  ) : (
    body
  );
}

/** The title is a button: a click or F2 renames it in place. */
function Title({ thread, editing, setEditing }: { thread: Thread; editing: boolean; setEditing: (v: boolean) => void }) {
  const t = useT();
  const [value, setValue] = useState(thread.title);
  const button = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  useEffect(() => setValue(thread.title), [thread.title]);
  useEffect(() => {
    if (!editing && refocus.current) {
      refocus.current = false;
      button.current?.focus();
    }
  }, [editing]);
  const commit = () => {
    setEditing(false);
    const next = value.trim();
    if (next && next !== thread.title) void renameThread(thread.id, next).catch(() => setValue(thread.title));
    else setValue(thread.title);
  };
  return editing ? (
    <input
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          refocus.current = true;
          commit();
        } else if (e.key === "Escape") {
          // Escape cancels the rename and never reaches the agent.
          e.preventDefault();
          e.stopPropagation();
          refocus.current = true;
          setValue(thread.title);
          setEditing(false);
        }
      }}
      maxLength={200}
      aria-label={t.thread.title}
      className="-mx-1.5 w-[calc(100%+0.75rem)] rounded-chip bg-cloud-warm px-1.5 text-lg font-semibold tracking-[-0.005em] text-ink ring-2 ring-glow outline-none"
    />
  ) : (
    <h1 className="flex min-w-0 text-lg font-semibold tracking-[-0.005em] text-ink">
      <button
        ref={button}
        type="button"
        onClick={() => setEditing(true)}
        title={t.thread.renameHint}
        className="group -mx-1.5 flex min-w-0 items-center gap-1.5 rounded-chip px-1.5 text-left hover:bg-cloud-line/60"
      >
        <span className="truncate">{thread.title}</span>
        <IconPencil width={15} height={15} className="shrink-0 text-ink-mute opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
      </button>
    </h1>
  );
}

function ToolbarButton({
  active,
  onClick,
  label,
  keys,
  badge,
  menu,
  className,
  children,
}: {
  className?: string;
  active: boolean;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  label: string;
  keys?: string;
  badge?: number;
  menu?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Tooltip label={label} keys={keys} side="bottom">
      <button
        type="button"
        onClick={onClick}
        aria-pressed={menu ? undefined : active}
        aria-haspopup={menu ? "menu" : undefined}
        aria-label={label}
        className={cx(
          "yume-press relative grid size-9 place-items-center rounded-chip transition-colors",
          active ? "bg-sky text-white shadow-[var(--shadow-ink-sm)]" : "text-ink-soft hover:bg-cloud-line hover:text-ink data-[menu-open]:bg-cloud-line",
          className,
        )}
      >
        {children}
        {badge !== undefined && !active && (
          <span className="absolute -top-1 -right-1 grid h-4 min-w-4 place-items-center rounded-full bg-glow px-1 text-[0.6875rem] font-semibold text-night-deep">{badge}</span>
        )}
      </button>
    </Tooltip>
  );
}

const TERMINAL_KEY = "yume.terminalHeight";
const TERMINAL_MIN = 160;
/** Room kept above the terminal for the header, a few messages and the composer. */
const TERMINAL_ROOM = 300;

function readTerminalHeight(): number | null {
  try {
    const saved = Number(localStorage.getItem(TERMINAL_KEY));
    return Number.isFinite(saved) && saved > 0 ? saved : null;
  } catch {
    return null;
  }
}

/** Terminal height within the thread: at least TERMINAL_MIN, never over what leaves the conversation room. */
function clampTerminalHeight(height: number, sectionHeight: number): number {
  return Math.round(Math.max(TERMINAL_MIN, Math.min(height, sectionHeight - TERMINAL_ROOM)));
}

/** The terminal under the thread, resized from its top edge (drag, or arrow keys when focused). */
function TerminalArea({ thread, section, autoFocus }: { thread: Thread; section: React.RefObject<HTMLElement | null>; autoFocus: boolean }) {
  const t = useT();
  const [saved, setSaved] = useState(readTerminalHeight);
  const [live, setLive] = useState<number | null>(null);
  const [sectionHeight, setSectionHeight] = useState(0);
  const drag = useRef<{ y: number; height: number } | null>(null);

  useLayoutEffect(() => {
    const el = section.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setSectionHeight(el.clientHeight));
    observer.observe(el);
    setSectionHeight(el.clientHeight);
    return () => observer.disconnect();
  }, [section]);

  const fallback = sectionHeight * 0.34;
  const height = sectionHeight ? clampTerminalHeight(live ?? saved ?? fallback, sectionHeight) : null;
  const resize = (value: number) => {
    const next = clampTerminalHeight(value, sectionHeight);
    setSaved(next);
    try {
      localStorage.setItem(TERMINAL_KEY, String(next));
    } catch {
      // storage unavailable: height not remembered
    }
  };

  return (
    <div className="relative shrink-0 px-3 pb-3" style={height ? { height } : { height: "34%", minHeight: TERMINAL_MIN }}>
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={t.terminal.resize}
        aria-valuenow={height ?? undefined}
        aria-valuemin={TERMINAL_MIN}
        aria-valuemax={Math.max(TERMINAL_MIN, sectionHeight - TERMINAL_ROOM)}
        tabIndex={0}
        title={t.terminal.resize}
        onPointerDown={(e) => {
          if (!height) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { y: e.clientY, height };
          setLive(height);
        }}
        onPointerMove={(e) => {
          if (drag.current) setLive(clampTerminalHeight(drag.current.height + drag.current.y - e.clientY, sectionHeight));
        }}
        onPointerUp={(e) => {
          if (!drag.current) return;
          resize(drag.current.height + drag.current.y - e.clientY);
          drag.current = null;
          setLive(null);
        }}
        onLostPointerCapture={() => {
          drag.current = null;
          setLive(null);
        }}
        onDoubleClick={() => resize(fallback)}
        onKeyDown={(e) => {
          if (!height) return;
          if (e.key === "ArrowUp") resize(height + 24);
          else if (e.key === "ArrowDown") resize(height - 24);
          else return;
          e.preventDefault();
        }}
        className="group absolute -top-1.5 right-3 left-3 z-10 flex h-3 cursor-row-resize items-center justify-center outline-none"
      >
        <span className={cx("h-1 w-12 rounded-full transition-colors", live !== null ? "bg-sky" : "bg-transparent group-hover:bg-cloud-shade group-focus-visible:bg-glow")} />
      </div>
      <Suspense fallback={<div className="h-full rounded-[calc(var(--radius-panel)-0.75rem)] bg-night" />}>
        <TerminalPanel thread={thread} autoFocus={autoFocus} />
      </Suspense>
    </div>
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
    <nav aria-label={t.subagents.title} className="flex items-center gap-2 border-b border-cloud-line px-7 py-2 phone:px-3">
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
                  "yume-press flex max-w-[260px] items-center gap-2 rounded-chip bg-cloud-warm px-2.5 py-1 text-xs text-ink ring-1 ring-cloud-shade hover:bg-cloud-line hover:ring-sky/40",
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
