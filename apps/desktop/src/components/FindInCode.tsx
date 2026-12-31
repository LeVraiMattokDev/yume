import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useT } from "../i18n/index.ts";
import { useBack } from "../lib/back.ts";
import { stepMatch } from "../lib/find.ts";
import { firstInView, matchCode } from "../lib/find-code.ts";
import { hasMod } from "../lib/kbd.ts";
import { isComposing } from "../lib/shortcuts.ts";
import { FindField } from "./FindField.tsx";
import { modalOpen } from "./Modal.tsx";

function* tokens(block: Element) {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) yield node as Text;
}

function read(view: HTMLElement, words: string) {
  const blocks = view.querySelectorAll("[data-review-source], [data-review-code]");
  const hits = matchCode<Text>(Array.from(blocks, tokens), words);
  const rangeAt = (index: number) => {
    const { from, to } = hits.at(index)!;
    const range = document.createRange();
    range.setStart(from.node, from.offset);
    range.setEnd(to.node, to.offset);
    return range;
  };
  const top = view.getBoundingClientRect().top;
  const index = firstInView(hits.count, (i) => rangeAt(i).getBoundingClientRect().bottom <= top);
  return { count: hits.count, rangeAt, index };
}

/** Scroll only the preview, including on long lines under the file's sticky line numbers. */
function show(view: HTMLElement, range: Range) {
  const box = view.getBoundingClientRect();
  const match = range.getBoundingClientRect();
  const gutter = view.querySelector("[data-review-gutter]")?.getBoundingClientRect().width ?? 0;
  const left = box.left + gutter;
  const right = box.left + view.clientWidth;
  const width = Math.max(0, right - left);
  if (match.left < left || match.right > right) {
    view.scrollLeft += match.left - left - Math.max(0, (width - match.width) / 2);
  }
  view.scrollTop += match.top - box.top - Math.max(0, (view.clientHeight - match.height) / 2);
}

const highlights = typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined" ? CSS.highlights : null;
// Keep a common one-letter query cheap. All hits remain navigable above this limit.
const PAINT_LIMIT = 800;

type View = RefObject<HTMLDivElement | null>;

/** Only the list and preview own this shortcut. Find elsewhere stays with the conversation. */
export function FindInCode({ view, kind }: { view: View; kind: "file" | "diff" }) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLElement | null>(null);
  const [query, setQuery] = useState<string | null>(null);
  const open = query !== null;
  const close = () => {
    setQuery(null);
    if (back.current?.isConnected) back.current.focus({ preventScroll: true });
    back.current = null;
  };
  useBack(open, close);
  useEffect(() => {
    const area = view.current?.closest<HTMLElement>("[data-code-scope]");
    if (!area) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isComposing(event) || !hasMod(event) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "f" || modalOpen()) return;
      event.preventDefault();
      if (input.current) {
        input.current.focus();
        input.current.select();
        return;
      }
      back.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const selection = window.getSelection();
      const within = selection && view.current?.contains(selection.anchorNode) && view.current.contains(selection.focusNode);
      const text = within ? selection.toString().trim() : "";
      setQuery(text.length < 512 && !/[\r\n]/.test(text) ? text : "");
    };
    area.addEventListener("keydown", onKey);
    return () => area.removeEventListener("keydown", onKey);
  }, [view]);
  useLayoutEffect(() => {
    if (!open) return;
    input.current?.focus();
    input.current?.select();
  }, [open]);

  const words = query?.trim();
  const [result, setResult] = useState<ReturnType<typeof read>>();
  useLayoutEffect(() => {
    const box = view.current;
    setResult(undefined);
    if (!words || !box) return;
    // The highlighter may finish after the search. Rebuild ranges on the new text nodes.
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      setResult(undefined);
      timer = setTimeout(() => setResult(read(box, words)), 60);
    };
    refresh();
    const observer = new MutationObserver(refresh);
    observer.observe(box, { subtree: true, childList: true, characterData: true });
    return () => { observer.disconnect(); clearTimeout(timer); };
  }, [view, words]);

  const name = `yume-${kind}-find`;
  const count = result?.count ?? 0;
  const rangeAt = result?.rangeAt;
  useLayoutEffect(() => {
    if (!rangeAt || !highlights || count > PAINT_LIMIT) return;
    const all = new Highlight();
    for (let i = 0; i < count; i++) all.add(rangeAt(i));
    highlights.set(name, all);
    return () => { highlights.delete(name); };
  }, [name, count, rangeAt]);
  useLayoutEffect(() => {
    const box = view.current;
    if (!box || !result || result.index < 0) return;
    const range = result.rangeAt(result.index);
    show(box, range);
    if (highlights) {
      highlights.set(name + "-current", new Highlight(range));
      return () => { highlights.delete(name + "-current"); };
    }
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    return () => { if (selection?.rangeCount && selection.getRangeAt(0) === range) selection.removeAllRanges(); };
  }, [view, name, result]);

  if (!open) return null;
  return (
    <FindField
      inline input={input} label={kind === "file" ? t.thread.findFile : t.thread.findDiff}
      query={query} onQuery={setQuery} count={count} index={result?.index ?? -1} complete={Boolean(result)}
      onStep={(step) => setResult((old) => old && { ...old, index: stepMatch(old.index, old.count, step) })}
      onClose={close}
    />
  );
}
