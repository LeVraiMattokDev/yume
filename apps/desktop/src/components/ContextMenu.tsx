import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { MAX_MESSAGE } from "@yume/protocol";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { useBack } from "../lib/back.ts";
import { copyText, readClipboardText } from "../lib/clipboard.ts";
import { appendQuote } from "../lib/composer-input.ts";
import { clickCounts, confirmStep, cutSelection, menuKeyAction, pasteText, type Armed } from "../lib/context-menu.ts";
import { usePresence } from "../lib/presence.ts";
import { FOCUS_COMPOSER_EVENT } from "../lib/shortcuts.ts";
import { draftKeyOf, getState, setComposerDraft } from "../state/store.ts";
import { IconClipboard, IconCopy, IconQuote, IconScissors, IconSelectAll } from "./icons.tsx";

/**
 * Yume's own right-click menu. The WebView menu is blocked everywhere; rows (projects, threads)
 * open theirs with `openContextMenu`, and fields or selected text get Copy, Cut, Paste, Select all.
 */
export type MenuEntry =
  | {
      id: string;
      label: string;
      icon: ReactNode;
      onSelect: () => void;
      disabled?: boolean;
      danger?: boolean;
      /** Two steps in place: the first click turns the label into this text, the second one runs. */
      confirm?: string;
      /** Asks in place with a short explanation instead of running right away. */
      ask?: { title: string; note: string; action: string };
    }
  | { id: string; separator: true };

interface MenuState {
  x: number;
  y: number;
  label: string;
  entries: MenuEntry[];
  /** Element that opened it (focus goes back there on Escape). */
  origin: HTMLElement | null;
}

let current: MenuState | null = null;
const listeners = new Set<() => void>();
function emit(next: MenuState | null) {
  // The row or button that opened the menu stays marked while it is open (styled with data-[menu-open]).
  current?.origin?.removeAttribute("data-menu-open");
  next?.origin?.setAttribute("data-menu-open", "");
  current = next;
  for (const l of listeners) l();
}

export function openContextMenu(at: { x: number; y: number }, label: string, entries: MenuEntry[], origin: HTMLElement | null = null) {
  emit({ ...at, label, entries, origin });
}

/** Where a right click happened; from the keyboard (Menu key, Shift F10) there is no pointer: under the element. */
export function menuPoint(e: { clientX: number; clientY: number; target: EventTarget | null }) {
  if (Number.isFinite(e.clientX) && Number.isFinite(e.clientY) && (e.clientX || e.clientY)) return { x: e.clientX, y: e.clientY };
  const r = (e.target instanceof Element ? e.target : document.body).getBoundingClientRect();
  return { x: r.left + 8, y: r.top + Math.min(r.height, 28) };
}

/** Opens the menu under a button (the discreet "more" button of a row). */
export function openMenuFrom(button: HTMLElement, label: string, entries: MenuEntry[]) {
  const r = button.getBoundingClientRect();
  openContextMenu({ x: r.left, y: r.bottom + 6 }, label, entries, button);
}

export const contextMenuOpen = () => current !== null;

export function closeContextMenu() {
  if (current) emit(null);
}

function useMenu() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

type Editable = HTMLInputElement | HTMLTextAreaElement;
const TEXT_INPUTS = new Set(["text", "search", "url", "email", "tel", "password", "number", ""]);

function editableOf(target: EventTarget | null): Editable | HTMLElement | null {
  if (!(target instanceof HTMLElement)) return null;
  if (target instanceof HTMLTextAreaElement) return target;
  if (target instanceof HTMLInputElement) return TEXT_INPUTS.has(target.type) ? target : null;
  const rich = target.closest<HTMLElement>("[contenteditable=''], [contenteditable='true']");
  return rich;
}

const isField = (el: Element | null): el is Editable => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;

