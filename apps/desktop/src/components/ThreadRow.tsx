import { AgentMark } from "./AgentMark.tsx";
import { memo, useEffect, useReducer } from "react";
import { cx } from "@yume/ui";
import type { Thread } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { relativeTime, shortAge } from "../lib/format.ts";
import { isAtWork, type AgentState, type RowState } from "../lib/sidebar.ts";
import { archiveThread, archivedWith } from "../state/archive.ts";
import { attempt, deleteThreads, renameThread, reopenThread, selectThread, startNewThread, toggleFold, togglePin, useApp } from "../state/store.ts";
import { menuPoint, openContextMenu, openMenuFrom, type MenuEntry } from "./ContextMenu.tsx";
import { effortLabel } from "./EffortPicker.tsx";
import { IconArchive, IconBranch, IconChevron, IconMore, IconPencil, IconPin, IconPlus, IconTrash, IconUnarchive } from "./icons.tsx";
import { contenderName } from "./ModelPicker.tsx";
import { Phase } from "./Phase.tsx";
import { ArchiveButton, OverSlot, RenameInput, RowButton, rowClass, RowMark, Slot, ThreadNumber, UNDER_SLOT, useRename } from "./SidebarRow.tsx";
import { SubagentMark } from "./SubagentMark.tsx";
import { Tooltip } from "./Tooltip.tsx";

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

/** Folds the sub-agents of a thread, and counts them. Folded, it also tells what they are up to. */
function FoldButton({ threadId, title, count, working, folded, foldable, state }: {
  threadId: string; title: string; count: number; working: number; folded: boolean; foldable: boolean; state: AgentState;
}) {
  const t = useT();
  const alert = folded && (state === "waiting" || state === "failed") && t.subagents.state[state];
  const tip = [t.subagents.count(count, working), alert].filter(Boolean).join(", ");
  const label = [t.subagents.of(title, count, working), alert].filter(Boolean).join(", ");
  const look = "flex h-6 shrink-0 items-center gap-1 rounded-full text-2xs phone:h-9";
  if (!foldable) return <span className={cx(look, "px-2 text-white/75")} title={tip} aria-label={label}>{count}</span>;
  return (
    <Tooltip label={tip}>
      <button
        type="button"
        data-fold
        onClick={() => toggleFold(threadId)}
        aria-expanded={!folded}
        aria-label={label}
        className={cx(
          "yume-item yume-press mr-1 transition-colors duration-200 hover:bg-white/20 hover:text-white phone:mr-0 phone:pr-2 phone:pl-2",
          look,
          folded ? cx("text-white", state === "done" ? "bg-white/12 pl-2" : "bg-white/16 pl-1") : "pl-2 text-white/75",
        )}
      >
        {folded && state !== "done" && <SubagentMark state={state} />}
        {count}
        <IconChevron width={14} height={14} className={cx("transition-transform duration-300 ease-[cubic-bezier(0.3,1.5,0.5,1)]", folded && "-rotate-90")} />
      </button>
    </Tooltip>
  );
}

