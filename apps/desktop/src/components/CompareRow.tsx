import { StreamingMark, cx } from "@yume/ui";
import type { Comparison, Thread } from "@yume/protocol";
import { useT, type Messages } from "../i18n/index.ts";
import { contendersOf } from "../lib/compare.ts";
import { archiveContenders, deleteComparison, renameComparison, reopenContenders } from "../state/compare.ts";
import { attempt, selectComparison, useApp } from "../state/store.ts";
import { menuPoint, openContextMenu, openMenuFrom, type MenuEntry } from "./ContextMenu.tsx";
import { IconArchive, IconBranch, IconCompare, IconMore, IconPencil, IconTrash, IconUnarchive } from "./icons.tsx";
import { RenameInput, RowButton, Slot, useRename } from "./Sidebar.tsx";

/** What can be done to a comparison as a whole, from the sidebar and from its own header. */
export function comparisonEntries(t: Messages, comparison: Comparison, threads: Thread[], rename: () => void): MenuEntry[] {
  const open = threads.filter((x) => !x.archivedAt).map((x) => x.id);
  return [
    { id: "rename", label: t.common.rename, icon: <IconPencil width={16} height={16} />, onSelect: rename },
    ...(open.length
      ? [
          { id: "archive", label: t.sidebar.archive, icon: <IconArchive width={16} height={16} />, onSelect: () => attempt(archiveContenders(comparison.id, open, false)) },
          {
            id: "archive-worktrees",
            label: t.compare.archiveWorktrees,
            icon: <IconBranch width={16} height={16} />,
            confirm: t.compare.archiveWorktreesConfirm,
            onSelect: () => attempt(archiveContenders(comparison.id, open, true)),
          },
        ]
      : [{ id: "reopen", label: t.sidebar.reopen, icon: <IconUnarchive width={16} height={16} />, onSelect: () => attempt(reopenContenders(threads.map((x) => x.id))) }]),
    { id: "sep", separator: true },
    {
      id: "delete",
      label: t.common.delete,
      icon: <IconTrash width={16} height={16} />,
      danger: true,
      confirm: t.compare.deleteConfirm,
      onSelect: () => attempt(deleteComparison(threads.map((x) => x.id))),
    },
  ];
}

/** A comparison in the sidebar: one entry for the whole group, its contenders right under it while it is open. */
export function CompareRow({ comparison, active, waiting }: { comparison: Comparison; active: boolean; waiting: boolean }) {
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
      className={cx(
        "group relative flex items-center rounded-chip transition-colors data-[menu-open]:bg-white/10",
        active ? "bg-white/16 text-white shadow-[inset_0_0_0_1px_rgb(255_255_255/0.12)]" : "hover:bg-white/8 hover:text-white",
        !active && (archived ? "text-white/70" : "text-white/85"),
      )}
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
        className="flex min-w-0 flex-1 items-center gap-2 rounded-chip yume-item py-1.5 pr-1 pl-2 text-left text-sm"
      >
        <IconCompare width={15} height={15} className="shrink-0 opacity-85" aria-label={t.compare.name} />
        <span className="flex min-w-0 flex-1 flex-col items-start">
          <span className="w-full truncate" title={comparison.title}>
            {comparison.title}
          </span>
          {waiting && <span className="mt-0.5 rounded-full bg-glow px-1.5 py-px text-2xs font-medium text-night-deep">{t.sidebar.needsApproval}</span>}
        </span>
      </button>
      <Slot
        info={
          threads.some((x) => x.status === "running") ? (
            <StreamingMark label={t.common.running} />
          ) : archived ? (
            <IconArchive width={13} height={13} className="opacity-80" aria-label={t.common.archived} />
          ) : (
            <span className="text-2xs text-white/75" title={t.compare.lineup}>
              {threads.length}
            </span>
          )
        }
      >
        <RowButton label={`${t.common.rename} (F2)`} onClick={rename.start}>
          <IconPencil width={15} height={15} />
        </RowButton>
        <RowButton label={t.sidebar.actionsFor(comparison.title)} menu onClick={(e) => openMenuFrom(e.currentTarget, t.compare.actions, entries())}>
          <IconMore width={16} height={16} />
        </RowButton>
      </Slot>
    </div>
  );
}
