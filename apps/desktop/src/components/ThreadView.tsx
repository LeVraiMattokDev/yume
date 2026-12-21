import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cx } from "@yume/ui";
import type { Message, Thread, ThreadUsage } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { copyText } from "../lib/clipboard.ts";
import { findRanges, stepMatch } from "../lib/find.ts";
import { formatDuration, formatTokens, formatUsd } from "../lib/format.ts";
import { hasMod, kbd } from "../lib/kbd.ts";
import { useMessageJump } from "../lib/message-jump.ts";
import { compactModel } from "../lib/models.ts";
import { EXIT_MS, prefersReducedMotion } from "../lib/presence.ts";
import { displayPath } from "../lib/paths.ts";
import { FOCUS_COMPOSER_EVENT, isTypingTarget } from "../lib/shortcuts.ts";
import { exportFileName, threadToMarkdown } from "../lib/thread-markdown.ts";
import { call, getState, renameThread, reopenThread, selectThread, send, togglePanel, useApp } from "../state/store.ts";
import { ApprovalCards } from "./ApprovalCards.tsx";
import { Composer } from "./Composer.tsx";
import { CompactionStrip } from "./ContextGauge.tsx";
import { openMenuFrom } from "./ContextMenu.tsx";
import { QueueStrip } from "./QueueStrip.tsx";
import {
  IconAgents,
  IconAlert,
  IconArchive,
  IconArrowDown,
  IconBranch,
  IconChevron,
  IconClipboard,
  IconClose,
  IconCopy,
  IconDownload,
  IconMore,
  IconPanel,
  IconPencil,
  IconRefresh,
  IconSearch,
  IconTerminal,
  IconUnarchive,
} from "./icons.tsx";
import { SubagentDot } from "./SubagentDot.tsx";
import { modelLabel } from "./ModelPicker.tsx";
import { MessageView } from "./MessageView.tsx";
import { Tooltip } from "./Tooltip.tsx";

// xterm.js is only loaded the first time the terminal opens.
const TerminalPanel = lazy(() => import("./TerminalPanel.tsx").then((m) => ({ default: m.TerminalPanel })));

const EMPTY: Message[] = [];

/** Text of a user message, as Retry sends it again. */
const userText = (m: Message) =>
  m.parts
    .map((p) => (p.kind === "text" ? p.text : ""))
    .join("\n")
    .trim();

/** The thread lives on a large sheet of cloud paper floating on the sky. */
/** How close to the bottom counts as "at the bottom" again, to follow the reply. */
const FOLLOW_PX = 4;