/** A thread in the sidebar. A click opens it, F2 renames it, right click or "more" shows what else can be done. */
export const ThreadRow = memo(function ThreadRow({
  thread,
  number,
  active,
  depth = 0,
  agent,
  subagents,
  working,
  folded,
  foldable,
  family,
  holds,
  state,
  pinned,
  place,
  apart,
}: {
  thread: Thread;
  number?: number;
  active: boolean;
  /** How far under the thread that started it. */
  depth?: number;
  /** Under the thread that started it: what this sub-agent is up to. */
  agent?: AgentState;
  /** Sub-agents under it, and how many of them work. */
  subagents: number;
  working: number;
  folded: boolean;
  foldable: boolean;
  /** What the folded sub-agents are up to. */
  family: AgentState;
  /** The thread on screen is folded in this one. */
  holds: boolean;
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
  const parentTitle = useApp((s) => (depth > 0 && thread.parentThreadId ? s.threads.find((x) => x.id === thread.parentThreadId)?.title : undefined));
  const name = place === undefined ? thread.title : contenderName(providers, thread, t);
  const rename = useRename((title) => attempt(renameThread(thread.id, title)), thread.title);
  const archived = thread.archivedAt !== null;
  const busy = () => archivedWith(thread).some(isAtWork);
  const reopen = () => attempt(reopenThread(thread.id).then(() => selectThread(thread.id)));
  const at = thread.archivedAt ?? thread.updatedAt;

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

  /** Nothing to follow any more: its age says more than its state. */
  const quiet = agent === "done" || agent === "archived";
  /** The fold button already takes room at the end of the row: the rest gives way to the title. */
  const tight = Boolean(agent) || subagents > 0;
  const model = agent && contenderName(providers, thread, t);
  const titleFor = place === undefined ? thread.title : `${name}, ${thread.title}`;
  const fold = subagents > 0 && <FoldButton threadId={thread.id} title={titleFor} count={subagents} working={working} folded={folded} foldable={foldable} state={family} />;
  const actions = (
    <>
      {archived ? (
        <RowButton label={t.sidebar.reopen} onClick={reopen}>
          <IconUnarchive width={16} height={16} />
        </RowButton>
      ) : (
        <ArchiveButton busy={busy} onArchive={() => attempt(archiveThread(thread))} />
      )}
      <RowButton label={t.sidebar.actionsFor(titleFor)} menu onClick={(e) => openMenuFrom(e.currentTarget, t.sidebar.threadActions, entries())}>
        <IconMore width={16} height={16} />
      </RowButton>
    </>
  );

  return (
    <div
      onContextMenu={(e) => {
        e.preventDefault();
        openContextMenu(menuPoint(e), t.sidebar.threadActions, entries(), e.currentTarget);
      }}
      className={rowClass(active, archived, holds)}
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
        aria-description={agent && parentTitle ? t.subagents.under(parentTitle, depth) : undefined}
        aria-keyshortcuts={number ? `Control+${number} Meta+${number}` : undefined}
        title={[thread.title, model, project?.name, thread.worktree?.branch].filter(Boolean).join("\n")}
        className="yume-item flex h-full min-w-0 flex-1 items-center gap-2 rounded-chip pr-1 pl-2 text-left text-sm"
      >
        {agent ? <SubagentMark state={agent} /> : <AgentMark id={thread.providerId} size={15} />}
        {number && <ThreadNumber digit={number} />}
        {agent ? (
          <span className={cx("min-w-0 flex-1 pr-1", UNDER_SLOT)}>
            <span className="block truncate leading-[1.35]">{thread.title}</span>
            <span className="flex items-center gap-1.5 text-2xs leading-[1.35] text-white/75">
              <AgentMark id={thread.providerId} size={12} />
              <span className="min-w-0 truncate">{model}</span>
              {thread.worktree && <IconBranch width={12} height={12} className="shrink-0" aria-label={t.common.worktree} />}
              <span className={quiet ? "sr-only" : "ml-auto shrink-0 text-white/90"}>{t.subagents.state[agent]}</span>
              {quiet && <span className="ml-auto shrink-0"><Age at={at} /></span>}
            </span>
          </span>
        ) : (
          <>
            {place !== undefined ? (
              <Phase place={place} size={15} />
            ) : (
              thread.worktree && <IconBranch width={14} height={14} className="shrink-0 opacity-75" aria-label={t.common.worktree} />
            )}
            <span className={cx("min-w-0 flex-1 truncate", tight && UNDER_SLOT, state === "unread" && "font-medium text-white")}>
              {name}
              {place !== undefined && (apart || thread.effort) && <span className="text-white/75"> {apart ? thread.title : effortLabel(thread.effort!, t)}</span>}
            </span>
          </>
        )}
      </button>
      {tight ? (
        <>
          <OverSlot>{actions}</OverSlot>
          {!agent && state && <span className="mr-1 flex shrink-0"><RowMark state={state} /></span>}
          {fold}
        </>
      ) : (
        <Slot
          info={
            <>
              {state && <RowMark state={state} />}
              {state !== "waiting" && state !== "running" && <Age at={at} />}
            </>
          }
        >
          {actions}
        </Slot>
      )}
    </div>
  );
});
