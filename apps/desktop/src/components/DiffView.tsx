import { memo, useMemo, useState, type Ref } from "react";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { diffPath, escapeHtml, hunkRange, indentOf, markRanges, markWordChanges, parseUnifiedDiff, splitHighlightedLines, type DiffLine } from "../lib/diff.ts";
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
  onReview?: (line: DiffLine) => void;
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
  if (!lines.length && !limited) return <p className="px-3 py-2 text-xs text-ink-mute">{/^(new|deleted) file mode/m.test(diff) ? t.git.emptyFile : t.git.noChanges}</p>;
  return (
    <div ref={ref} className={cx("yume-scroll yume-diff yume-code-paper overflow-auto font-mono text-[0.8125rem] leading-[1.55]", className)} style={maxHeight ? { maxHeight } : undefined}>
      {limited && <p role="status" className="border-b border-cloud-line px-3 py-1.5 font-sans text-xs text-ink-soft">{t.git.diffTruncated}</p>}
      <table className="w-full border-collapse">
        <tbody>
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
            return (
              <tr key={i} className={cx(l.kind === "add" && "bg-[var(--diff-add)]", l.kind === "del" && "bg-[var(--diff-del)]")} data-kind={l.kind}>
                <td className="w-[1%] pt-px pr-2 pl-3 text-right align-top text-2xs text-ink-mute tabular-nums select-none">
                  {onReview ? (
                    <button
                      type="button" title={t.git.comment} tabIndex={-1}
                      aria-label={`${t.git.comment}, ${t.git.line((l.new ?? l.old)!)}`}
                      className="group relative min-w-5 rounded text-right hover:bg-sky hover:text-transparent"
                      onClick={() => onReview(l)}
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
