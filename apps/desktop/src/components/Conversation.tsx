import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Message, Thread } from "@yume/protocol";
import { useT, type Messages } from "../i18n/index.ts";
import { copyText } from "../lib/clipboard.ts";
import { findRanges, stepMatch } from "../lib/find.ts";
import { hasMod, kbd } from "../lib/kbd.ts";
import { useMessageJump } from "../lib/message-jump.ts";
import { EXIT_MS, prefersReducedMotion } from "../lib/presence.ts";
import { FOCUS_COMPOSER_EVENT } from "../lib/shortcuts.ts";
import { exportFileName, threadToMarkdown } from "../lib/thread-markdown.ts";
import { getState, reopenThread, selectThread, send, useApp } from "../state/store.ts";
import { ApprovalCards } from "./ApprovalCards.tsx";
import { Composer } from "./Composer.tsx";
import { CompactionStrip } from "./ContextGauge.tsx";
import type { MenuEntry } from "./ContextMenu.tsx";
import { IconAlert, IconArchive, IconArrowDown, IconChevron, IconClipboard, IconClose, IconCopy, IconDownload, IconRefresh, IconSearch, IconUnarchive } from "./icons.tsx";
import { MessageView } from "./MessageView.tsx";
import { modelLabel } from "./ModelPicker.tsx";
import { QueueStrip } from "./QueueStrip.tsx";

const EMPTY: Message[] = [];

/** Text of a user message, as Retry sends it again. */
const userText = (m: Message) =>
  m.parts
    .map((p) => (p.kind === "text" ? p.text : ""))
    .join("\n")
    .trim();

/** How close to the bottom counts as "at the bottom" again, to follow the reply. */
const FOLLOW_PX = 4;

const FIND_EVENT = "yume:find";
/** Opens the find bar of the conversation on screen, or focuses it when it is already open. */
export const findInConversation = () => window.dispatchEvent(new CustomEvent(FIND_EVENT));

/** Entries of a menu about a conversation: find in it, take it elsewhere. */
export function conversationMenu(thread: Thread, agent: string, t: Messages): MenuEntry[] {
  const messages = getState().messages[thread.id] ?? EMPTY;
  const markdown = () => threadToMarkdown(thread.title, messages, { user: t.thread.you, agent });
  return [
    { id: "find", label: `${t.thread.find} (${kbd("Mod+F")})`, icon: <IconSearch width={16} height={16} />, onSelect: findInConversation },
    { id: "sep", separator: true },
    {
      id: "copy",
      label: t.thread.copyMarkdown,
      icon: <IconClipboard width={16} height={16} />,
      disabled: !messages.length,
      onSelect: () => void copyText(markdown()).catch(() => {}),
    },
    {
      id: "export",
      label: t.thread.exportMarkdown,
      icon: <IconDownload width={16} height={16} />,
      disabled: !messages.length,
      onSelect: () => download(exportFileName(thread.title), markdown()),
    },
  ];
}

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

/** The messages of a thread and the composer under them. */
export function Conversation({
  thread,
  pickerOpen,
  placeholder,
  agentName,
  empty,
}: {
  thread: Thread;
  pickerOpen?: boolean;
  placeholder?: string;
  /** Who answers; without it, the agent of the thread. */
  agentName?: string;
  /** Stands in for the messages until there are some. */
  empty?: ReactNode;
}) {
  const t = useT();
  const loaded = useApp((s) => s.messages[thread.id]);
  const messages = loaded ?? EMPTY;
  const loadError = useApp((s) => s.loadErrors[thread.id]);
  const providers = useApp((s) => s.providers);
  const error = useApp((s) => (thread.status === "error" ? s.turnErrors[thread.id] : undefined));
  const selection = useMemo(() => ({ providerId: thread.providerId, model: thread.model }), [thread.providerId, thread.model]);
  const label = modelLabel(providers, selection, t);
  const running = thread.status === "running";
  const compacting = thread.status === "compacting";
  const archived = thread.archivedAt !== null;

  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [atBottom, setAtBottom] = useState(true);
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
  const nothingYet = loaded?.length === 0;
  useLayoutEffect(() => {
    stick.current = true;
  }, [thread.id]);
  useLayoutEffect(() => {
    if (lastRole === "user") stick.current = true;
    // What stands in for the messages reads from its top.
    else if (nothingYet) stick.current = false;
  }, [lastRole, messages.length, nothingYet]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
    measure();
  }, [messages, measure]);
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

  // Mod+F finds in the conversation (not from the terminal nor a dialog).
  useEffect(() => {
    const open = () => setFindOpen(true);
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !hasMod(e) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "f") return;
      const s = getState();
      if (s.screen || s.mcpOpen || document.querySelector('[role="dialog"]')) return;
      if (e.target instanceof HTMLElement && e.target.closest(".xterm")) return;
      e.preventDefault();
      findInConversation();
    };
    window.addEventListener(FIND_EVENT, open);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener(FIND_EVENT, open);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const lastUser = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) if (messages[i]!.role === "user") return messages[i]!;
    return undefined;
  }, [messages]);

  return (
    <>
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
            ) : empty && !messages.length && !running ? (
              empty
            ) : (
              <MessageList messages={messages} thread={thread} providerLabel={agentName ?? label.provider} editable={!archived && !running && !compacting} />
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
              placeholder={running ? t.thread.queueFollowUp : placeholder}
              pickerOpen={pickerOpen}
            />
          </>
        )}
      </div>
    </>
  );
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
    window.addEventListener(FIND_EVENT, focus);
    return () => window.removeEventListener(FIND_EVENT, focus);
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
