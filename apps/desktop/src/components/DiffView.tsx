import { memo, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { diffPath, escapeHtml, hunkRange, indentOf, markRanges, markWordChanges, parseUnifiedDiff, splitHighlightedLines, type DiffLine } from "../lib/diff.ts";
import { reviewStep, type ReviewCursor } from "../lib/review.ts";
import { useHighlighter } from "../lib/use-highlighter.ts";
import { IconPlus } from "./icons.tsx";

export { diffStats, parseUnifiedDiff } from "../lib/diff.ts";

const PAGE_LINES = 800;
/** Line numbers and line colors still apply to large diffs. */
const COLOR_LINES = 1600;
const COLOR_CHARS = 100_000;

/**
 * HTML of each line: syntax colors computed per side (old lines together, new lines together, so a
 * block comment keeps its color across lines), then changed words marked on top.
 */
function renderLines(lines: DiffLine[], path: string | null, highlight?: (path: string, text: string) => string | null): string[] {
  // The end of a line has no width: one that changed is drawn (app.css).
  const render = (line: DiffLine, html = escapeHtml(line.text)) => line.words ? markRanges(html, line.words).replace("\r</mark>", '<i class="yume-cr"></i></mark>') : html;
  if (!highlight || !path) return lines.map((line) => render(line));
  const side = (pick: (l: DiffLine) => boolean) => {
    const idx = lines.flatMap((l, i) => (pick(l) ? [i] : []));
    const html = highlight(path, idx.map((i) => lines[i]!.text).join("\n"));
    const split = html !== null ? splitHighlightedLines(html) : null;
    const map = new Map<number, string>();
    if (split) idx.forEach((i, k) => map.set(i, split[k]!));
    return map;
  };
  const before = side((l) => l.kind === "del" || l.kind === "ctx");
  const after = side((l) => l.kind === "add" || l.kind === "ctx");
  return lines.map((line, i) => render(line, (line.kind === "del" ? before : after).get(i)));
}

/** Only update the gutter and its highlight on arrow keys. A patch can have thousands of rows. */
function useDiffCursor(lines: DiffLine[]) {
  const body = useRef<HTMLTableSectionElement>(null);
  const buttons = useRef<HTMLButtonElement[]>([]);
  const cursor = useRef<ReviewCursor>({ head: 0, anchor: 0 });
  useLayoutEffect(() => {
    if (!lines.length || !body.current) return;
    const rows = [...body.current.querySelectorAll<HTMLButtonElement>("[data-review-row]")];
    const active = document.activeElement;
    const head = Math.max(0, rows.findIndex((el) => el === active));
    rows.forEach((el, i) => {
      if (el.tabIndex !== (i === head ? 0 : -1)) el.tabIndex = i === head ? 0 : -1;
      el.closest("tr")?.toggleAttribute("data-review-range", i === head);
    });
    buttons.current = rows;
    cursor.current = { head, anchor: head };
    return () => { buttons.current = []; };
  }, [lines]);
  const mark = (next: ReviewCursor) => {
    const prev = cursor.current;
    const rows = buttons.current;
    const oldFrom = Math.min(prev.head, prev.anchor);
    const oldTo = Math.max(prev.head, prev.anchor);
    const from = Math.min(next.anchor, next.head);
    const to = Math.max(next.anchor, next.head);
    for (let i = Math.min(oldFrom, from); i <= Math.max(oldTo, to); i++) {
      const was = i >= oldFrom && i <= oldTo;
      const selected = i >= from && i <= to;
      if (selected !== was) rows[i]?.closest("tr")?.toggleAttribute("data-review-range", selected);
    }
    rows[prev.head]!.tabIndex = -1;
    rows[next.head]!.tabIndex = 0;
    cursor.current = next;
  };
  const move = (e: KeyboardEvent<HTMLTableSectionElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const next = reviewStep(e.key, cursor.current, lines.length, e.shiftKey);
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    mark(next);
    buttons.current[next.head]!.focus();
  };
  const focus = (row: number) => {
    if (row !== cursor.current.head) mark({ head: row, anchor: row });
  };
  const selection = (row: number) => {
    const { anchor, head } = cursor.current;
    return row === head ? lines.slice(Math.min(anchor, head), Math.max(anchor, head) + 1) : [lines[row]!];
  };
  return { body, move, focus, selection };
}

/**
 * Readable diff on paper: additions on a sage wash, deletions on a vermilion wash, changed words
 * a shade deeper, syntax colors, quiet line numbers, hunk headers with the lines they cover.
 */
export const DiffView = memo(function DiffView({ diff, path, truncated, className, maxHeight, ref, onReview }: {
  diff: string;
  path?: string;
  truncated?: boolean;
  className?: string;
  maxHeight?: number;
  ref?: Ref<HTMLDivElement>;
  onReview?: (rows: DiffLine[]) => void;
}) {
  const t = useT();
  const [limit, setLimit] = useState(PAGE_LINES);
  const all = useMemo(() => parseUnifiedDiff(diff), [diff]);
  const color = all.length <= COLOR_LINES && diff.length <= COLOR_CHARS;
  const lines = useMemo(() => (color ? markWordChanges(all) : all).slice(0, limit), [all, color, limit]);
  const file = path ?? diffPath(diff);
  const highlight = useHighlighter(Boolean(file && lines.length && color))?.highlight;
  const html = useMemo(() => renderLines(lines, file, highlight), [lines, file, highlight]);
  const limited = truncated || diff.endsWith("\n... (diff truncated)");
  const targets = useMemo(() => onReview ? lines.filter((line) => line.kind !== "meta" && line.kind !== "hunk") : [], [lines, onReview]);
  const { body, move, focus, selection } = useDiffCursor(targets);
  let numbered = 0;
  if (!lines.length && !limited) return <p className="px-3 py-2 text-xs text-ink-mute">{/^(new|deleted) file mode/m.test(diff) ? t.git.emptyFile : t.git.noChanges}</p>;
  return (
    <div ref={ref} className={cx("yume-scroll yume-diff yume-code-paper overflow-auto font-mono text-[0.8125rem] leading-[1.55]", className)} style={maxHeight ? { maxHeight } : undefined}>
      {limited && <p role="status" className="border-b border-cloud-line px-3 py-1.5 font-sans text-xs text-ink-soft">{t.git.diffTruncated}</p>}
      <table className="w-full border-collapse">
        <tbody ref={body} onKeyDown={onReview ? move : undefined}>
          {lines.map((l, i) => {
            if (l.kind === "hunk" && l.hunk) {
              const [from, to] = hunkRange(l.hunk);
              return (
                <tr key={i} data-kind="hunk">
                  {/* max-w-0: a long header is cut, it never widens the table (the code lines wrap). */}
                  <td colSpan={2} title={l.text || undefined} className="max-w-0 truncate bg-cloud-line/70 px-3 py-0.5 text-2xs text-ink-mute select-none">
                    <span className="font-sans font-medium text-ink-soft">{from === to ? t.git.line(from) : t.git.lines(from, to)}</span>
                    {l.text && <span className="ml-2">{l.text}</span>}
                  </td>
                </tr>
              );
            }
            if (l.kind === "meta" || l.kind === "hunk") {
              return (
                <tr key={i}>
                  <td colSpan={2} className="bg-cloud-line/70 px-3 py-0.5 text-2xs text-ink-mute select-none [overflow-wrap:anywhere]">
                    {l.from ? t.git.renamedFrom(l.from) : l.text}
                  </td>
                </tr>
              );
            }
            const row = numbered++;
            return (
              <tr key={i} className={cx(l.kind === "add" && "bg-[var(--diff-add)]", l.kind === "del" && "bg-[var(--diff-del)]")} data-kind={l.kind}>
                <td className="w-[1%] pt-px pr-2 pl-3 text-right align-top text-2xs text-ink-mute tabular-nums select-none">
                  {onReview ? (
                    <button
                      type="button" title={t.git.lineKeys} tabIndex={-1}
                      data-review-row={row}
                      aria-description={t.git.lineKeys}
                      aria-label={`${t.git.comment}, ${t.git.line((l.new ?? l.old)!)}`}
                      className="group relative min-w-5 rounded text-right hover:bg-sky hover:text-transparent"
                      onFocus={() => focus(row)}
                      onClick={(e) => onReview(e.detail ? [l] : selection(row))}
                    >
                      {l.new ?? l.old}
                      <IconPlus width={14} height={14} className="absolute inset-0 m-auto hidden text-white group-hover:block" />
                    </button>
                  ) : l.new ?? l.old}
                </td>
                {/* What wraps starts under the code of its line, never under the sign. */}
                <td
                  className="relative pr-3 whitespace-pre-wrap text-ink [overflow-wrap:anywhere]"
                  style={{ paddingLeft: `calc(1rem + ${indentOf(l.text)}ch)`, textIndent: `-${indentOf(l.text)}ch` }}
                >
                  {l.kind !== "ctx" && (
                    <span className={cx("absolute left-0 indent-0 select-none", l.kind === "add" ? "text-leaf-ink" : "text-ember-ink")}>{l.kind === "add" ? "+" : "−"}</span>
                  )}
                  <span
                    data-review-code={onReview ? "" : undefined}
                    data-old={onReview ? l.old : undefined}
                    data-new={onReview ? l.new : undefined}
                    dangerouslySetInnerHTML={{ __html: html[i] || "<br>" }}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {all.length > limit && (
        <button type="button" className="m-2 rounded-chip px-2 py-1 font-sans text-xs text-ink-soft [overflow-anchor:none] hover:bg-cloud-line hover:text-ink" onClick={() => setLimit((n) => n + PAGE_LINES)}>
          {t.git.moreDiff}
        </button>
      )}
    </div>
  );
});