export function ThreadView({ thread, pickerOpen }: { thread: Thread; pickerOpen?: boolean }) {
  const t = useT();
  const loaded = useApp((s) => s.messages[thread.id]);
  const messages = loaded ?? EMPTY;
  const loadError = useApp((s) => s.loadErrors[thread.id]);
  const providers = useApp((s) => s.providers);
  const usage = useApp((s) => s.lastUsage[thread.id]);
  const error = useApp((s) => (thread.status === "error" ? s.turnErrors[thread.id] : undefined));
  const homeDir = useApp((s) => s.daemon?.homeDir);
  const panels = useApp((s) => s.panels);
  const changes = useApp((s) => s.git[thread.id]?.files.length ?? 0);
  const parent = useApp((s) => (thread.parentThreadId ? s.threads.find((t) => t.id === thread.parentThreadId) : undefined));
  const projectPath = useApp((s) => s.projects.find((p) => p.id === thread.projectId)?.path);
  const selection = useMemo(() => ({ providerId: thread.providerId, model: thread.model }), [thread.providerId, thread.model]);
  const label = modelLabel(providers, selection, t);
  const running = thread.status === "running";
  const compacting = thread.status === "compacting";
  const archived = thread.archivedAt !== null;

  const section = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [atBottom, setAtBottom] = useState(true);
  const [renaming, setRenaming] = useState(false);
  const [findOpen, setFindOpen] = useState(false);

  const measure = useCallback(() => {
    const el = scroller.current;
    if (el) setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
  }, []);

  const unstick = useCallback(() => {
    stick.current = false;
  }, []);

  // Follow the reply while it grows. Only the user lets go: scrolling up (wheel, keys, scrollbar,
  // touch), clicking in the text or opening a block. Coming back to the bottom follows again.
  const lastRole = messages[messages.length - 1]?.role;
  useLayoutEffect(() => {
    if (lastRole === "user") stick.current = true;
  }, [lastRole, messages.length]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
    measure();
  }, [messages, panels.terminal, measure]);
  useEffect(() => {
    stick.current = true;
  }, [thread.id]);
  useMessageJump(thread.id, content, unstick);
  // Content also grows on its own (code highlighting, images, a block unfolding), and the queue or a
  // notice takes room from the thread: stay at the bottom.
  useEffect(() => {
    const el = scroller.current;
    const inner = content.current;
    if (!el || !inner) return;
    const observer = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight;
      measure();
    });
    observer.observe(inner);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure]);

  const toLatest = () => {
    const el = scroller.current;
    if (!el) return;
    stick.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: prefersReducedMotion() ? "instant" : "smooth" });
  };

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

  // Mod+F finds in the thread, F2 renames it (not from the terminal, a field or a dialog).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const s = getState();
      if (s.screen || s.mcpOpen || document.querySelector('[role="dialog"]')) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (target?.closest(".xterm")) return;
      if (hasMod(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setFindOpen(true);
        window.dispatchEvent(new CustomEvent(FIND_FOCUS_EVENT));
      } else if (e.key === "F2" && !hasMod(e) && !isTypingTarget(target)) {
        e.preventDefault();
        setRenaming(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const exportMarkdown = () => threadToMarkdown(thread.title, getState().messages[thread.id] ?? EMPTY, { user: t.thread.you, agent: label.provider });
  const openMore = (button: HTMLElement) =>
    openMenuFrom(button, t.thread.more, [
      { id: "find", label: `${t.thread.find} (${kbd("Mod+F")})`, icon: <IconSearch width={16} height={16} />, onSelect: () => setFindOpen(true) },
      { id: "sep", separator: true },
      {
        id: "copy",
        label: t.thread.copyMarkdown,
        icon: <IconClipboard width={16} height={16} />,
        disabled: !messages.length,
        onSelect: () => void copyText(exportMarkdown()).catch(() => {}),
      },
      {
        id: "export",
        label: t.thread.exportMarkdown,
        icon: <IconDownload width={16} height={16} />,
        disabled: !messages.length,
        onSelect: () => download(exportFileName(thread.title), exportMarkdown()),
      },
    ]);

  const lastUser = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) if (messages[i]!.role === "user") return messages[i]!;
    return undefined;
  }, [messages]);

  return (
    <section ref={section} className="flex h-full min-h-0 flex-col overflow-hidden rounded-panel bg-cloud shadow-[var(--shadow-ink-lg)]">
      <header className="@container/header flex items-center gap-4 border-b border-cloud-line px-7 pt-5 pb-4">
        <div className="min-w-0 flex-1">
          <Title thread={thread} editing={renaming} setEditing={setRenaming} />
          <p className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-ink-mute">
            {thread.worktree && (
              <span className="flex shrink-0 items-center gap-1 rounded-full bg-sky/10 px-2 py-px font-mono text-sky-ink" title={t.thread.worktreeFrom(thread.worktree.baseRef)}>
                <IconBranch width={12} height={12} />
                {thread.worktree.branch}
              </span>
            )}
            {archived && (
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
        <HeaderMeta threadId={thread.id} provider={label.provider} model={label.model} usage={usage} />
        <div className="flex shrink-0 items-center gap-1">
          <ToolbarButton active={panels.terminal} onClick={() => togglePanel("terminal")} label={t.thread.terminal} keys="Ctrl+`">
            <IconTerminal width={18} height={18} />
          </ToolbarButton>
          <ToolbarButton
            active={panels.tools}
            onClick={() => togglePanel("tools")}
            label={changes ? `${t.tools.label}, ${t.thread.changes(changes)}` : t.tools.label}
            badge={changes || undefined}
          >
            <IconPanel width={18} height={18} />
          </ToolbarButton>
          <ToolbarButton active={false} onClick={(e) => openMore(e.currentTarget)} label={t.thread.more} menu>
            <IconMore width={18} height={18} />
          </ToolbarButton>
        </div>
      </header>
      <Subagents thread={thread} />

      <div className="relative flex min-h-0 flex-1 flex-col">
        {findOpen && <FindBar root={content} messages={messages} onClose={() => setFindOpen(false)} onJump={unstick} />}
        <div
          ref={scroller}
          onScroll={(e) => {
            // Only ever turns following back on: our own scrolling (and "Latest") never stops it.
            const el = e.currentTarget;
            if (el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_PX) stick.current = true;
            measure();
          }}
          onWheel={(e) => {
            if (e.deltaY < 0) stick.current = false;
          }}
          onTouchMove={() => {
            stick.current = false;
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp" || e.key === "PageUp" || e.key === "Home") stick.current = false;
          }}
          // Opening a block or selecting text keeps the view where it is; plain buttons (Allow, Copy) do not.
          onPointerDown={(e) => {
            const target = e.target instanceof Element ? e.target : null;
            if (!target?.closest("button, a") || target.closest("[aria-expanded], summary")) stick.current = false;
          }}
          className="yume-scroll min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]"
        >
          <div ref={content} className="mx-auto max-w-[760px] space-y-7 px-7 pt-8 pb-[max(2.5rem,var(--approval-cards,0px))]">
            {loadError && !loaded ? (
              <div role="alert" className="yume-enter flex items-center gap-3 rounded-control bg-ember/8 px-4 py-3 text-sm ring-1 ring-ember/25">
                <IconAlert className="shrink-0 text-ember" />
                <p className="min-w-0 flex-1 text-ink-soft">
                  {t.thread.loadFailed} <span className="text-ink-mute">{loadError}</span>
                </p>
                <button type="button" onClick={() => void selectThread(thread.id)} className="shrink-0 rounded-chip px-3 py-1.5 font-medium text-ink hover:bg-cloud-line">
                  {t.common.retry}
                </button>
              </div>
            ) : !loaded ? (
              <Skeleton label={t.common.loading} />
            ) : (
              <MessageList messages={messages} thread={thread} providerLabel={label.provider} editable={!archived && !running && !compacting} />
            )}
            {error && !running && <TurnError threadId={thread.id} error={error} retryText={lastUser ? userText(lastUser) : ""} disabled={archived} />}
          </div>
        </div>
        {!atBottom && loaded && messages.length > 0 && (
          <button
            type="button"
            onClick={toLatest}
            className="yume-enter absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-cloud-warm px-3 py-1.5 text-xs font-medium text-ink shadow-[var(--shadow-ink)] ring-1 ring-cloud-shade hover:bg-cloud-line"
          >
            <IconArrowDown width={14} height={14} />
            {t.thread.latest}
          </button>
        )}
        <ApprovalCards place="thread" />
      </div>

      <div className="mx-auto w-full max-w-[808px] px-6 pb-4">
        {archived ? (
          <ArchivedBar threadId={thread.id} />
        ) : (
          <>
            {compacting && <CompactionStrip provider={label.provider} />}
            <QueueStrip threadId={thread.id} />
            <Composer
              selection={selection}
              mode={thread.mode}
              effort={thread.effort ?? null}
              thread={thread}
              running={running}
              placeholder={running ? t.thread.queueFollowUp : undefined}
              pickerOpen={pickerOpen}
            />
          </>
        )}
      </div>

      {panels.terminal && <TerminalArea thread={thread} section={section} autoFocus={terminalAsked.current} />}
    </section>
  );
}

/** Window event that focuses the find field (Mod+F while it is already open). */
const FIND_FOCUS_EVENT = "yume:focus-find";

/** Saves a text file through the browser's download. */
function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Three soft lines while the messages load. */
function Skeleton({ label }: { label: string }) {
  return (
    <div className="space-y-7" role="status" aria-label={label}>
      <div className="ml-auto h-10 w-2/5 animate-pulse rounded-bubble bg-cloud-line" />
      <div className="space-y-2.5">
        <div className="h-3.5 w-11/12 animate-pulse rounded-full bg-cloud-line" />
        <div className="h-3.5 w-4/5 animate-pulse rounded-full bg-cloud-line" />
        <div className="h-3.5 w-3/5 animate-pulse rounded-full bg-cloud-line" />
      </div>
    </div>
  );
}

/** The last turn failed: what went wrong, with Retry (sends the last message again) and Copy. */
function TurnError({ threadId, error, retryText, disabled }: { threadId: string; error: string; retryText: string; disabled: boolean }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const retry = async () => {
    setBusy(true);
    setRetryError(null);
    try {
      await send(threadId, retryText);
    } catch (err) {
      setRetryError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div role="alert" className="yume-enter flex gap-3 rounded-control bg-ember/8 px-4 py-3 text-sm text-ink ring-1 ring-ember/25">
      <IconAlert className="mt-0.5 shrink-0 text-ember" />
      <div className="min-w-0 flex-1">
        <p className="break-words whitespace-pre-wrap text-ink-soft">{error}</p>
        {retryError && <p className="mt-1 text-ember">{retryError}</p>}
        <div className="mt-2 flex gap-1">
          {retryText && !disabled && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void retry()}
              className="flex items-center gap-1.5 rounded-chip bg-cloud px-2.5 py-1 text-xs font-medium text-ink ring-1 ring-cloud-shade hover:bg-cloud-line disabled:opacity-60"
            >
              <IconRefresh width={14} height={14} />
              {t.common.retry}
            </button>
          )}
          <button
            type="button"
            onClick={() => void copyText(error).then(() => setCopied(true), () => {})}
            className="flex items-center gap-1.5 rounded-chip px-2.5 py-1 text-xs font-medium text-ink-soft hover:bg-cloud-line hover:text-ink"
          >
            <IconCopy width={14} height={14} />
            {copied ? t.common.copied : t.thread.copyError}
          </button>
        </div>
      </div>
    </div>
  );
}

