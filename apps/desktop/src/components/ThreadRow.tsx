import { AgentMark } from "./AgentMark.tsx";
import { memo, useEffect, useReducer } from "react";
import { cx } from "@yume/ui";
import type { Thread } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { relativeTime, shortAge } from "../lib/format.ts";
import { isAtWork, type RowState } from "../lib/sidebar.ts";
import { archiveThread, archivedWith } from "../state/archive.ts";
import { attempt, deleteThreads, renameThread, reopenThread, selectThread, startNewThread, togglePin, useApp } from "../state/store.ts";
import { menuPoint, openContextMenu, openMenuFrom, type MenuEntry } from "./ContextMenu.tsx";
import { effortLabel } from "./EffortPicker.tsx";
import { IconAgents, IconArchive, IconBranch, IconMore, IconPencil, IconPin, IconPlus, IconTrash, IconUnarchive } from "./icons.tsx";
import { contenderName } from "./ModelPicker.tsx";
import { Phase } from "./Phase.tsx";
import { ArchiveButton, RenameInput, RowButton, rowClass, RowMark, Slot, ThreadNumber, useRename } from "./SidebarRow.tsx";
import { SubagentDot } from "./SubagentDot.tsx";

/** How long ago something happened. It keeps counting while nothing else does. */
export function Age({ at }: { at: number }) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const timer = setInterval(tick, 60_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <span className="text-2xs text-white/75" title={relativeTime(at)}>
      {shortAge(at)}
    </span>
  );
}

/** A thread in the sidebar. A click opens it, F2 renames it, right click or "more" shows what else can be done. */
export const ThreadRow = memo(function ThreadRow({
  thread,
  number,
  active,
  child,
  subagents,
  working,
  state,
  pinned,
  place,
  apart,
}: {
  thread: Thread;
  number?: number;
  active: boolean;
  child: boolean;
  /** Sub-threads right under it, and how many of them work. */
  subagents: number;
  working: number;
  state: RowState | null;
  pinned: boolean;
  /** In a comparison: which contender it is. The title is the same for all, so the model names the row. */
  place?: number;
  /** Away from its comparison: the title tells which one it belongs to. */
  apart: boolean;
}) {
  const t = useT();
  const providers = useApp((s) => s.providers);
  const project = useApp((s) => s.projects.find((p) => p.id === thread.projectId && !p.scratch));
  const name = place === undefined ? thread.title : contenderName(providers, thread, t);
  const rename = useRename((title) => attempt(renameThread(thread.id, title)), thread.title);
  const archived = thread.archivedAt !== null;
  const busy = () => archivedWith(thread).some(isAtWork);
  const reopen = () => attempt(reopenThread(thread.id).then(() => selectThread(thread.id)));
  // A sub-agent already shows the rest with its dot.
  const mark = child && state !== "waiting" ? null : state;

  const entries = (): MenuEntry[] => [
    ...(project ? [{ id: "new", label: t.sidebar.newThreadIn(project.name), icon: <IconPlus width={16} height={16} />, onSelect: () => startNewThread(project.id) }] : []),
    { id: "rename", label: t.common.rename, icon: <IconPencil width={16} height={16} />, onSelect: rename.start },
    ...(archived
      ? [{ id: "reopen", label: t.sidebar.reopen, icon: <IconUnarchive width={16} height={16} />, onSelect: reopen }]
      : [
          { id: "pin", label: pinned ? t.sidebar.unpin : t.sidebar.pin, icon: <IconPin width={16} height={16} />, onSelect: () => togglePin(thread.id, !pinned) },
          {
            id: "archive",
            label: t.sidebar.archive,
            icon: <IconArchive width={16} height={16} />,
            confirm: busy() ? t.archive.stop : undefined,
            onSelect: () => attempt(archiveThread(thread)),
          },
          ...(thread.worktree
            ? [
                {
                  id: "archive-worktree",
                  label: t.sidebar.archiveWorktree,
                  icon: <IconBranch width={16} height={16} />,
                  confirm: t.sidebar.archiveWorktreeConfirm,
                  onSelect: () => attempt(archiveThread(thread, true)),
                },
              ]
            : []),
        ]),
    { id: "sep", separator: true },
    {
      id: "delete",
      label: t.common.delete,
      icon: <IconTrash width={16} height={16} />,
      danger: true,
      ...(thread.worktree ? { ask: { title: t.sidebar.deleteTitle, note: t.sidebar.deleteNote, action: t.sidebar.deleteConfirm } } : { confirm: t.sidebar.deleteConfirm }),
      onSelect: () => attempt(deleteThreads([thread.id])),
    },
  ];

  if (rename.editing) return <RenameInput value={thread.title} label={t.thread.title} maxLength={200} onDone={rename.onDone} />;

  return (
    <div
      onContextMenu={(e) => {
        e.preventDefault();
        openContextMenu(menuPoint(e), t.sidebar.threadActions, entries(), e.currentTarget);
      }}
      className={rowClass(active, archived)}
    >
      <button
        ref={rename.button}
        type="button"
        onClick={() => void selectThread(thread.id)}
        onKeyDown={(e) => {
          if (e.key === "F2") {
            e.preventDefault();
            rename.start();
          }
        }}
        aria-current={active ? "page" : undefined}
        aria-keyshortcuts={number ? `Control+${number} Meta+${number}` : undefined}
        title={[thread.title, project?.name, thread.worktree?.branch].filter(Boolean).join("\n")}
        className="yume-item flex h-full min-w-0 flex-1 items-center gap-2 rounded-chip pr-1 pl-2 text-left text-sm"
      >
        <AgentMark id={thread.providerId} size={15} />
        {number && <ThreadNumber digit={number} />}
        {child && <SubagentDot thread={thread} />}
        {place !== undefined ? (
          <Phase place={place} size={15} />
        ) : (
          thread.worktree && <IconBranch width={14} height={14} className="shrink-0 opacity-75" aria-label={t.common.worktree} />
        )}
        <span className={cx("min-w-0 flex-1 truncate", state === "unread" && "font-medium text-white")}>
          {name}
          {place !== undefined && (apart || thread.effort) && <span className="text-white/75"> {apart ? thread.title : effortLabel(thread.effort!, t)}</span>}
        </span>
        {subagents > 0 && (
          <span
            className={cx("flex shrink-0 items-center gap-1 rounded-full px-1.5 py-px text-2xs", working ? "bg-glow/25 text-white" : "bg-white/10 text-white/75")}
            title={t.subagents.count(subagents, working)}
            aria-label={t.subagents.count(subagents, working)}
          >
            <IconAgents width={12} height={12} />
            {working || subagents}
          </span>
        )}
      </button>
      <Slot
        info={
          <>
            {mark && <RowMark state={mark} />}
            {mark !== "waiting" && mark !== "running" && <Age at={thread.archivedAt ?? thread.updatedAt} />}
          </>
        }
      >
        {archived ? (
          <RowButton label={t.sidebar.reopen} onClick={reopen}>
            <IconUnarchive width={16} height={16} />
          </RowButton>
        ) : (
          <ArchiveButton busy={busy} onArchive={() => attempt(archiveThread(thread))} />
        )}
        <RowButton label={t.sidebar.actionsFor(place === undefined ? thread.title : `${name}, ${thread.title}`)} menu onClick={(e) => openMenuFrom(e.currentTarget, t.sidebar.threadActions, entries())}>
          <IconMore width={16} height={16} />
        </RowButton>
      </Slot>
    </div>
  );
});
