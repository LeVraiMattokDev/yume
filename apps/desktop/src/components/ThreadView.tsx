import { AgentMark } from "./AgentMark.tsx";
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cx } from "@yume/ui";
import type { Thread } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { hasMod } from "../lib/kbd.ts";
import { usePhone } from "../lib/phone.ts";
import { compactModel } from "../lib/models.ts";
import { displayPath } from "../lib/paths.ts";
import { FOCUS_COMPOSER_EVENT, isComposing, isTypingTarget } from "../lib/shortcuts.ts";
import { getState, openTool, renameThread, selectThread, togglePanel, useApp } from "../state/store.ts";
import { ComparisonChip } from "./ComparisonChip.tsx";
import { openMenuFrom } from "./ContextMenu.tsx";
import { Conversation, conversationMenu, revealConversation } from "./Conversation.tsx";
import { IconAgents, IconArchive, IconBranch, IconMore, IconPanel, IconTerminal } from "./icons.tsx";
import { SubagentDot } from "./SubagentDot.tsx";
import { modelLabel } from "./ModelPicker.tsx";
import { BackButton } from "./PhoneShell.tsx";
import { Tooltip } from "./Tooltip.tsx";

// xterm.js is only loaded the first time the terminal opens.
const TerminalPanel = lazy(() => import("./TerminalPanel.tsx").then((m) => ({ default: m.TerminalPanel })));