/** In place of the composer on an archived thread: reopen it to write again. */
function ArchivedBar({ threadId }: { threadId: string }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex items-center gap-3 rounded-bubble bg-cloud-warm py-2.5 pr-2.5 pl-4 text-sm ring-1 ring-cloud-shade">
      <IconArchive width={18} height={18} className="shrink-0 text-ink-mute" />
      <p className="min-w-0 flex-1 text-ink-soft">{t.thread.archivedNote}</p>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void reopenThread(threadId)
            .then(() => window.dispatchEvent(new CustomEvent(FOCUS_COMPOSER_EVENT)))
            .catch(() => {})
            .finally(() => setBusy(false));
        }}
        className="yume-press flex shrink-0 items-center gap-1.5 rounded-chip bg-sky px-3.5 py-1.5 font-medium text-white shadow-[var(--shadow-ink-sm)] disabled:opacity-60"
      >
        <IconUnarchive width={16} height={16} />
        {t.thread.reopen}
      </button>
    </div>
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
  const meta = last || (total ? t.thread.tokens(formatTokens(total.outputTokens)!) : "");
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
  children,
}: {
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

const HIGHLIGHT = "yume-find";
const HIGHLIGHT_CURRENT = "yume-find-current";
/** CSS Custom Highlight API, where the WebView has it; otherwise only the current match is selected. */
const highlights = typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined" ? CSS.highlights : null;

/** Find in thread: every match tinted, the current one brighter, Enter and Shift Enter move. */
function FindBar({ root, messages, onClose, onJump }: { root: React.RefObject<HTMLDivElement | null>; messages: Message[]; onClose: () => void; onJump: () => void }) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [ranges, setRanges] = useState<Range[]>([]);
  const [index, setIndex] = useState(-1);

  useEffect(() => {
    const focus = () => {
      input.current?.focus();
      input.current?.select();
    };
    focus();
    window.addEventListener(FIND_FOCUS_EVENT, focus);
    return () => window.removeEventListener(FIND_FOCUS_EVENT, focus);
  }, []);

  // Matches follow the query and the conversation (a streaming reply adds some).
  useEffect(() => {
    const timer = setTimeout(() => {
      const next = root.current ? findRanges(root.current, query.trim()) : [];
      setRanges(next);
      setIndex((i) => (next.length ? Math.min(Math.max(i, 0), next.length - 1) : -1));
    }, 80);
    return () => clearTimeout(timer);
  }, [query, messages, root]);

  const current = index >= 0 ? ranges[index] : undefined;
  useEffect(() => {
    if (highlights) {
      highlights.set(HIGHLIGHT, new Highlight(...ranges));
      if (current) highlights.set(HIGHLIGHT_CURRENT, new Highlight(current));
      else highlights.delete(HIGHLIGHT_CURRENT);
    }
  }, [ranges, current]);
  useEffect(
    () => () => {
      highlights?.delete(HIGHLIGHT);
      highlights?.delete(HIGHLIGHT_CURRENT);
    },
    [],
  );

  const jump = (step: 1 | -1) => {
    const next = stepMatch(index, ranges.length, step);
    setIndex(next);
    const range = ranges[next];
    if (!range) return;
    onJump();
    range.startContainer.parentElement?.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "instant" : "smooth" });
    if (!highlights) {
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
  };

  const count = ranges.length;
  return (
    <div
      role="search"
      className="yume-enter absolute top-3 right-4 z-10 flex items-center gap-1 rounded-bubble bg-cloud-warm py-1 pr-1 pl-3 shadow-[var(--shadow-ink)] ring-1 ring-cloud-shade"
    >
      <IconSearch width={15} height={15} className="shrink-0 text-ink-mute" />
      <input
        ref={input}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            jump(e.shiftKey ? -1 : 1);
          } else if (e.key === "Escape") {
            // Closes the find bar only: the running agent keeps going.
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }
        }}
        placeholder={t.thread.findPlaceholder}
        aria-label={t.thread.find}
        className="w-44 rounded-chip bg-transparent px-1 py-1 text-sm text-ink outline-none placeholder:text-ink-mute focus-visible:outline-none"
      />
      <span className="min-w-14 shrink-0 text-right text-xs text-ink-mute tabular-nums" aria-live="polite">
        {query.trim() ? (count ? t.thread.findCount(index + 1, count) : t.thread.noMatches) : ""}
      </span>
      <button
        type="button"
        onClick={() => jump(-1)}
        disabled={!count}
        aria-label={t.thread.prevMatch}
        title={`${t.thread.prevMatch} (${kbd("Shift+Enter")})`}
        className="grid size-7 place-items-center rounded-chip text-ink-soft hover:bg-cloud-line hover:text-ink disabled:opacity-40"
      >
        <IconChevron width={15} height={15} className="rotate-180" />
      </button>
      <button
        type="button"
        onClick={() => jump(1)}
        disabled={!count}
        aria-label={t.thread.nextMatch}
        title={`${t.thread.nextMatch} (${kbd("Enter")})`}
        className="grid size-7 place-items-center rounded-chip text-ink-soft hover:bg-cloud-line hover:text-ink disabled:opacity-40"
      >
        <IconChevron width={15} height={15} />
      </button>
      <button
        type="button"
        onClick={onClose}
        aria-label={t.common.close}
        title={`${t.common.close} (Esc)`}
        className="grid size-7 place-items-center rounded-chip text-ink-soft hover:bg-cloud-line hover:text-ink"
      >
        <IconClose width={15} height={15} />
      </button>
    </div>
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

