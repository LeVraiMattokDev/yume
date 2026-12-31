import {
  Fragment,
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { cx } from "@yume/ui";
import { fold, MAX_MESSAGE, type DesignKind, type ExecutionMode, type FileEntry, type Thread } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { ATTACH_FILES_EVENT } from "../lib/appshot.ts";
import { insertMention, insertPrompt, insertRecipient, matchCommands, matchEntries, matchPrompts, mentionQuery, promptQuery, slashQuery, splitMention, type Mention } from "../lib/composer-input.ts";
import { MAX_FILES } from "../lib/draft-files.ts";
import { inOrder } from "../lib/baku.ts";
import { canCompact } from "../lib/context.ts";
import { hasMod, kbd } from "../lib/kbd.ts";
import { touchOnly, usePhone } from "../lib/phone.ts";
import { formatBytes } from "../lib/paths.ts";
import { promptsOf, stepHistory } from "../lib/prompt-history.ts";
import { STASH_LIMIT, type StashedDraft } from "../lib/prompt-stash.ts";
import { enterDelivery, isComposing, turnKeys } from "../lib/shortcuts.ts";
import { answerCard } from "../lib/use-approval.ts";
import { askBaku, useBakus, useRecipient } from "../state/bakus.ts";
import {
  addDraftFiles,
  attempt,
  call,
  connectTo,
  discardDraft,
  draftKeyOf,
  getState,
  interrupt,
  isNoProject,
  openScreen,
  selectedModel,
  sendDraft,
  setComposerDraft,
  setEffort,
  setMode,
  setSelection,
  showNotice,
  stashDraft,
  startNewThread,
  useApp,
  type DraftSender,
  type OutgoingAttachment,
  type Selection,
} from "../state/store.ts";
import { BakuFace } from "./baku/BakuFace.tsx";
import { COMPACT_EVENT, ContextGauge } from "./ContextGauge.tsx";
import { EffortPicker } from "./EffortPicker.tsx";
import { DesignPicker, DesignTag } from "./DesignPicker.tsx";
import { DictationButton } from "./Dictation.tsx";
import { IconClose, IconFile, IconFolder, IconPaperclip, IconQueue, IconSend, IconSteer, IconStop } from "./icons.tsx";
import { ImageButton } from "./ImageView.tsx";
import { ModeSelect } from "./ModeSelect.tsx";
import { ModelPicker } from "./ModelPicker.tsx";
import { NoAgent, noAgentReady } from "./NoAgent.tsx";
import { PromptStash } from "./PromptStash.tsx";
import { Toolbar } from "./Toolbar.tsx";

const NO_FILES: OutgoingAttachment[] = [];
/** Tallest list of the "/" and "@" menu; shorter when the window leaves less. */
const MENU_PX = 384;
/** Pause in the typing after an "@" before the whole project is searched. */
const FIND_MS = 80;
/** Under this width, the hint says nothing of "@" and "/": it would be cut. */
const HINT_PX = 500;
/** What the toolbar drops first when it is short of room. During a turn the agent is locked, and named by the reply it writes. */
const FIT_AT_REST = ["design", "gauge", "effort", "mode", "divider", "model", "brush", "mic", "ring", "bars"];
const FIT_IN_TURN = ["design", "model", "queue", "mode", "divider", "agent", "brush", "mic", "ring", "bars"];

/** Window event that puts the caret in the composer (Mod+L, dispatched by the app shell). */
export const FOCUS_COMPOSER = "yume:focus-composer";

/** What the composer writes to when it is not one thread: agents to compare, or the ones being compared. */
export interface ComposerTarget {
  send: DraftSender;
  /** Stops all of them, while they run. */
  stop?: () => Promise<void>;
  /** In place of the agent, effort and mode pickers. */
  controls?: ReactNode;
  /** Shown while the message waits for the worktrees. */
  creating?: string;
  /** Thread whose files "@" lists; absent: the project's. */
  filesOf?: string;
}

type CommandId = "new" | "design" | "model" | "mode" | "effort" | "compact" | "prompts" | "clear-draft";

/** One row of the "/" or "@" menu. */
interface MenuItem {
  id: string;
  label: string;
  hint?: string;
  icon?: ReactNode;
  /** Title of the group it starts, in a menu with several. */
  group?: string;
  run: () => void;
}

/** Whether the focus sits in another field, a dialog, or a choice made with the keyboard: then the composer does not take it. */
function focusIsBusy() {
  const el = document.activeElement as HTMLElement | null;
  if (!el || el === document.body) return false;
  return el.matches("input, textarea, select, [contenteditable], [role=radio]:focus-visible") || Boolean(el.closest('[role="dialog"], [aria-modal="true"]'));
}

/**
 * Floating composer: a cloud resting on the paper (or on the sky on the home screen).
 * Two levels: the message first, then one quiet toolbar. Attach on the left, then what runs the
 * turn (agent and model, effort, mode), and send alone on the right. The toolbar follows the
 * composer's own width and stays on one line down to the smallest window.
 *
 * What is typed lives in the store per thread (and apart for the next thread), so switching
 * threads or a failed first send never loses it. "/" opens commands and saved prompts, "@" the files of the thread
 * or of the project it will start in, and Up on an empty field recalls earlier prompts.
 */
export const Composer = memo(function Composer({
  selection,
  mode,
  effort,
  thread,
  running,
  placeholder,
  autoFocus,
  hero = false,
  target,
}: {
  selection: Selection;
  mode: ExecutionMode;
  /** Reasoning effort; null: the agent's own setting. */
  effort: string | null;
  /** Absent on the home screen. */
  thread?: Thread;
  running: boolean;
  placeholder?: string;
  autoFocus?: boolean;
  /** Home screen: a taller field, and menus open downward where the sky leaves room. */
  hero?: boolean;
  /** Absent: the open thread, or a new one. */
  target?: ComposerTarget;
}) {
  const t = useT();
  // The hints about @ and / need two lines on a phone, and a one line field cuts the second.
  const phone = usePhone();
  const providers = useApp((s) => s.providers);
  const connection = useApp((s) => s.connection);
  const connected = connection.state === "open";
  const noAgent = connected && noAgentReady(providers);
  const key = useApp(draftKeyOf);
  const threadId = useApp((s) => s.activeThreadId);
  const text = useApp((s) => s.drafts[key]?.text ?? "");
  const files = useApp((s) => s.drafts[key]?.files ?? NO_FILES);
  const design = useApp((s) => s.drafts[key]?.design);
  const stash = useApp((s) => s.stash);
  const enterQueues = useApp((s) => s.enterQueues);
  const turn = turnKeys(enterQueues);
  const writing = Boolean(text || files.length || design);
  const showStash = stash && (writing || stash.items.length > 0);
  // Undefined on a daemon that does not keep them.
  const prompts = useApp((s) => s.settings?.prompts);
  const prefer = hero ? "down" : "up";
  const [dragging, setDragging] = useState(false);
  const fileRead = useApp((s) => s.fileReads[key]);
  const reading = Boolean(fileRead?.pending);
  const [localError, setError] = useState<string | null>(null);
  const sendError = useApp((s) => s.sendErrors[key]);
  const error = localError ?? fileRead?.error ?? sendError;
  const phase = useApp((s) => s.sending[key]);
  const [caret, setCaret] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [historyAt, setHistoryAt] = useState<number | null>(null);
  const [openModel, setOpenModel] = useState(0);
  const [openMode, setOpenMode] = useState(0);
  const [openEffort, setOpenEffort] = useState(0);
  const [openDesign, setOpenDesign] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setNarrow(el.clientWidth < HINT_PX));
    observer.observe(el);
    return () => observer.disconnect();
  }, [noAgent]);
  const ref = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const attachments = useRef<HTMLUListElement>(null);
  const previousCount = useRef(0);
  const followingFiles = useRef(true);
  useLayoutEffect(() => {
    const list = attachments.current;
    if (files.length > previousCount.current) followingFiles.current = true;
    previousCount.current = files.length;
    if (!list) return;
    const reveal = () => {
      if (followingFiles.current) list.scrollTop = list.scrollHeight;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    return () => observer.disconnect();
  }, [files.length]);
  const nextCaret = useRef<number | null>(null);
  const sending = phase !== undefined;
  const efforts = selectedModel(providers, selection)?.efforts;
  const compactable = canCompact(thread, providers) && thread?.status === "idle";
  // A Baku has one conversation, and its own way to ask before it acts.
  const baku = Boolean(thread?.bakuId);
  const bakus = useBakus((d) => (baku ? null : d.bakus));
  // "@Momo ...": the message is for a Baku, and answered on the edge of the composer (Perch).
  const recipient = useRecipient(key);
  const canSend = ((recipient ? recipient.rest : text.trim()).length > 0 || files.length > 0) && connected && !sending && !reading;
  // A daemon that runs no pages of agents has no guide for them either.
  const designs = useApp((s) => Boolean(s.daemon?.frame)) && !baku && !recipient;

  const suggestion = useApp((s) => {
    if (!thread || s.settings?.replySuggestions === false) return;
    const item = s.suggestions[thread.id];
    return item && s.messages[thread.id]?.at(-1)?.id === item.messageId ? item : undefined;
  });
  const [ignored, ignore] = useState<string | undefined>(undefined);
  const offer = !text && !files.length && !design && !sending && !reading && !running && connected && suggestion?.messageId !== ignored ? suggestion : undefined;
  const setText = (value: string) => {
    if (value && suggestion) ignore(suggestion.messageId);
    setComposerDraft(key, { text: value });
  };
  function insertSuggestion() {
    if (!offer) return;
    setText(offer.text);
    ref.current?.focus();
  }
  const setDesign = (kind?: DesignKind) => {
    setComposerDraft(key, { design: kind });
    afterPick();
  };
  const setFiles = (next: OutgoingAttachment[]) => setComposerDraft(key, { files: next });
  const focusField = () => ref.current?.focus({ preventScroll: true });

  // Keyboard selection lets the popover return focus to its trigger.
  const afterPick = () => {
    if (!document.activeElement?.matches('[role="option"]:focus-visible')) focusField();
  };

  /** Dictated text goes where the caret is, with a space on each side when words touch. */
  const insertText = (spoken: string) => {
    const el = ref.current;
    const current = getState().drafts[key]?.text ?? "";
    const start = el?.selectionStart ?? current.length;
    const end = el?.selectionEnd ?? current.length;
    const before = current.slice(0, start);
    const after = current.slice(end);
    const piece = `${before && !/\s$/.test(before) ? " " : ""}${spoken}${after && !/^\s/.test(after) ? " " : ""}`;
    nextCaret.current = before.length + piece.length;
    setText(before + piece + after);
    focusField();
  };

  const prevTextRef = useRef(text);
  const followingEnd = useRef(true);
  const fitHeight = (force = false) => {
    const el = ref.current;
    if (!el) return;
    const prev = prevTextRef.current;
    prevTextRef.current = el.value;
    if (!force && el.style.height && el.value.length >= prev.length && el.value.startsWith(prev)) {
      // Growing in place: avoid resetting height to "auto" unless the content actually overflows.
      const sh = el.scrollHeight;
      if (sh <= el.clientHeight) return;
      el.style.height = `${Math.min(sh, 260)}px`;
      return;
    }
    // Dropping to one row while measuring can grow the transcript for one layout pass
    // and clamp its scroll position, even when the final number of lines never changes.
    const wrapper = box.current;
    const minHeight = wrapper?.style.minHeight ?? "";
    if (wrapper) wrapper.style.minHeight = `${wrapper.offsetHeight}px`;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 260)}px`;
    if (wrapper) wrapper.style.minHeight = minHeight;
    if (force && followingEnd.current && el.selectionStart === el.value.length) el.scrollTop = el.scrollHeight;
  };

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    fitHeight();
    if (nextCaret.current !== null) {
      el.setSelectionRange(nextCaret.current, nextCaret.current);
      setCaret(nextCaret.current);
      nextCaret.current = null;
    }
    // A long text that comes in at once (a quote, an earlier prompt) would show its start.
    if (el.selectionStart === el.value.length && el.scrollHeight > el.clientHeight) el.scrollTop = el.scrollHeight;
    followingEnd.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
  }, [text]);

  // The lines wrap again when the tools panel opens or the window is resized.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let width = el.clientWidth;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) {
        if (followingEnd.current && el.selectionStart === el.value.length) el.scrollTop = el.scrollHeight;
        return;
      }
      width = el.clientWidth;
      // Changing the observed height here would cause a ResizeObserver loop.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fitHeight(true));
    });
    observer.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [noAgent]);

  // Another thread: its own draft, no stale error or history step, and the caret comes along
  // (selecting a thread, the first send), unless the user is typing somewhere else.
  const shownKey = useRef(key);
  useEffect(() => {
    if (shownKey.current !== key) {
      shownKey.current = key;
      setError(null);
    }
    setHistoryAt(null);
    setDismissed(null);
    const el = ref.current;
    // On a touch screen the focus brings the keyboard up, over the thread just opened.
    if (!el || focusIsBusy() || touchOnly()) return;
    focusField();
    // A draft goes on where it stopped.
    el.setSelectionRange(el.value.length, el.value.length);
    el.scrollTop = el.scrollHeight;
  }, [key]);

  useEffect(() => {
    const onFocus = () => focusField();
    window.addEventListener(FOCUS_COMPOSER, onFocus);
    return () => window.removeEventListener(FOCUS_COMPOSER, onFocus);
  }, []);

  /* "/" commands and prompts, "@" mentions --------------------------------------------------- */

  const slash = slashQuery(text, caret);
  const mention: Mention | null = slash === null ? mentionQuery(text, caret) : null;
  const named = mention ? null : promptQuery(text, caret);
  const menuKey = mention ? `@${mention.start}` : named !== null ? `/${named}` : null;
  const { dir, partial } = splitMention(mention?.query ?? "");
  const [listing, setListing] = useState<{ at: string; entries: FileEntry[] } | null>(null);
  const listings = useRef(new Map<string, FileEntry[]>());
  const filesOf = threadId ?? target?.filesOf;
  const projectId = useApp((s) => (filesOf || isNoProject(s) ? undefined : (s.activeProjectId ?? undefined)));
  const listingKey = mention ? `${filesOf ?? projectId}:${dir}` : null;

  useEffect(() => {
    if (!listingKey) return;
    const cached = listings.current.get(listingKey);
    if (cached) return setListing({ at: listingKey, entries: cached });
    let live = true;
    call("files.list", { threadId: filesOf, projectId, path: dir })
      .then((res) => {
        listings.current.set(listingKey, res.entries);
        if (live) setListing({ at: listingKey, entries: res.entries });
      })
      .catch(() => live && setListing({ at: listingKey, entries: [] }));
    return () => {
      live = false;
    };
  }, [listingKey, filesOf, projectId, dir]);

  // A name is also looked for further down. What the letters before it found stays until the answer.
  const [found, setFound] = useState<{ query: string; entries: FileEntry[] } | null>(null);
  const query = mention && partial ? mention.query : null;
  useEffect(() => {
    if (!query) return setFound(null);
    let live = true;
    const show = (entries: FileEntry[]) => live && setFound({ query, entries });
    const timer = setTimeout(() => call("files.find", { threadId: filesOf, projectId, query }).then(show, () => show([])), FIND_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, filesOf, projectId]);

  // Listings go stale once the agent works: read again on the next "@".
  const mentioning = mention !== null;
  useEffect(() => {
    if (!mentioning) listings.current.clear();
  }, [mentioning]);

  const picks = !target;
  const commands = useMemo(() => {
    const all: { id: CommandId; name: string; hint: string }[] = [
      { id: "new", name: "new", hint: t.composer.cmd.new },
      { id: "design", name: "design", hint: t.design.title },
      { id: "model", name: "model", hint: t.composer.cmd.model },
      { id: "mode", name: "mode", hint: t.composer.cmd.mode },
      { id: "effort", name: "effort", hint: t.composer.cmd.effort },
      { id: "compact", name: "compact", hint: t.composer.cmd.compact },
      { id: "prompts", name: "prompts", hint: t.composer.cmd.prompts },
      { id: "clear-draft", name: "clear-draft", hint: t.composer.cmd.clearDraft },
    ];
    const offered = { design: designs, model: picks, effort: picks && Boolean(efforts?.length), compact: compactable, prompts: Boolean(prompts), new: !baku, mode: picks && !baku };
    return all.filter((c) => offered[c.id as keyof typeof offered] ?? true);
  }, [t, efforts?.length, compactable, prompts, baku, picks, designs]);

  function runCommand(id: CommandId) {
    if (id === "clear-draft") {
      discardDraft(key);
      setError(null);
      focusField();
      return;
    }
    setText("");
    if (id === "new") {
      startNewThread();
    } else if (id === "model") setOpenModel((n) => n + 1);
    else if (id === "design") setOpenDesign((n) => n + 1);
    else if (id === "mode") setOpenMode((n) => n + 1);
    else if (id === "effort") setOpenEffort((n) => n + 1);
    else if (id === "compact") window.dispatchEvent(new CustomEvent(COMPACT_EVENT));
    else if (id === "prompts") openScreen("settings", "prompts");
    if (id === "new") focusField();
  }

  function pickPrompt(prompt: string) {
    const next = insertPrompt(text, caret, prompt);
    nextCaret.current = next.caret;
    // A prompt that starts with "/" does not open the menu again.
    setDismissed(prompt);
    setText(next.text);
    focusField();
  }

  function pickBaku(name: string) {
    const next = insertRecipient(text, caret, name);
    nextCaret.current = next.caret;
    setText(next.text);
    focusField();
  }

  function pickEntry(entry: FileEntry) {
    if (!mention) return;
    const next = insertMention(text, mention, caret, entry.path, entry.kind === "dir");
    nextCaret.current = next.caret;
    setText(next.text);
    focusField();
  }

  let menu: { label: string; items: MenuItem[]; note?: string } | null = null;
  if (menuKey !== null && menuKey !== dismissed && !sending) {
    if (named !== null) {
      const found = (slash === null ? [] : matchCommands(commands, slash)).map((c, i) => ({
        id: c.id,
        label: `/${c.name}`,
        hint: c.hint,
        group: i === 0 ? t.composer.commands : undefined,
        run: () => runCommand(c.id),
      }));
      const saved = matchPrompts(prompts ?? [], named).map((p, i) => ({
        id: `prompt:${p.id}`,
        label: p.name,
        hint: p.text.slice(0, 200),
        group: i === 0 ? t.prompts.title : undefined,
        run: () => pickPrompt(p.text),
      }));
      // Nothing local matches: the text goes to the agent as typed (its own commands).
      if (found.length || saved.length) menu = { label: t.composer.commands, items: [...found, ...saved] };
    } else if (mention) {
      // Only at the very start, where a name says who the message is for.
      const called = mention.start === 0 && !mention.quoted ? inOrder(bakus ?? []).filter((b) => fold(b.name).startsWith(fold(mention.query))) : [];
      const callable = called.map((b, i) => ({
        id: `baku:${b.id}`,
        label: b.name,
        hint: b.job.split("\n")[0],
        icon: <BakuFace look={b.look} size={22} className="-mx-[3px]" />,
        group: i === 0 ? t.baku.title : undefined,
        run: () => pickBaku(b.name),
      }));
      const listed = listing?.at === listingKey ? listing.entries : null;
      const here = matchEntries(
        (listed ?? []).filter((e) => e.kind === "dir" || e.kind === "file"),
        partial,
      );
      const below = matchEntries(found?.entries ?? [], partial).filter((e) => !here.some((h) => h.path === e.path));
      const entries = [...here, ...below].map((e, i) => ({
        id: e.path,
        label: e.kind === "dir" ? `${e.name}/` : e.name,
        hint: e.path.slice(0, -e.name.length - 1) || undefined,
        icon: e.kind === "dir" ? <IconFolder width={15} height={15} /> : <IconFile width={15} height={15} />,
        group: callable.length && i === 0 ? t.composer.files : undefined,
        run: () => pickEntry(e),
      }));
      const looking = listed === null || (query !== null && found?.query !== query && !entries.length);
      menu = {
        label: t.composer.files,
        items: [...callable, ...entries],
        note: looking ? t.common.loading : callable.length || entries.length ? undefined : t.composer.noMatch,
      };
    }
  }
  const menuOpen = menu !== null;
  const [menuPlace, setMenuPlace] = useState({ up: !hero, room: MENU_PX });
  useLayoutEffect(() => {
    if (!menuOpen || !box.current) return;
    const { top, bottom } = box.current.getBoundingClientRect();
    // The keyboard of a phone takes what is under the message box of the home screen.
    const below = document.body.clientHeight - bottom;
    const up = !hero || (below < 240 && top > below);
    // Less the title of the menu and the space around it.
    setMenuPlace({ up, room: Math.min(MENU_PX, (up ? top : below) - 56) });
  }, [menuOpen, hero]);
  const items = menu?.items ?? [];
  const activeIndex = Math.min(active, Math.max(0, items.length - 1));

  useEffect(() => setActive(0), [menuKey, mention?.query]);

  /* Files ----------------------------------------------------------------------------------- */

  function addFiles(list: FileList | File[]) {
    if (list.length) setError(null);
    return addDraftFiles(key, list);
  }
  // The end of an AppShot (or any other part of the app) hands files to the composer on screen.
  const addFilesRef = useRef(addFiles);
  addFilesRef.current = addFiles;
  useEffect(() => {
    const onAttach = (e: Event) => void addFilesRef.current((e as CustomEvent<File[]>).detail);
    window.addEventListener(ATTACH_FILES_EVENT, onAttach);
    return () => window.removeEventListener(ATTACH_FILES_EVENT, onAttach);
  }, []);

  // Files come in from anywhere around the composer. An image of the thread itself has to be dropped on it.
  useEffect(() => {
    const area = box.current?.closest("main");
    if (!area) return;
    let ours = false;
    const takes = (e: DragEvent) => e.dataTransfer!.types.includes("Files") && (!ours || box.current!.contains(e.target as Node));
    const onOver = (e: DragEvent) => {
      const taken = takes(e);
      if (taken) e.preventDefault();
      setDragging(taken);
    };
    const onLeave = (e: DragEvent) => {
      if (!area.contains(e.relatedTarget as Node)) setDragging(false);
    };
    const onDrop = (e: DragEvent) => {
      setDragging(false);
      if (!takes(e)) return;
      e.preventDefault();
      void addFilesRef.current(e.dataTransfer!.files);
    };
    const listeners = new AbortController();
    const { signal } = listeners;
    area.addEventListener("dragstart", () => (ours = true), { signal });
    area.addEventListener("dragend", () => (ours = false), { signal });
    area.addEventListener("dragover", onOver, { signal });
    area.addEventListener("dragleave", onLeave, { signal });
    area.addEventListener("drop", onDrop, { signal });
    return () => listeners.abort();
  }, [noAgent]);

  /* Sending --------------------------------------------------------------------------------- */

  /** During a turn: "auto" queues the message, "steer" restarts the turn with it. */
  async function submit(delivery: "auto" | "steer" = "auto") {
    if (!canSend) return;
    if (text.length > MAX_MESSAGE) return setError(t.composer.tooLong);
    // A message taken back to the composer adds its own to those already there.
    if (files.length > MAX_FILES) return setError(t.composer.maxFiles(MAX_FILES));
    setError(null);
    setHistoryAt(null);
    if (delivery === "steer" && !files.length && answerCard(key, text)) return setText("");
    await sendDraft(key, delivery, recipient ? askBaku(key, recipient.baku) : target?.send);
    if (shownKey.current === key) focusField();
  }

  const getHistory = () => promptsOf(threadId ? getState().messages[threadId] : undefined);

  function moveDraft(item?: StashedDraft) {
    if (sending || reading) return;
    const result = stashDraft(key, item);
    if (result === "idle") return;
    if (result === "full") return showNotice(t.composer.stashFull(STASH_LIMIT));
    if (result === "pending") return showNotice(t.composer.stashPending);
    if (files.length) showNotice(t.composer.stashFiles);
    setError(result === "reattach" ? t.composer.reattach : null);
    setHistoryAt(null);
    if (suggestion) ignore(suggestion.messageId);
    const restored = getState().drafts[key]?.text ?? "";
    const end = restored.length;
    const mention = mentionQuery(restored, end);
    const prompt = promptQuery(restored, end);
    setDismissed(mention ? `@${mention.start}` : prompt !== null ? `/${prompt}` : null);
    if (restored !== text) nextCaret.current = end;
    else ref.current?.setSelectionRange(end, end);
    focusField();
  }

  function recall(dir: "up" | "down", history: string[]) {
    const at = stepHistory(history, historyAt, dir);
    setHistoryAt(at);
    const value = at === null ? "" : history[at]!;
    nextCaret.current = value.length;
    setText(value);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (isComposing(e.nativeEvent)) return;
    if (hasMod(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (!e.repeat) moveDraft();
      return;
    }
    if (offer && !menu && e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      insertSuggestion();
      return;
    }
    if (menu) {
      if (e.key === "Escape") {
        // Closes the menu only: never stops the agent.
        e.preventDefault();
        setDismissed(menuKey);
        return;
      }
      if (items.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        const n = items.length;
        const next = (activeIndex + (e.key === "ArrowDown" ? 1 : -1) + n) % n;
        setActive(next);
        document.getElementById(optionId(next))?.scrollIntoView({ block: "nearest" });
        return;
      }
      if (items.length && (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey))) {
        e.preventDefault();
        items[activeIndex]!.run();
        return;
      }
    }
    if (e.key === "ArrowUp" && !e.shiftKey && !e.altKey && (text === "" || historyAt !== null)) {
      const history = getHistory();
      if (text === "" || (historyAt !== null && text === history[historyAt])) {
        if (!history.length) return;
        e.preventDefault();
        recall("up", history);
        return;
      }
    }
    if (e.key === "ArrowDown" && historyAt !== null) {
      const history = getHistory();
      if (text === history[historyAt]) {
        e.preventDefault();
        recall("down", history);
        return;
      }
    }
    // A phone keyboard has no Shift+Enter: Enter makes a line there, and the button sends.
    if (e.key === "Enter" && !e.shiftKey && !touchOnly()) {
      e.preventDefault();
      void submit(recipient ? "auto" : enterDelivery(running, enterQueues, e));
    }
  }

  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const { files: pasted, types } = e.clipboardData;
    const words = e.clipboardData.getData("text/plain");
    // Word and Excel add a picture of the text they copy: the text is what is wanted.
    const written = !pasted.length || (types.includes("text/plain") && types.includes("text/html"));
    if (written && text.length + words.length <= MAX_MESSAGE) return;
    e.preventDefault();
    void addFiles(written ? [new File([words], "pasted.txt", { type: "text/plain" })] : pasted);
  }

  /** A click on the composer's padding or the toolbar's gaps puts the caret in the field. */
  function onMouseDown(e: MouseEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    if (target === ref.current || target.closest("button, a, input, textarea, [role='listbox'], [role='option'], li")) return;
    e.preventDefault();
    focusField();
  }

  if (noAgent) return <NoAgent providers={providers} />;

  const lost = connection.state === "closed" || (connection.state === "connecting" && connection.attempt > 0);
  const status = reading ? t.composer.readingFiles
    : phase === "recovering" ? t.common.loading
    : phase === "worktree" ? (target?.creating ?? t.composer.creatingWorktree)
    : phase === "starting" ? t.composer.starting
    : null;
  const sendLabel = recipient ? t.baku.perch.send(recipient.baku.name) : t.composer.send;
  const listId = `composer-menu-${hero ? "home" : "thread"}`;
  const optionId = (i: number) => `${listId}-${i}`;

  return (
    <div
      ref={box}
      data-popover-edge
      onMouseDown={onMouseDown}
      className={cx(
        "relative flow-root rounded-bubble bg-cloud-warm shadow-[var(--shadow-ink)] ring-1 transition-shadow focus-within:ring-2 focus-within:ring-sky/40",
        dragging ? "ring-2 ring-sky" : "ring-cloud-shade/70",
      )}
    >
      {dragging && (
        <div data-dropping="" className="pointer-events-none absolute inset-1 z-10 grid place-items-center rounded-[calc(var(--radius-bubble)-4px)] border-2 border-dashed border-sky/50 bg-cloud-warm/90 text-sm font-medium text-sky-ink">
          {t.composer.dropFiles}
        </div>
      )}
      {menu && (
        <div
          className={cx(
            "absolute inset-x-0 z-20 overflow-hidden rounded-bubble bg-cloud-warm text-ink shadow-[var(--shadow-ink-lg)] ring-1 ring-cloud-shade",
            menuPlace.up ? "bottom-full mb-2" : "top-full mt-2",
          )}
        >
          {!items[0]?.group && <p className="px-4 pt-2.5 pb-1 text-xs font-semibold text-ink-mute">{menu.label}</p>}
          {items.length > 0 && (
            <ul id={listId} role="listbox" aria-label={menu.label} style={{ maxHeight: menuPlace.room }} className="yume-scroll overflow-y-auto p-1.5 pt-0">
              {items.map((item, i) => (
                <Fragment key={item.id}>
                  {item.group && (
                    <li role="presentation" className="sticky top-0 bg-cloud-warm px-2.5 pt-2.5 pb-1 text-xs font-semibold text-ink-mute">
                      {item.group}
                    </li>
                  )}
                  <li
                    id={optionId(i)}
                    role="option"
                    aria-selected={i === activeIndex}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseMove={() => i !== activeIndex && setActive(i)}
                    onClick={item.run}
                    className={cx(
                      "flex scroll-mt-8 cursor-default items-center gap-2.5 rounded-item px-2.5 py-1.5 text-sm",
                      i === activeIndex ? "bg-cloud-line text-ink" : "text-ink-soft",
                    )}
                  >
                    {item.icon && <span className="shrink-0 text-ink-mute">{item.icon}</span>}
                    <span className="max-w-[70%] shrink-0 truncate font-medium text-ink">{item.label}</span>
                    {item.hint && <span className="min-w-0 flex-1 truncate text-right text-xs text-ink-mute">{item.hint}</span>}
                  </li>
                </Fragment>
              ))}
            </ul>
          )}
          {menu.note && <p className="px-4 pt-0.5 pb-3 text-xs text-ink-mute">{menu.note}</p>}
        </div>
      )}
      <div className="draft-extras contents">
        {design && !recipient && <DesignTag kind={design} onRemove={() => setDesign()} disabled={sending} />}
        {files.length > 0 && (
          <ul
            ref={attachments}
            data-attachments=""
            className="yume-scroll mx-2 mt-3 flex max-h-[min(100px,18dvh)] flex-wrap gap-2 overflow-y-auto px-1"
            aria-label={t.composer.attachments}
            onScroll={(e) => {
              const list = e.currentTarget;
              followingFiles.current = list.scrollTop + list.clientHeight >= list.scrollHeight - 1;
            }}
          >
            {files.map((f, i) => (
              <li key={i} className="group relative flex max-w-[min(100%,220px)] items-center gap-2 rounded-chip bg-cloud-line/80 py-1 pr-8 pl-1 text-xs text-ink">
                {f.previewUrl ? (
                  <ImageButton name={f.name} className="shrink-0 rounded-icon">
                    <img data-attachment={f.name} src={f.previewUrl} alt="" className="size-8 rounded-icon object-cover" />
                  </ImageButton>
                ) : (
                  <span className="grid size-8 shrink-0 place-items-center rounded-icon bg-cloud-warm text-ink-soft">
                    <IconFile width={16} height={16} />
                  </span>
                )}
                <span className="min-w-0" title={f.name}>
                  <span className="block truncate font-medium">{f.name}</span>
                  <span className="block text-2xs text-ink-mute">{formatBytes(f.size)}</span>
                </span>
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => {
                    if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
                    setFiles(files.filter((_, j) => j !== i));
                    setError(null);
                  }}
                  className="yume-press absolute top-1/2 right-1 grid size-6 -translate-y-1/2 place-items-center rounded-icon text-ink-mute hover:bg-cloud-shade hover:text-ink"
                  aria-label={t.composer.removeFile(f.name)}
                >
                  <IconClose width={14} height={14} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {offer && (
        <button type="button" onClick={insertSuggestion} title={t.composer.insertSuggestion}
          className="flex w-full items-center gap-2 px-4 pt-3 text-left text-sm text-ink-mute hover:text-ink">
          <span className="sr-only">{t.composer.insertSuggestion} </span>
          <span className="truncate">{offer.text}</span>
          {!phone && <kbd className="rounded border border-cloud-line px-1 text-xs">Tab</kbd>}
        </button>
      )}
      {showStash && (
        <div className="relative">
          <PromptStash key={key} items={stash.items} writing={writing} disabled={sending || reading}
            prefer={prefer} onOpen={() => setDismissed(menuKey)} onPick={moveDraft} />
        </div>
      )}
      <textarea
        ref={ref}
        value={text}
        readOnly={sending}
        onChange={(e) => {
          setText(e.target.value);
          setCaret(e.target.selectionStart);
          setHistoryAt(null);
          setDismissed(null);
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onScroll={(e) => {
          const el = e.currentTarget;
          el.toggleAttribute("data-scrolled", el.scrollTop > 1);
          followingEnd.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
        }}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        rows={hero ? (phone ? 2 : 3) : 1}
        autoFocus={autoFocus && !touchOnly()}
        placeholder={placeholder ?? (phone || narrow ? t.phone.ask : bakus?.length ? t.composer.askAnythingBakus : t.composer.askAnything)}
        aria-label={t.composer.message}
        data-composer=""
        aria-autocomplete="list"
        aria-controls={menu && items.length ? listId : undefined}
        aria-activedescendant={menu && items.length ? optionId(activeIndex) : undefined}
        className={cx(
          "block max-h-[260px] w-full resize-none bg-transparent pt-3.5 pb-2 pl-4 text-base leading-relaxed text-ink outline-none placeholder:truncate placeholder:text-ink-mute focus-visible:outline-none read-only:text-ink-soft phone:max-h-[min(260px,35dvh)]",
          showStash ? "pr-16" : "pr-4",
        )}
      />
      {error && (
        <p role="alert" className="yume-unfold yume-scroll max-h-[min(72px,12dvh)] overflow-y-auto px-4 pb-2 text-xs wrap-anywhere text-ember-ink">
          {error}
        </p>
      )}
      {status && (
        <p role="status" className="px-4 pb-2 text-xs text-ink-mute">
          {status}
        </p>
      )}
      {lost && (
        <p role="status" className="flex items-center gap-2 px-4 pb-2 text-xs text-ink-soft">
          <span className="size-1.5 shrink-0 rounded-full bg-ember" aria-hidden />
          {t.composer.disconnected}
          <button
            type="button"
            onClick={() => {
              const target = getState().target;
              if (target) void connectTo(target);
            }}
            className="rounded-icon px-1.5 py-0.5 font-medium text-sky-ink hover:bg-sky/10"
          >
            {t.common.retry}
          </button>
        </p>
      )}
      {/* The toolbar sits 12 px in, so its 8 px chips stay concentric with the 20 px cloud. */}
      <Toolbar steps={running ? FIT_IN_TURN : FIT_AT_REST}>
        <input ref={picker} type="file" multiple hidden onChange={(e) => (e.target.files && void addFiles(e.target.files), (e.target.value = ""))} />
        <button
          type="button"
          onClick={() => picker.current?.click()}
          disabled={sending}
          className="yume-press grid size-8 shrink-0 place-items-center rounded-chip text-ink-mute transition-colors hover:bg-cloud-line hover:text-ink disabled:opacity-60"
          aria-label={t.composer.attachFiles}
          title={t.composer.attach}
        >
          <IconPaperclip width={18} height={18} />
        </button>
        {designs && <DesignPicker value={design} onChange={setDesign} disabled={sending} prefer={prefer} openRequest={openDesign} field={ref} />}
        <DictationButton onText={insertText} onError={setError} disabled={sending} prefer={prefer} />
        <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-cloud-shade group-data-[tight~=divider]/bar:hidden" />
        {recipient && (
          <span className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-ink">
            <BakuFace look={recipient.baku.look} size={24} />
            <span className="truncate">{t.baku.perch.to(recipient.baku.name)}</span>
          </span>
        )}
        {!recipient && target?.controls}
        <div hidden={!picks || recipient !== null} className="flex min-w-0 flex-auto items-center gap-1">
          <ModelPicker
            // A Baku works through Yume's tools: no use for an agent that cannot take them.
            providers={thread?.bakuId ? providers.filter((p) => p.capabilities.mcp) : providers}
            value={selection}
            onChange={(sel) => {
              attempt(setSelection(sel));
              afterPick();
            }}
            disabled={running || thread?.status === "compacting" || !connected}
            prefer={prefer}
            compact={running}
            openRequest={openModel}
          />
          <EffortPicker
            value={effort}
            efforts={efforts}
            onChange={(e) => {
              attempt(setEffort(e));
              afterPick();
            }}
            disabled={!connected}
            prefer={prefer}
            compact={running || (!phone && !effort)}
            openRequest={openEffort}
          />
          {!baku && (
            <ModeSelect
              threadId={threadId}
              value={mode}
              onChange={(m) => {
                attempt(setMode(m));
                afterPick();
              }}
              disabled={!connected}
              prefer={prefer}
              openRequest={openMode}
            />
          )}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {thread && !recipient && <ContextGauge thread={thread} prefer={prefer} />}
          {running && canSend && recipient && (
            <button
              type="button"
              onClick={() => void submit()}
              className="yume-press ml-1 grid size-9 shrink-0 place-items-center rounded-full bg-sky text-white shadow-[var(--shadow-ink-sm)] transition-transform hover:-translate-y-px"
              aria-label={t.baku.perch.send(recipient.baku.name)}
              title={`${t.baku.perch.send(recipient.baku.name)} (${kbd("Enter")})`}
            >
              <IconSend />
            </button>
          )}
          {running && canSend && !recipient && (
            <>
              <button
                type="button"
                onClick={() => void submit("auto")}
                className="yume-press flex h-8 min-w-8 shrink-0 items-center justify-center rounded-chip px-2 text-xs font-medium whitespace-nowrap text-ink-soft transition-colors hover:bg-cloud-line hover:text-ink"
                aria-label={t.composer.queue}
                title={`${t.composer.queue}. ${t.composer.queueHint} (${kbd(turn.queue)})`}
              >
                <IconQueue width={16} height={16} className="hidden shrink-0 group-data-[tight~=queue]/bar:block" />
                <span className="px-0.5 group-data-[tight~=queue]/bar:hidden">{t.composer.queue}</span>
              </button>
              <button
                type="button"
                onClick={() => void submit("steer")}
                className="yume-press ml-1 grid size-9 shrink-0 place-items-center rounded-full bg-sky text-white shadow-[var(--shadow-ink-sm)] transition-transform hover:-translate-y-px"
                aria-label={t.composer.steer}
                title={`${t.composer.steer}. ${t.composer.steerHint} (${kbd(turn.steer)})`}
              >
                <IconSteer />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => (running ? attempt((target?.stop ?? interrupt)()) : void submit())}
            disabled={running ? !connected : !canSend}
            aria-busy={(!running && sending) || undefined}
            className={cx(
              "yume-press ml-1 grid size-9 shrink-0 place-items-center rounded-full",
              running && !connected && "opacity-60",
              running ? "bg-ink text-cloud shadow-[var(--shadow-ink-sm)]" : canSend || sending ? "bg-sky text-white shadow-[var(--shadow-ink-sm)]" : "bg-cloud-line text-ink-mute",
              (running || canSend) && "hover:-translate-y-px",
            )}
            aria-label={running ? t.composer.stop : sendLabel}
            title={running ? `${t.composer.stop} (${kbd("Esc")})` : `${sendLabel} (${kbd("Enter")})`}
          >
            <span className="yume-swap grid place-items-center" aria-hidden>
              <span data-hidden={!running || undefined}><IconStop /></span>
              <span data-hidden={running || undefined} className="grid place-items-center">
                {sending ? <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <IconSend />}
              </span>
            </span>
          </button>
        </div>
      </Toolbar>
    </div>
  );
});
