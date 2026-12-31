import { cx } from "@yume/ui";
import type { Comparison, Thread } from "@yume/protocol";
import { useT, type Messages } from "../i18n/index.ts";
import { contendersOf } from "../lib/compare.ts";
import { isAtWork, type RowState } from "../lib/sidebar.ts";
import { archiveComparison } from "../state/archive.ts";
import { archiveContenders, deleteComparison, renameComparison, reopenContenders } from "../state/compare.ts";
import { attempt, selectComparison, useApp } from "../state/store.ts";
import { menuPoint, openContextMenu, openMenuFrom, type MenuEntry } from "./ContextMenu.tsx";
import { IconArchive, IconBranch, IconCompare, IconMore, IconPencil, IconTrash, IconUnarchive } from "./icons.tsx";
import { ArchiveButton, RenameInput, RowButton, rowClass, RowMark, Slot, ThreadNumber, useRename } from "./SidebarRow.tsx";

const reopen = (comparison: Comparison, threads: Thread[]) => reopenContenders(threads.map((x) => x.id)).then(() => selectComparison(comparison.id));

/** What can be done to a comparison as a whole, from the sidebar and from its own header. */
export function comparisonEntries(t: Messages, comparison: Comparison, threads: Thread[], rename: () => void): MenuEntry[] {
  const open = threads.filter((x) => !x.archivedAt).map((x) => x.id);
  const busy = threads.some(isAtWork);
  return [
    { id: "rename", label: t.common.rename, icon: <IconPencil width={16} height={16} />, onSelect: rename },
    ...(open.length
      ? [
          { id: "archive", label: t.sidebar.archive, icon: <IconArchive width={16} height={16} />, confirm: busy ? t.archive.stop : undefined, onSelect: () => attempt(archiveComparison(comparison)) },
          {
            id: "archive-worktrees",
            label: t.compare.archiveWorktrees,
            icon: <IconBranch width={16} height={16} />,
            confirm: t.compare.archiveWorktreesConfirm,
            onSelect: () => attempt(archiveContenders(comparison.id, open, true)),
          },
        ]
      : [{ id: "reopen", label: t.sidebar.reopen, icon: <IconUnarchive width={16} height={16} />, onSelect: () => attempt(reopen(comparison, threads)) }]),
    { id: "sep", separator: true },
    {
      id: "delete",
      label: t.common.delete,
      icon: <IconTrash width={16} height={16} />,
      danger: true,
      ask: { title: t.compare.deleteTitle, note: t.compare.deleteNote, action: t.sidebar.deleteConfirm },
      onSelect: () => attempt(deleteComparison(threads.map((x) => x.id))),
    },
  ];
}

/** A comparison in the sidebar: one entry for the whole group, its contenders right under it while it is open. */
export function CompareRow({ comparison, active, state, number }: { comparison: Comparison; active: boolean; state: RowState | null; number?: number }) {
  const t = useT();
  const threads = contendersOf(comparison, useApp((s) => s.threads));
  const rename = useRename((title) => attempt(renameComparison(comparison.id, title)), comparison.title);
  const entries = () => comparisonEntries(t, comparison, threads, rename.start);
  const archived = threads.every((x) => x.archivedAt);

  if (rename.editing) return <RenameInput value={comparison.title} label={t.compare.title} maxLength={200} onDone={rename.onDone} />;

  return (
    <div
      onContextMenu={(e) => {
        e.preventDefault();
        openContextMenu(menuPoint(e), t.compare.actions, entries(), e.currentTarget);
      }}
      className={rowClass(active, archived)}
    >
      <button
        ref={rename.button}
        type="button"
        onClick={() => void selectComparison(comparison.id)}
        onKeyDown={(e) => {
          if (e.key === "F2") {
            e.preventDefault();
            rename.start();
          }
        }}
        aria-current={active ? "page" : undefined}
        aria-keyshortcuts={number ? `Control+${number} Meta+${number}` : undefined}
        title={comparison.title}
        className="yume-item flex h-full min-w-0 flex-1 items-center gap-2 rounded-chip pr-1 pl-2 text-left text-sm"
      >
        <IconCompare width={15} height={15} className="shrink-0 opacity-85" aria-label={t.compare.name} />
        {number && <ThreadNumber digit={number} />}
        <span className={cx("min-w-0 flex-1 truncate", state === "unread" && "font-medium text-white")}>{comparison.title}</span>
      </button>
      <Slot
        info={
          <>
            {state && <RowMark state={state} />}
            {state !== "waiting" && state !== "running" && (
              <span className="text-2xs text-white/75" title={t.compare.lineup}>
                {threads.length}
              </span>
            )}
          </>
        }
      >
        {archived ? (
          <RowButton label={t.sidebar.reopen} onClick={() => attempt(reopen(comparison, threads))}>
            <IconUnarchive width={16} height={16} />
          </RowButton>
        ) : (
          <ArchiveButton busy={() => threads.some(isAtWork)} onArchive={() => attempt(archiveComparison(comparison))} />
        )}
        <RowButton label={t.sidebar.actionsFor(comparison.title)} menu onClick={(e) => openMenuFrom(e.currentTarget, t.compare.actions, entries())}>
          <IconMore width={16} height={16} />
        </RowButton>
      </Slot>
    </div>
  );
}
