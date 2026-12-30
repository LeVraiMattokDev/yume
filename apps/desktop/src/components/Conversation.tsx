import { replyAgent } from "../lib/reply-time.ts";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { Message, Thread } from "@yume/protocol";
import { useT, type Messages } from "../i18n/index.ts";
import { useBack } from "../lib/back.ts";
import { copyText } from "../lib/clipboard.ts";
import { closestMatch, findRanges, NEAR_PX, stepMatch } from "../lib/find.ts";
import { hasMod, kbd } from "../lib/kbd.ts";
import { useMessageJump } from "../lib/message-jump.ts";
import { touchOnly } from "../lib/phone.ts";
import { EXIT_MS, prefersReducedMotion } from "../lib/presence.ts";
import { FOCUS_COMPOSER_EVENT, isComposing } from "../lib/shortcuts.ts";
import { download } from "../lib/download.ts";
import { useFollow } from "../lib/follow.ts";
import { EDITORS, revealLabel } from "../lib/open-in.ts";
import { PiecesContext, usePieces, type Pieces } from "../lib/pieces.ts";
import { exportFileName, threadToMarkdown } from "../lib/thread-markdown.ts";
import { attempt, call, getState, isHere, loadThread, reopenThread, resend, set, useApp } from "../state/store.ts";
import { ApprovalCards } from "./ApprovalCards.tsx";
import { Perch } from "./baku/Perch.tsx";
import { Composer } from "./Composer.tsx";
import { CompactionStrip } from "./ContextGauge.tsx";
import type { MenuEntry } from "./ContextMenu.tsx";
import { IconAlert, IconArchive, IconArrowDown, IconChevron, IconClipboard, IconClose, IconCode, IconCopy, IconDownload, IconExplorer, IconRefresh, IconSearch, IconUnarchive } from "./icons.tsx";
import { MessageView } from "./MessageView.tsx";
import { modelLabel } from "./ModelPicker.tsx";
import { QueueStrip } from "./QueueStrip.tsx";

const EMPTY: Message[] = [];

const FIND_EVENT = "yume:find";
/** Expanded review hides the sheet. Reveal it before a shortcut tries to focus a field. */
export function revealConversation() {
  if (getState().reviewThreadId) flushSync(() => set({ reviewThreadId: null }));
}

/** Opens the find bar of the conversation on screen, or focuses it when it is already open. */
export function findInConversation() {
  revealConversation();
  window.dispatchEvent(new CustomEvent(FIND_EVENT));
}

/** Entries of a menu about a conversation: find in it, take it elsewhere. */
export function conversationMenu(thread: Thread, agent: string, t: Messages): MenuEntry[] {
  const messages = getState().messages[thread.id] ?? EMPTY;
  const markdown = () => threadToMarkdown(thread.title, messages, agent, t);
  const { platform, editor } = getState().daemon ?? {};
  const entries: MenuEntry[] = [
    { id: "find", label: touchOnly() ? t.thread.find : `${t.thread.find} (${kbd("Mod+F")})`, icon: <IconSearch width={16} height={16} />, onSelect: findInConversation },
    { id: "sep-1", separator: true },
    {
      id: "copy",
      label: t.thread.copyMarkdown,
      icon: <IconClipboard width={16} height={16} />,
      disabled: !messages.length,
      onSelect: () => attempt(copyText(markdown())),
    },
    {
      id: "export",
      label: t.thread.exportMarkdown,
      icon: <IconDownload width={16} height={16} />,
      disabled: !messages.length,
      onSelect: () => download(exportFileName(thread.title), markdown(), "text/markdown"),
    },
  ];
  if (!isHere(getState())) return entries;
  entries.push(
    { id: "sep-2", separator: true },
    { id: "reveal", label: revealLabel(platform, t), icon: <IconExplorer width={16} height={16} />, onSelect: () => attempt(call("files.reveal", { threadId: thread.id })) },
  );
  if (editor) entries.push({ id: "editor", label: t.thread.openIn(EDITORS[editor]), icon: <IconCode width={16} height={16} />, onSelect: () => attempt(call("files.openInEditor", { threadId: thread.id })) });
  return entries;
}