/** The conversation keeps a compact toolbar when tools share its space. */
export function ThreadView({ thread }: { thread: Thread }) {
  const t = useT();
  const providers = useApp((s) => s.providers);
  const homeDir = useApp((s) => s.daemon?.homeDir);
  const panels = useApp((s) => s.panels);
  const phone = usePhone();
  const changes = useApp((s) => s.git[thread.id]?.files.length ?? 0);
  const branch = useApp((s) => {
    const status = s.git[thread.id];
    return status?.isRepo ? status.branch ?? t.git.detached : thread.worktree?.branch;
  });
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

  // F2 renames the thread (not from the terminal, a dialog or a field, the message box aside).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key !== "F2" || hasMod(e)) return;
      const s = getState();
      if (s.screen || s.mcpOpen || document.querySelector('[role="dialog"]')) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (isTypingTarget(target) && !target?.matches("[data-composer]")) return;
      e.preventDefault();
      revealConversation();
      setRenaming(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <section ref={section} className="conversation-sheet flex h-full min-h-0 flex-col overflow-hidden rounded-panel bg-cloud shadow-[var(--shadow-ink-lg)]">
      <header className="flex items-center gap-4 border-b border-cloud-line px-7 pt-5 pb-4 @max-md/sheet:gap-1 @max-md/sheet:px-4 @max-md/sheet:py-3 phone:gap-1 phone:px-2 phone:pt-2 phone:pb-2">
        <BackButton className="text-ink-soft" />
        <div className="min-w-0 flex-1">
          <Title thread={thread} editing={renaming} setEditing={setRenaming} />
          <p className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-ink-mute">
            {(thread.status === "running" || thread.status === "compacting") && (
              <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-glow/20 px-2 py-px font-medium text-ink">
                <span aria-hidden className="size-1.5 shrink-0 animate-pulse rounded-full bg-glow motion-reduce:animate-none" />
                {thread.status === "compacting" ? t.thread.compactingStatus : t.thread.workingStatus}
              </span>
            )}
            {branch && (!phone || thread.worktree) && <Branch name={branch} base={thread.worktree?.baseRef} phone={phone} />}
            {archived && (
              <>
                <span className="flex shrink-0 items-center gap-1 rounded-full bg-cloud-line px-2 py-px text-ink-soft">
                  <IconArchive width={12} height={12} />
                  {t.common.archived}
                </span>
                {/* No composer to name them. */}
                <span className="shrink-0">
                  <AgentMark id={thread.providerId} size={14} /> {label.provider} {compactModel(label.provider, label.model)}
                </span>
              </>
            )}
            {projectName && <span className="max-w-1/2 shrink-0 truncate text-ink-soft">{projectName}</span>}
            {/* The worktree shows as its branch; the project path reads better than the technical folder, and gives way first. */}
            <span className="shrink-[99] truncate" title={thread.cwd}>
              {project?.scratch ? t.welcome.noProject : displayPath(thread.worktree ? (project?.path ?? thread.cwd) : thread.cwd, homeDir)}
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
        {/* A phone has no room for the terminal and the tools. */}
        <div className="flex shrink-0 items-center gap-1">
          <ToolbarButton active={panels.terminal} onClick={() => togglePanel("terminal")} label={t.thread.terminal} keys="Ctrl+`" className="phone:hidden">
            <IconTerminal width={18} height={18} />
          </ToolbarButton>
          <ToolbarButton
            className="phone:hidden"
            active={panels.tools}
            onClick={() => togglePanel("tools")}
            label={changes ? `${t.tools.label}, ${t.thread.changes(changes)}` : t.tools.label}
            caption={t.tools.label}
            keys="Mod+Alt+B"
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

/** The browser on a phone shows the branch but has no Git panel. */
function Branch({ name, base, phone }: { name: string; base?: string; phone: boolean }) {
  const t = useT();
  const description = base ? `${name}\n${t.thread.worktreeFrom(base)}` : name;
  const style = "flex min-w-0 items-center gap-1 rounded-full bg-sky/10 px-2 py-px font-mono text-sky-ink";
  const contents = <><IconBranch width={12} height={12} className="shrink-0" /><span className="truncate">{name}</span></>;
  if (phone) return <span className={style} title={description}>{contents}</span>;
  return (
    <Tooltip label={<span className="whitespace-pre-line wrap-anywhere">{t.tools.changes}{"\n"}{description}</span>} keys="Mod+Shift+G" side="bottom">
      <button type="button" data-git-branch aria-label={`${t.tools.changes}, ${description}`}
        onClick={() => openTool("git", false)} className={cx(style, "yume-item hover:bg-sky/20")}>
        {contents}
      </button>
    </Tooltip>
  );
}

/** The title is a button: a click or F2 renames it in place. */
function Title({ thread, editing, setEditing }: { thread: Thread; editing: boolean; setEditing: (v: boolean) => void }) {
  const t = useT();
  const [value, setValue] = useState(thread.title);
  const button = useRef<HTMLButtonElement>(null);
  /** What had the focus before: the message box when F2 was pressed there. */
  const from = useRef<HTMLElement | null>(null);
  const refocus = useRef(false);
  useEffect(() => setValue(thread.title), [thread.title]);
  useEffect(() => {
    if (!editing && refocus.current) {
      refocus.current = false;
      (from.current ?? button.current)?.focus();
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
      onFocus={(e) => {
        from.current = e.relatedTarget as HTMLElement | null;
        e.currentTarget.select();
      }}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (isComposing(e.nativeEvent)) return;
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
        title={`${thread.title}\n${t.thread.renameHint}`}
        className="-mx-1.5 min-w-0 cursor-text truncate rounded-chip px-1.5 text-left hover:bg-cloud-line/60"
      >
        {thread.title}
      </button>
    </h1>
  );
}

function ToolbarButton({
  active,
  onClick,
  label,
  keys,
  caption,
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
  caption?: string;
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
        {!menu && <span className="tool-name">{caption ?? label}</span>}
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
const TERMINAL_ROOM = 360;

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
        <span className={cx("h-1 w-12 rounded-full transition-colors", live !== null ? "bg-sky" : "bg-transparent group-hover:bg-cloud-shade group-focus-visible:bg-glow pointer-coarse:bg-cloud-shade")} />
      </div>
      <Suspense fallback={<div className="h-full rounded-[calc(var(--radius-panel)-0.75rem)] bg-night" />}>
        <TerminalPanel thread={thread} autoFocus={autoFocus} />
      </Suspense>
    </div>
  );
}

const NO_THREADS: Thread[] = [];

/** Sub-agents started from this thread (over MCP), live: state, agent when it is another one, one click to open. */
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
                <AgentMark id={child.providerId} size={14} />
                <SubagentDot thread={child} />
                <span className="min-w-0 truncate font-medium">{child.title}</span>
                {child.providerId !== thread.providerId && <span className="shrink-0 text-ink-mute">{agent.provider}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
