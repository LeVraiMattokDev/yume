import { useEffect, type CSSProperties, type ReactNode } from "react";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { rowTops, type SidebarRow } from "../lib/sidebar.ts";
import { usePresence } from "../lib/presence.ts";
import { undoArchive } from "../state/archive.ts";
import { attempt, toggleArchived, toggleFold, useApp } from "../state/store.ts";
import { IconArchive, IconChevron } from "./icons.tsx";
import { RowList, useRowHeights } from "./RowList.tsx";

/** How long the archive takes to slide, as `.yume-drawer` in app.css. */
const SLIDE_MS = 280;

const drawer = (height: string) => ({ "--drawer": height }) as CSSProperties;

/**
 * The archive, at the bottom of the sidebar: a line with its count, then the archived threads under
 * it once open. Both slide, so the line rises with what it opens. Nothing archived, nothing shown.
 */
export function Archived({ rows, count, current, children }: { rows: SidebarRow[]; count: number; current?: string; children: (row: SidebarRow) => ReactNode }) {
  const t = useT();
  const heights = useRowHeights();
  const undo = useApp((s) => s.justArchived);
  const wanted = useApp((s) => s.showArchived);
  const empty = rows.length === 0;
  const shown = wanted && !empty;
  const line = usePresence(!empty, SLIDE_MS);
  const panel = usePresence(shown, SLIDE_MS);
  // Emptied, it is closed for the next thread that comes in.
  useEffect(() => {
    if (wanted && empty) toggleArchived();
  }, [wanted, empty]);
  const inside = !shown && rows.some((row) => row.key === current || ("inside" in row && row.inside.some((x) => x.id === current)));

  return (
    <>
      <p role="status" className="sr-only">
        {undo && t.archive.done(undo.title)}
      </p>
      {line.mounted && (
        <div className="yume-drawer shrink-0" data-closing={line.closing || undefined} style={drawer("2.75rem")}>
          <div className="mx-3 mb-1.5 border-t border-white/15" />
          <div className={cx("mx-3 flex h-8 items-center rounded-chip transition-colors", inside ? "bg-white/16 text-white" : "text-white/85 hover:bg-white/8 hover:text-white")}>
            <button
              type="button"
              onClick={toggleArchived}
              aria-expanded={shown}
              aria-controls={panel.mounted ? "archived-threads" : undefined}
              className="yume-item flex h-full min-w-0 flex-1 items-center gap-2 rounded-chip pr-2 pl-2 text-left text-sm"
            >
              <IconArchive width={16} height={16} className="shrink-0 opacity-80" />
              <span className="min-w-0 truncate">
                {t.archive.title} <span className="ml-1 text-2xs text-white/75">{count}</span>
              </span>
              <IconChevron width={14} height={14} className={cx("shrink-0 opacity-70 transition-transform", !shown && "-rotate-90")} />
            </button>
            {undo && (
              <button type="button" onClick={() => attempt(undoArchive())} className="yume-item yume-tool-in mr-1 h-6 shrink-0 rounded-icon bg-white/14 px-2 text-xs font-medium text-white hover:bg-white/22">
                {t.archive.undo}
              </button>
            )}
          </div>
        </div>
      )}
      {panel.mounted && (
        <div className="yume-drawer shrink-0" data-closing={panel.closing || undefined} inert={panel.closing} style={drawer(`min(${rowTops(rows, heights).at(-1)! + 8}px, 60cqh)`)}>
          <div id="archived-threads" data-scroll-box className="yume-scroll-sky h-[var(--drawer)] overflow-x-hidden overflow-y-auto px-3 pt-0.5 pb-1.5">
            <RowList rows={rows} current={current} label={t.archive.title} onFold={toggleFold} className="w-[calc(100cqw-1.5rem)]">
              {children}
            </RowList>
          </div>
        </div>
      )}
    </>
  );
}