/** Append to the draft the user saw when opening the menu. A terminal supplies its own selection. */
export function quoteEntries(selected: string, t: ReturnType<typeof useT>, current = () => true): MenuEntry[] {
  const input = document.querySelector<HTMLTextAreaElement>("[data-composer]");
  if (!input || !selected.trim()) return [];
  const { target } = getState();
  const key = draftKeyOf(getState());
  const draft = () => {
    const s = getState();
    if (!current() || s.target !== target || draftKeyOf(s) !== key || s.sending[key] || !input.isConnected || input.readOnly) return;
    const text = appendQuote(s.drafts[key]?.text ?? "", selected);
    return text.length <= MAX_MESSAGE ? text : undefined;
  };
  const add = () => {
    const text = draft();
    if (!text) return;
    flushSync(() => setComposerDraft(key, { text }));
    window.dispatchEvent(new CustomEvent(FOCUS_COMPOSER_EVENT));
    input.setSelectionRange(text.length, text.length);
    input.scrollTop = input.scrollHeight;
  };
  return [{ id: "quote", label: t.menu.quote, icon: <IconQuote width={16} height={16} />, disabled: !draft(), onSelect: add }];
}

/** Text entries for a field or a text selection, built when the menu opens (the selection is kept). */
function textEntries(target: EventTarget | null, t: ReturnType<typeof useT>): MenuEntry[] {
  const field = editableOf(target);
  const selection = window.getSelection();
  const range = selection && selection.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
  let selected = "";
  let start = 0;
  let end = 0;
  if (isField(field)) {
    start = field.selectionStart ?? 0;
    end = field.selectionEnd ?? 0;
    selected = field.type === "password" ? "" : field.value.slice(start, end);
  } else {
    selected = selection?.toString() ?? "";
  }
  if (!field && !selected) return [];
  const writable = field ? !(isField(field) && (field.readOnly || field.disabled)) : false;
  const active = document.activeElement;
  const original = isField(field) ? field.value : field?.textContent;
  const key = draftKeyOf(getState());
  const targetComputer = getState().target;

  const sameRange = () => {
    if (!range?.commonAncestorContainer.isConnected || !selection?.rangeCount || selection.toString() !== selected) return false;
    const now = selection.getRangeAt(0);
    return now.startContainer === range.startContainer && now.startOffset === range.startOffset
      && now.endContainer === range.endContainer && now.endOffset === range.endOffset;
  };
  // The WebView clipboard is asynchronous. Never replace newer typing or an unrelated selection.
  const restore = () => {
    if (document.activeElement !== active || contextMenuOpen()) return false;
    if (draftKeyOf(getState()) !== key || getState().target !== targetComputer) return false;
    if (!field) return sameRange();
    if (!field.isConnected) return false;
    if (isField(field)) {
      if (field.value !== original || field.disabled || (writable && field.readOnly)) return false;
      if ((field.selectionStart ?? 0) !== start || (field.selectionEnd ?? 0) !== end) return false;
    } else if (field.textContent !== original || !field.isContentEditable || !sameRange()) return false;
    field.focus();
    if (isField(field) && field.selectionStart !== null) field.setSelectionRange(start, end);
    return document.activeElement === field;
  };

  const copy = () => {
    void copyText(selected).catch(() => { if (restore()) document.execCommand("copy"); });
  };
  const cut = () => {
    void cutSelection(selected, { copy: copyText, restore, exec: (command) => document.execCommand(command) });
  };
  const paste = () => {
    void readClipboardText()
      .then((text) => {
        if (!restore()) return;
        // The composer takes a long text as a file: it is asked first, as with Ctrl+V.
        const clipboardData = new DataTransfer();
        clipboardData.setData("text/plain", text);
        const taken = !field!.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
        if (!taken) pasteText(text, (command, value) => document.execCommand(command, false, value));
      })
      .catch(() => {});
  };
  const message = !field && target instanceof Element && target.closest("[data-message]");
  const selectAll = () => {
    if (isField(field)) {
      field.focus();
      field.select();
      return;
    }
    if (field) {
      field.focus();
      document.execCommand("selectAll");
      return;
    }
    // Plain text: the block that holds the selection (a message, a code block), not the whole app.
    const node = range?.commonAncestorContainer;
    const block = (node instanceof Element ? node : node?.parentElement)?.closest("pre, article, [data-select-root]");
    if (block && selection) selection.selectAllChildren(block);
  };

  return [
    ...(field ? [{ id: "cut", label: t.menu.cut, icon: <IconScissors width={16} height={16} />, onSelect: cut, disabled: !writable || !selected }] : []),
    { id: "copy", label: t.menu.copy, icon: <IconCopy width={16} height={16} />, onSelect: copy, disabled: !selected },
    ...(field ? [{ id: "paste", label: t.menu.paste, icon: <IconClipboard width={16} height={16} />, onSelect: paste, disabled: !writable }] : []),
    ...(message && range?.intersectsNode(message) ? quoteEntries(selected, t) : []),
    { id: "sep", separator: true as const },
    { id: "all", label: t.menu.selectAll, icon: <IconSelectAll width={16} height={16} />, onSelect: selectAll },
  ];
}