/** Mount only after history arrives. Keep a rewound suffix inert until it fades. */
function MessageList({ messages, thread, providerLabel, editable }: {
  messages: Message[];
  thread: Thread;
  providerLabel: string;
  editable: boolean;
}) {
  const [history] = useState(() => new Set(messages.map((m) => m.id)));
  const [previous, setPrevious] = useState(messages);
  const [removed, setRemoved] = useState<Message[]>([]);
  useEffect(() => {
    if (!removed.length) return;
    const timer = setTimeout(() => setRemoved(EMPTY), EXIT_MS);
    return () => clearTimeout(timer);
  }, [removed]);

  /** Messages after each one, notices left out: what a rewind would remove. */
  const following = useMemo(() => {
    let after = messages.filter((m) => m.role !== "system").length;
    return messages.map((m) => (m.role === "system" ? after : --after));
  }, [messages]);

  // Adjust before reconciliation so exiting rows keep their DOM and local state.
  if (previous !== messages) {
    setPrevious(messages);
    if (previous.length > messages.length && !prefersReducedMotion()) {
      setRemoved(previous.slice(messages.length));
    } else if (removed.length) {
      setRemoved(EMPTY);
    }
    return null;
  }

  return (removed.length ? messages.concat(removed) : messages).map((m, i) => (
    <MessageView
      key={m.id}
      message={m}
      entering={!history.has(m.id)}
      removed={i >= messages.length}
      providerLabel={providerLabel}
      cwd={thread.cwd}
      rewindAfter={m.role === "user" && editable && i < messages.length ? following[i] : undefined}
      worktree={Boolean(thread.worktree)}
    />
  ));
}
