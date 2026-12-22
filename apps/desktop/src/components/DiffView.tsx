import { memo, useEffect, useMemo, useState } from "react";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { diffPath, escapeHtml, hunkRange, markRanges, markWordChanges, parseUnifiedDiff, splitHighlightedLines, type DiffLine } from "../lib/diff.ts";

type Highlight = (path: string, text: string) => string | null;
/** highlight.js loads with the first diff on screen, not with the app. */
let loaded: Highlight | null = null;
let loading: Promise<Highlight> | null = null;
function loadHighlighter(): Promise<Highlight> {
  loading ??= import("../lib/highlight.ts").then((m) => (loaded = m.highlight));
  return loading;
}

export { diffStats, parseUnifiedDiff } from "../lib/diff.ts";

/** Past this many lines the diff stays plain: coloring would make the panel stutter. */
const MAX_COLORED_LINES = 4000;

/**
 * HTML of each line: syntax colors computed per side (old lines together, new lines together, so a
 * block comment keeps its color across lines), then changed words marked on top.
 */
function renderLines(lines: DiffLine[], path: string | null, highlight: Highlight | null): string[] {
  const colored = highlight && path && lines.length <= MAX_COLORED_LINES;
  const side = (pick: (l: DiffLine) => boolean) => {
    const idx = lines.flatMap((l, i) => (pick(l) ? [i] : []));
    const html = colored ? highlight(path, idx.map((i) => lines[i]!.text).join("\n")) : null;
    const split = html !== null ? splitHighlightedLines(html) : null;
    const map = new Map<number, string>();
    idx.forEach((i, k) => map.set(i, split?.[k] ?? escapeHtml(lines[i]!.text)));
    return map;
  };
  const before = side((l) => l.kind === "del" || l.kind === "ctx");
  const after = side((l) => l.kind === "add" || l.kind === "ctx");
  return lines.map((l, i) => {
    const html = (l.kind === "del" ? before.get(i) : after.get(i)) ?? escapeHtml(l.text);
    return l.words ? markRanges(html, l.words) : html;
  });
}

/**
 * Readable diff on paper: additions on a sage wash, deletions on a vermilion wash, changed words
 * a shade deeper, syntax colors, quiet line numbers, hunk headers with the lines they cover.
 */
export const DiffView = memo(function DiffView({ diff, path, className, maxHeight }: { diff: string; path?: string; className?: string; maxHeight?: number }) {
  const t = useT();
  const lines = useMemo(() => markWordChanges(parseUnifiedDiff(diff)), [diff]);
  const file = path ?? diffPath(diff);
  const [highlight, setHighlight] = useState<Highlight | null>(() => loaded);
  useEffect(() => {
    if (highlight || !file) return;
    let cancelled = false;
    void loadHighlighter().then((h) => !cancelled && setHighlight(() => h));
    return () => {
      cancelled = true;
    };
  }, [highlight, file]);
  const html = useMemo(() => renderLines(lines, file, highlight), [lines, file, highlight]);
  if (!lines.length) return <p className="px-3 py-2 text-xs text-ink-mute">{t.git.noChanges}</p>;
  return (
    <div className={cx("yume-scroll yume-diff yume-code-paper overflow-auto font-mono text-[0.8125rem] leading-[1.55]", className)} style={maxHeight ? { maxHeight } : undefined}>
      <table className="w-full border-collapse">
        <tbody>
          {lines.map((l, i) => {
            if (l.kind === "hunk" && l.hunk) {
              const [from, to] = hunkRange(l.hunk);
              return (
                <tr key={i}>
                  {/* max-w-0: a long header is cut, it never widens the table (the code lines wrap). */}
                  <td colSpan={3} title={l.text || undefined} className="max-w-0 truncate bg-cloud-line/70 px-3 py-0.5 text-2xs text-ink-mute select-none">
                    <span className="font-sans font-medium text-ink-soft">{from === to ? t.git.line(from) : t.git.lines(from, to)}</span>
                    {l.text && <span className="ml-2">{l.text}</span>}
                  </td>
                </tr>
              );
            }
            if (l.kind === "meta" || l.kind === "hunk") {
              return (
                <tr key={i}>
                  <td colSpan={3} className="bg-cloud-line/70 px-3 py-0.5 text-2xs text-ink-mute select-none">
                    {l.text}
                  </td>
                </tr>
              );
            }
            return (
              <tr key={i} className={cx(l.kind === "add" && "bg-[var(--diff-add)]", l.kind === "del" && "bg-[var(--diff-del)]")} data-kind={l.kind}>
                <td className="w-[1%] px-2 text-right align-top text-2xs text-ink-mute/70 tabular-nums select-none">{l.old ?? ""}</td>
                <td className="w-[1%] px-2 text-right align-top text-2xs text-ink-mute/70 tabular-nums select-none">{l.new ?? ""}</td>
                <td className="pr-3 whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">
                  <span
                    className={cx(
                      "mr-2 inline-block w-2 select-none",
                      l.kind === "add" ? "text-leaf-ink" : l.kind === "del" ? "text-ember-ink" : "text-transparent",
                    )}
                  >
                    {l.kind === "add" ? "+" : l.kind === "del" ? "−" : " "}
                  </span>
                  {l.text ? <span dangerouslySetInnerHTML={{ __html: html[i]! }} /> : " "}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
});
