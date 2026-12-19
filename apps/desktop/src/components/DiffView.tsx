import { memo, useMemo } from "react";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";

interface Line {
  kind: "add" | "del" | "ctx" | "hunk" | "meta";
  text: string;
  old?: number;
  new?: number;
}

/** Splits a unified diff into numbered lines (file headers hidden). */
export function parseUnifiedDiff(diff: string): Line[] {
  const out: Line[] = [];
  let oldNo = 0;
  let newNo = 0;
  let inHunk = false;
  for (const raw of diff.split("\n")) {
    if (raw.startsWith("@@")) {
      const m = /@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)/.exec(raw);
      oldNo = Number(m?.[1] ?? 0);
      newNo = Number(m?.[2] ?? 0);
      inHunk = true;
      out.push({ kind: "hunk", text: m?.[3]?.trim() ?? "" });
    } else if (!inHunk) {
      if (/^(Binary files|GIT binary patch|new file mode|deleted file mode|rename from|rename to)/.test(raw)) out.push({ kind: "meta", text: raw });
    } else if (raw.startsWith("+")) out.push({ kind: "add", text: raw.slice(1), new: newNo++ });
    else if (raw.startsWith("-")) out.push({ kind: "del", text: raw.slice(1), old: oldNo++ });
    else if (raw.startsWith("\\")) out.push({ kind: "meta", text: raw.slice(2) });
    else if (raw.startsWith(" ") || raw === "") {
      if (raw === "" && out.length && out[out.length - 1]?.kind !== "ctx") continue;
      out.push({ kind: "ctx", text: raw.slice(1), old: oldNo++, new: newNo++ });
    } else if (raw.startsWith("diff --git")) inHunk = false;
  }
  // A trailing empty line comes from the end of file, not the content.
  while (out.length && out[out.length - 1]!.kind === "ctx" && out[out.length - 1]!.text === "") out.pop();
  return out;
}

export function diffStats(diff: string) {
  let additions = 0;
  let deletions = 0;
  for (const l of parseUnifiedDiff(diff)) {
    if (l.kind === "add") additions++;
    else if (l.kind === "del") deletions++;
  }
  return { additions, deletions };
}

/**
 * Readable diff on paper: additions on a sage wash, deletions on a vermilion wash,
 * quiet line numbers, hunk headers as small subtitles.
 */
export const DiffView = memo(function DiffView({ diff, className, maxHeight }: { diff: string; className?: string; maxHeight?: number }) {
  const t = useT();
  const lines = useMemo(() => parseUnifiedDiff(diff), [diff]);
  if (!lines.length) return <p className="px-3 py-2 text-xs text-ink-mute">{t.git.noChanges}</p>;
  return (
    <div className={cx("yume-scroll overflow-auto font-mono text-[0.8125rem] leading-[1.55]", className)} style={maxHeight ? { maxHeight } : undefined}>
      <table className="w-full border-collapse">
        <tbody>
          {lines.map((l, i) =>
            l.kind === "hunk" || l.kind === "meta" ? (
              <tr key={i}>
                <td colSpan={3} className="bg-cloud-line/70 px-3 py-0.5 text-2xs text-ink-mute select-none">
                  {l.kind === "hunk" ? (l.text ? `… ${l.text}` : "…") : l.text}
                </td>
              </tr>
            ) : (
              <tr key={i} className={cx(l.kind === "add" && "bg-[var(--diff-add)]", l.kind === "del" && "bg-[var(--diff-del)]")}>
                <td className="w-[1%] px-2 text-right text-2xs text-ink-mute/70 tabular-nums select-none">{l.old ?? ""}</td>
                <td className="w-[1%] px-2 text-right text-2xs text-ink-mute/70 tabular-nums select-none">{l.new ?? ""}</td>
                <td className="pr-3 whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">
                  <span
                    className={cx(
                      "mr-2 inline-block w-2 select-none",
                      l.kind === "add" ? "text-leaf" : l.kind === "del" ? "text-ember" : "text-transparent",
                    )}
                  >
                    {l.kind === "add" ? "+" : l.kind === "del" ? "−" : " "}
                  </span>
                  {l.text || " "}
                </td>
              </tr>
            ),
          )}
        </tbody>
      </table>
    </div>
  );
});