/** Mounted once at the root: blocks the WebView menu and renders Yume's. */
export function ContextMenuHost() {
  const t = useT();
  const menu = useMenu();
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      // Rows already opened their own menu (React runs before this document listener).
      if (e.defaultPrevented) return;
      // Development only: Shift + right click keeps the WebView menu (Inspect).
      if (import.meta.env.DEV && e.shiftKey) return;
      e.preventDefault();
      const entries = textEntries(e.target, tRef.current);
      if (entries.length) openContextMenu(menuPoint(e), tRef.current.menu.text, entries, editableOf(e.target));
      else closeContextMenu();
    };
    document.addEventListener("contextmenu", onContextMenu);
    return () => document.removeEventListener("contextmenu", onContextMenu);
  }, []);

  return <MenuPanel menu={menu} />;
}

function MenuPanel({ menu }: { menu: MenuState | null }) {
  const panel = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<MenuState | null>(menu);
  const { mounted, closing } = usePresence(menu !== null);
  useBack(menu !== null, closeContextMenu);
  const [pos, setPos] = useState<{ left: number; top: number; origin: string } | null>(null);
  const [active, setActive] = useState(-1);
  const [asking, setAsking] = useState<string | null>(null);
  const askedAt = useRef(0);
  const [armed, setArmed] = useState<Armed>(null);

  // Keeps the last menu on screen while it fades out.
  if (menu && menu !== shown) {
    setShown(menu);
    setPos(null);
    setActive(-1);
    setAsking(null);
    setArmed(null);
  }

  // Clamped to the window, flipped left or up when it would overflow.
  useLayoutEffect(() => {
    if (!menu || !panel.current) return;
    const margin = 8;
    const { offsetWidth: w, offsetHeight: h } = panel.current;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = menu.x + w + margin > vw ? Math.max(margin, menu.x - w) : menu.x;
    const top = menu.y + h + margin > vh ? Math.max(margin, menu.y - h) : menu.y;
    setPos({ left, top, origin: `${menu.x - left}px ${menu.y - top}px` });
  }, [menu, asking]);

  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(null), 3000);
    return () => clearTimeout(timer);
  }, [armed]);

  const items = (shown?.entries ?? []).filter((e): e is Extract<MenuEntry, { label: string }> => !("separator" in e));
  const enabled = items.filter((e) => !e.disabled);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (!panel.current?.contains(e.target as Node)) closeContextMenu();
    };
    const onKey = (e: KeyboardEvent) => {
      // The open menu owns the keyboard (the field behind keeps the focus): see menuKeyAction.
      const action = menuKeyAction(e, { asking: asking !== null, active, enabled: enabled.map((x) => items.indexOf(x)) });
      if (action.kind === "pass" || (action.kind === "close" && !action.consume)) {
        if (action.kind === "close") closeContextMenu();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (action.kind === "close") {
        closeContextMenu();
        if (action.refocus) menu.origin?.focus();
      } else if (action.kind === "highlight") setActive(action.index);
      else if (action.kind === "run") run(items[action.index]!, true);
      else if (action.kind === "cycle") {
        const buttons = [...(panel.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
        if (!buttons.length) return;
        const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = action.back ? (at <= 0 ? buttons.length - 1 : at - 1) : (at + 1) % buttons.length;
        buttons[next]!.focus();
      }
    };
    const close = () => closeContextMenu();
    // Scrolling by the user closes it; the thread following a streaming reply (scroll events) does not.
    const onScrollIntent = (e: Event) => {
      if (!panel.current?.contains(e.target as Node)) closeContextMenu();
    };
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    document.addEventListener("wheel", onScrollIntent, { capture: true, passive: true });
    document.addEventListener("touchmove", onScrollIntent, { capture: true, passive: true });
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
      document.removeEventListener("wheel", onScrollIntent, true);
      document.removeEventListener("touchmove", onScrollIntent, true);
    };
  });

  /** `keyboard`: Enter or Space, never the tail of a double click, so no delay applies. */
  function run(entry: Extract<MenuEntry, { label: string }>, keyboard = false) {
    if (entry.disabled) return;
    if (entry.ask) {
      askedAt.current = keyboard ? 0 : Date.now();
      return setAsking(entry.id);
    }
    if (entry.confirm) {
      const step = confirmStep(armed, entry.id, keyboard ? Infinity : Date.now());
      if (step === "arm") return setArmed({ id: entry.id, at: Date.now() });
      if (step === "ignore") return;
    }
    closeContextMenu();
    entry.onSelect();
  }

  if (!mounted || !shown) return null;
  const question = asking ? items.find((e) => e.id === asking) : undefined;

  return createPortal(
    <div
      ref={panel}
      role="menu"
      aria-label={shown.label}
      data-closing={closing || undefined}
      // Keeps the text selection and the field focus while clicking an entry.
      onMouseDown={(e) => e.preventDefault()}
      onContextMenu={(e) => e.preventDefault()}
      style={{ left: pos?.left ?? shown.x, top: pos?.top ?? shown.y, transformOrigin: pos?.origin, visibility: pos ? undefined : "hidden" }}
      className={cx(
        "yume-pop fixed z-[60] rounded-bubble bg-cloud-warm p-1.5 text-sm text-ink shadow-[var(--shadow-ink-lg)] ring-1 ring-cloud-shade",
        question ? "w-[296px]" : "w-max max-w-[min(360px,calc(100vw-1rem))] min-w-[296px]",
      )}
    >
      {question?.ask ? (
        <div className="space-y-2.5 p-1.5" role="alertdialog" aria-label={question.ask.title}>
          <p className="font-medium text-ink">{question.ask.title}</p>
          <p className="text-xs leading-relaxed text-ink-mute">{question.ask.note}</p>
          <div className="flex gap-1.5">
            <button
              type="button"
              autoFocus
              onClick={() => {
                // The click that opened the question may land here as a double click: ignored.
                if (!clickCounts(askedAt.current, Date.now())) return;
                closeContextMenu();
                question.onSelect();
              }}
              className="yume-press flex-1 rounded-item yume-item bg-ember px-2.5 py-1.5 text-sm font-medium text-white"
            >
              {question.ask.action}
            </button>
            <CancelButton onClick={closeContextMenu} />
          </div>
        </div>
      ) : (
        shown.entries.map((entry) =>
          "separator" in entry ? (
            <div key={entry.id} role="separator" className="mx-1 my-1 border-t border-cloud-line" />
          ) : (
            <button
              key={entry.id}
              type="button"
              role="menuitem"
              data-menu-entry={entry.id}
              disabled={entry.disabled}
              onClick={() => run(entry)}
              onMouseEnter={() => setActive(items.indexOf(entry))}
              className={cx(
                "flex w-full items-center gap-2.5 rounded-item yume-item px-2.5 py-1.5 text-left outline-none disabled:opacity-40 pointer-coarse:py-2.5 short:py-1.5",
                armed?.id === entry.id
                  ? "bg-ember text-white"
                  : entry.danger
                    ? cx("text-ember-ink", items.indexOf(entry) === active && "bg-ember/8")
                    : cx("text-ink", items.indexOf(entry) === active && !entry.disabled && "bg-cloud-line"),
              )}
            >
              <span className={armed?.id === entry.id || entry.danger ? "" : "text-ink-mute"}>{entry.icon}</span>
              {/* Both steps take their room from the start: what the second click will do is never cut short. */}
              <span className="grid min-w-0 flex-1 *:truncate *:[grid-area:1/1]">
                <span className={cx(armed?.id === entry.id && "invisible")}>{entry.label}</span>
                {entry.confirm && <span className={cx(armed?.id !== entry.id && "invisible")}>{entry.confirm}</span>}
              </span>
            </button>
          ),
        )
      )}
    </div>,
    document.body,
  );
}

function CancelButton({ onClick }: { onClick: () => void }) {
  const t = useT();
  return (
    <button type="button" onClick={onClick} className="rounded-item yume-item px-2.5 py-1.5 text-sm text-ink-soft hover:bg-cloud-line">
      {t.common.cancel}
    </button>
  );
}