/** The messages of a thread and the composer under them. */
export function Conversation({
  thread,
  placeholder,
  agentName,
  empty,
}: {
  thread: Thread;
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
  const enterQueues = useApp((s) => s.enterQueues);
  const recipient = agentName ?? label.provider;
  const busyHint = enterQueues && !touchOnly()
    ? t.thread.queueFor(recipient, kbd("Mod+Enter"))
    : t.thread.steer(recipient, touchOnly() ? undefined : kbd("Mod+Enter"));
  const compacting = thread.status === "compacting";
  const archived = thread.archivedAt !== null;

  const body = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const { box, stick, atBottom, settle, release } = useFollow();
  const pieces = usePieces(box.ref);
  const [findOpen, setFindOpen] = useState(false);

  // Another thread, or a message the user sends: back to following the reply. A message that comes
  // by itself (the queue, another agent) leaves the reader in place.
  const nothingYet = loaded?.length === 0;
  const sent = useApp((s) => (s.sentTo?.threadId === thread.id ? s.sentTo : null));
  useLayoutEffect(() => {
    // What stands in for the messages reads from its top.
    stick.current = !nothingYet;
  }, [thread.id, nothingYet, stick]);
  useLayoutEffect(() => {
    if (sent) stick.current = true;
  }, [sent, stick]);
  useLayoutEffect(settle, [messages, sent, settle]);
  // Once React is done, and before the thread is painted.
  const ready = Boolean(loaded);
  useLayoutEffect(() => queueMicrotask(() => pieces.drawAround()), [pieces, thread.id, ready]);
  useMessageJump(thread.id, content, pieces, release);

  const toLatest = () => {
    const el = box.ref.current;
    if (!el) return;
    stick.current = true;
    const far = el.scrollHeight - el.scrollTop - el.clientHeight > NEAR_PX;
    el.scrollTo({ top: el.scrollHeight, behavior: far || prefersReducedMotion() ? "instant" : "smooth" });
  };

  /** Page Up and Page Down in the message box turn the pages of the conversation, unless a long draft has its own. */
  const turnPage = (e: ReactKeyboardEvent) => {
    const up = e.key === "PageUp";
    const field = e.target as HTMLElement;
    if ((!up && e.key !== "PageDown") || e.shiftKey || !field.matches("[data-composer]") || field.scrollHeight > field.clientHeight) return;
    e.preventDefault();
    if (up) release();
    const el = box.ref.current!;
    // Held down, a smooth scroll would start over at each repeat and hardly move.
    el.scrollBy({ top: (up ? -0.9 : 0.9) * el.clientHeight, behavior: e.repeat || prefersReducedMotion() ? "instant" : "smooth" });
  };

  const closeFind = () => {
    setFindOpen(false);
    if (!touchOnly()) window.dispatchEvent(new CustomEvent(FOCUS_COMPOSER_EVENT));
  };
  useBack(findOpen, closeFind);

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
    <div ref={body} className="flex min-h-0 flex-1 flex-col [container:messages/size]">
      <div className="@container/transcript relative flex min-h-0 flex-1 flex-col">
        {findOpen && <FindBar root={content} messages={messages} pieces={pieces} onClose={closeFind} onJump={release} />}
        <div {...box} className="yume-scroll min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]">
          <div ref={content} className="mx-auto max-w-[760px] space-y-6 px-7 pt-8 text-md pb-[max(2.5rem,var(--approval-cards,0px))] @max-md/sheet:px-4 @max-md/sheet:pt-5 phone:px-4 phone:pt-5">
            {!loaded ? (
              !loadError && <Skeleton label={t.common.loading} />
            ) : empty && !messages.length && !running ? (
              empty
            ) : (
              <PiecesContext value={pieces}>
                <MessageList messages={messages} thread={thread} providerLabel={agentName ?? label.provider} editable={!archived && !running && !compacting} />
              </PiecesContext>
            )}
            {loadError ? (
              <div role="alert" className="yume-enter flex items-center gap-3 rounded-control bg-ember/8 px-4 py-3 text-sm ring-1 ring-ember/25">
                <IconAlert className="shrink-0 text-ember-ink" />
                <p className="min-w-0 flex-1 text-ink-soft">
                  {t.thread.loadFailed} <span className="text-ink-mute">{loadError}</span>
                </p>
                <button type="button" onClick={() => void loadThread(thread.id)} className="shrink-0 rounded-chip px-3 py-1.5 font-medium text-ink hover:bg-cloud-line">
                  {t.common.retry}
                </button>
              </div>
            ) : error && !running && (
              <TurnError error={error} asked={archived ? undefined : lastUser} />
            )}
          </div>
        </div>
        {!atBottom && loaded && messages.length > 0 && (
          <button
            type="button"
            // The mouse leaves the focus where it was: in the message box, most often.
            onMouseDown={(e) => e.preventDefault()}
            onClick={toLatest}
            title={running ? t.thread.newBelow : t.thread.latest}
            className="yume-enter yume-press absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-cloud-warm px-3 py-1.5 text-xs font-medium text-ink shadow-[var(--shadow-ink)] ring-1 ring-cloud-shade hover:bg-cloud-line"
          >
            {running && <span aria-hidden className="size-2 shrink-0 animate-pulse rounded-full bg-glow motion-reduce:animate-none" />}
            <IconArrowDown width={14} height={14} />
            {t.thread.latest}
          </button>
        )}
        <ApprovalCards place="thread" />
      </div>

      <div onKeyDown={turnPage} className="thread-footer relative mx-auto flex max-h-[calc(100%-56px)] w-full max-w-[808px] flex-col px-6 pb-4 @max-md/sheet:px-3 @max-md/sheet:pb-3 phone:px-2 phone:pb-2">
        {archived ? (
          <ArchivedBar threadId={thread.id} />
        ) : (
          <>
            {compacting && <CompactionStrip provider={label.provider} />}
            <QueueStrip key={thread.id} threadId={thread.id} body={body} />
            <Perch />
            <Composer
              selection={selection}
              mode={thread.mode}
              effort={thread.effort ?? null}
              thread={thread}
              running={running}
              placeholder={running ? busyHint : placeholder}
            />
          </>
        )}
      </div>
    </div>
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
function TurnError({ error, asked }: { error: string; asked?: Message }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const retry = async (message: Message) => {
    setBusy(true);
    setRetryError(null);
    try {
      await resend(message);
    } catch (err) {
      setRetryError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div role="alert" className="yume-enter flex gap-3 rounded-control bg-ember/8 px-4 py-3 text-sm text-ink ring-1 ring-ember/25">
      <IconAlert className="mt-0.5 shrink-0 text-ember-ink" />
      <div className="min-w-0 flex-1">
        <p className="break-words whitespace-pre-wrap text-ink-soft">{error}</p>
        {retryError && <p className="mt-1 text-ember-ink">{retryError}</p>}
        <div className="mt-2 flex gap-1">
          {asked && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void retry(asked)}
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
          attempt(
            reopenThread(threadId)
              .then(() => window.dispatchEvent(new CustomEvent(FOCUS_COMPOSER_EVENT)))
              .finally(() => setBusy(false)),
          );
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
/** Looking for the matches goes through the whole page: this often while it is still being drawn. */
const RECOUNT_MS = 500;

interface Found {
  ranges: Range[];
  /** The one shown, -1 when there are none. */
  index: number;
  /** What was looked for, once the whole thread was. */
  words?: string;
}

/** The same match stays shown when others are found before it. */
function indexAgain(ranges: Range[], { ranges: before, index }: Found): number {
  const shown = before[index];
  const again = ranges.findIndex((range) => range.startContainer === shown?.startContainer && range.startOffset === shown.startOffset);
  return again >= 0 ? again : Math.min(Math.max(index, 0), ranges.length - 1);
}

/** Find in thread, from where the reader is: every match tinted, the current one brighter, Enter and Shift Enter move. */
function FindBar({
  root,
  messages,
  pieces,
  onClose,
  onJump,
}: {
  root: React.RefObject<HTMLDivElement | null>;
  messages: Message[];
  pieces: Pieces;
  onClose: () => void;
  onJump: () => void;
}) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const words = query.trim();
  const [found, setFound] = useState<Found>({ ranges: [], index: -1 });
  const { ranges, index } = found;
  /** The words a match was shown for. */
  const shownFor = useRef("");
  /** Pieces are still being drawn, which would stop a smooth scroll. */
  const drawing = useRef(false);

  useEffect(() => {
    const focus = () => {
      input.current?.focus();
      input.current?.select();
    };
    focus();
    window.addEventListener(FIND_EVENT, focus);
    return () => window.removeEventListener(FIND_EVENT, focus);
  }, []);

  const reveal = (range: Range) => {
    onJump();
    pieces.show(range, drawing.current || prefersReducedMotion() ? "instant" : "smooth");
  };

  // Matches follow the query and the conversation (a streaming reply adds some).
  useEffect(() => {
    let counted = 0;
    let timer = setTimeout(function search() {
      drawing.current = pieces.drawMatches(words);
      if (drawing.current) timer = setTimeout(search);
      if (drawing.current && performance.now() - counted < RECOUNT_MS) return;
      counted = performance.now();
      const next = root.current ? findRanges(root.current, words) : [];
      const again = words === shownFor.current;
      const first = again ? undefined : next[closestMatch(next)];
      setFound((before) => ({
        ranges: next,
        index: first ? next.indexOf(first) : indexAgain(next, before),
        words: drawing.current ? undefined : words,
      }));
      if (again) return;
      shownFor.current = first ? words : "";
      if (first) reveal(first);
    }, 80);
    return () => clearTimeout(timer);
  }, [words, messages, root, pieces]);

  const current = index >= 0 ? ranges[index] : undefined;
  useEffect(() => {
    if (highlights) {
      const all = new Highlight();
      for (const range of ranges) all.add(range);
      highlights.set(HIGHLIGHT, all);
      if (current) highlights.set(HIGHLIGHT_CURRENT, new Highlight(current));
      else highlights.delete(HIGHLIGHT_CURRENT);
    }
    // The words of an interface are out of reach in its frame: the whole block is outlined.
    const block = current?.startContainer.parentElement?.closest(".yume-ui-words")?.parentElement;
    block?.toggleAttribute("data-found", true);
    return () => void block?.toggleAttribute("data-found", false);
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
    setFound({ ...found, index: next });
    const range = ranges[next];
    if (!range) return;
    reveal(range);
    if (!highlights) {
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
  };

  const count = ranges.length;
  const status = words && (count ? t.thread.findCount(index + 1, count) : found.words === words ? t.thread.noMatches : "…");
  return (
    <div
      role="search"
      className="yume-enter absolute top-3 right-4 z-10 flex max-w-[calc(100%-2rem)] items-center gap-1 rounded-bubble bg-cloud-warm py-1 pr-1 pl-3 shadow-[var(--shadow-ink)] ring-1 ring-cloud-shade phone:inset-x-3 phone:max-w-none"
    >
      <IconSearch width={15} height={15} className="shrink-0 text-ink-mute" />
      <input
        ref={input}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (isComposing(e.nativeEvent)) return;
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
        className="w-44 min-w-0 rounded-chip bg-transparent px-1 py-1 text-sm text-ink outline-none placeholder:text-ink-mute focus-visible:outline-none phone:flex-1"
      />
      <span className="shrink-0 text-right text-xs text-ink-mute @sm/transcript:min-w-14" aria-live="polite" title={status}>
        <span className="@max-sm/transcript:sr-only">{status}</span>
        <span className="rounded-chip bg-cloud-line px-1.5 py-0.5 tabular-nums empty:hidden @sm/transcript:hidden" aria-hidden>
          {words && (count ? `${index + 1}/${count}` : found.words === words ? "0" : "…")}
        </span>
      </span>
      <button
        type="button"
        onClick={() => jump(-1)}
        disabled={!count}
        aria-label={t.thread.prevMatch}
        title={`${t.thread.prevMatch} (${kbd("Shift+Enter")})`}
        className="grid size-7 shrink-0 place-items-center rounded-chip text-ink-soft hover:bg-cloud-line hover:text-ink disabled:opacity-40 phone:size-9"
      >
        <IconChevron width={15} height={15} className="rotate-180" />
      </button>
      <button
        type="button"
        onClick={() => jump(1)}
        disabled={!count}
        aria-label={t.thread.nextMatch}
        title={`${t.thread.nextMatch} (${kbd("Enter")})`}
        className="grid size-7 shrink-0 place-items-center rounded-chip text-ink-soft hover:bg-cloud-line hover:text-ink disabled:opacity-40 phone:size-9"
      >
        <IconChevron width={15} height={15} />
      </button>
      <button
        type="button"
        onClick={onClose}
        aria-label={t.common.close}
        title={`${t.common.close} (${kbd("Esc")})`}
        className="grid size-7 shrink-0 place-items-center rounded-chip text-ink-soft hover:bg-cloud-line hover:text-ink phone:size-9"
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
  const providers = useApp((s) => s.providers);
  const [history] = useState(() => new Set(messages.map((m) => m.id)));
  const previousRef = useRef(messages);
  const [removed, setRemoved] = useState<Message[]>([]);

  // Keep a rewound suffix mounted until EXIT_MS passes, without double-rendering streaming deltas.
  const prev = previousRef.current;
  const rewound = prev !== messages && prev.length > messages.length && !prefersReducedMotion();
  const exiting = rewound ? prev.slice(messages.length) : removed.length && prev !== messages ? EMPTY : removed;

  useLayoutEffect(() => {
    if (previousRef.current === messages) return;
    const before = previousRef.current;
    previousRef.current = messages;
    if (before.length > messages.length && !prefersReducedMotion()) {
      setRemoved(before.slice(messages.length));
    } else if (removed.length) {
      setRemoved(EMPTY);
    }
  }, [messages, removed.length]);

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

  const lastReply = messages.findLast((m) => m.role === "assistant");
  return (exiting.length ? messages.concat(exiting) : messages).map((m, i) => (
    <MessageView
      key={m.id}
      message={m}
      entering={!history.has(m.id)}
      removed={i >= messages.length}
      latest={m === lastReply}
      providerLabel={replyAgent(m.providerId, thread.providerId, providerLabel, providers)}
      cwd={thread.cwd}
      rewindAfter={m.role === "user" && editable && i < messages.length ? following[i] : undefined}
      worktree={Boolean(thread.worktree)}
    />
  ));
}
