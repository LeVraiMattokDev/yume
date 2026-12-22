import { Fragment, useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { StreamingMark, cx } from "@yume/ui";
import type { Thread } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { groupThreads } from "../lib/compare.ts";
import { relativeTime, shortAge } from "../lib/format.ts";
import { kbd } from "../lib/kbd.ts";
import { compactModel } from "../lib/models.ts";
import { splitPinned } from "../lib/sidebar.ts";
import {
  NO_PROJECT,
  attempt,
  deleteThread,
  openMcp,
  openScreen,
  removeProject,
  renameProject,
  renameThread,
  reopenThread,
  selectThread,
  settleThread,
  startNewThread,
  startScratchThread,
  toggleArchived,
  togglePin,
  toggleProject,
  useApp,
  mcpSummary,
} from "../state/store.ts";
import {
  IconAgents,
  IconArchive,
  IconBranch,
  IconChevron,
  IconFolder,
  IconFolderMinus,
  IconGauge,
  IconHome,
  IconMore,
  IconPencil,
  IconPin,
  IconPlug,
  IconPlus,
  IconSearch,
  IconSettings,
  IconTrash,
  IconUnarchive,
} from "./icons.tsx";
import { BakuPill } from "./baku/BakuPill.tsx";
import { CommandPalette, openPalette } from "./CommandPalette.tsx";
import { CompareRow } from "./CompareRow.tsx";
import { DaemonStatus } from "./DaemonStatus.tsx";
import { Moon } from "./Moon.tsx";
import { menuPoint, openContextMenu, openMenuFrom, type MenuEntry } from "./ContextMenu.tsx";
import { modelLabel } from "./ModelPicker.tsx";
import { Phase } from "./Phase.tsx";
import { effortLabel } from "./EffortPicker.tsx";
import { SubagentDot } from "./SubagentDot.tsx";
import { Tooltip } from "./Tooltip.tsx";
import { UpdateCard } from "./Update.tsx";
import { ProjectForm } from "./ProjectForm.tsx";

/** Thread tree of a project: sub-threads (started by an agent) under their parent. */
function treeOf(list: Thread[]): { thread: Thread; depth: number; children: Thread[] }[] {
  const ids = new Set(list.map((t) => t.id));
  const children = new Map<string, Thread[]>();
  for (const t of list) if (t.parentThreadId && ids.has(t.parentThreadId)) children.set(t.parentThreadId, [...(children.get(t.parentThreadId) ?? []), t]);
  const out: { thread: Thread; depth: number; children: Thread[] }[] = [];
  const walk = (t: Thread, depth: number) => {
    out.push({ thread: t, depth, children: children.get(t.id) ?? [] });
    for (const c of children.get(t.id) ?? []) walk(c, depth + 1);
  };
  for (const t of list) if (!t.parentThreadId || !ids.has(t.parentThreadId)) walk(t, 0);
  return out;
}

/** Threads waiting for an approval. */
function useWaitingApprovals(): Set<string> {
  const approvals = useApp((s) => s.approvals);
  return new Set(approvals.map((a) => a.threadId));
}

/**
 * Threads that appear after the list loaded (created here, by an agent or on another device): their
 * row rises in once. The first load, and a reload after switching daemons, stays still.
 */
const arrivals = { primed: false, seen: new Map<string, number>() };
const ARRIVAL_MS = 400;

function noteArrivals(threads: Thread[]) {
  if (!threads.length) {
    arrivals.primed = false;
    arrivals.seen.clear();
    return;
  }
  const now = performance.now();
  for (const t of threads) if (!arrivals.seen.has(t.id)) arrivals.seen.set(t.id, arrivals.primed ? now : 0);
  arrivals.primed = true;
}

const arrived = (id: string) => performance.now() - (arrivals.seen.get(id) || -Infinity) < ARRIVAL_MS;

/** Sidebar painted directly on the sky: white text, no card. */
export function Sidebar() {
  const projects = useApp((s) => s.projects);
  // The Bakus have a place of their own.
  const threads = useApp((s) => s.threads).filter((x) => !x.bakuId);
  noteArrivals(threads);
  const activeThreadId = useApp((s) => s.activeThreadId);
  const activeComparisonId = useApp((s) => s.activeComparisonId);
  const showArchived = useApp((s) => s.showArchived);
  const pinnedIds = useApp((s) => s.pinnedThreads);
  const comparisons = useApp((s) => s.comparisons);
  const expanded = useApp((s) => s.expandedProjects);
  // Primitives only: a selector returning a fresh object would re-render forever.
  const mcpCount = useApp((s) => mcpSummary(s.mcpServers).enabled);
  const mcpFailing = useApp((s) => mcpSummary(s.mcpServers).failing);
  const waiting = useWaitingApprovals();
  const withBakus = useApp((s) => Boolean(s.settings?.bakus));
  const [adding, setAdding] = useState(false);
  const nav = useRef<HTMLElement>(null);
  const t = useT();

  // Opened from elsewhere (the palette, a shortcut), its row may be out of sight in a long list.
  useEffect(() => {
    nav.current!.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, [activeThreadId, activeComparisonId]);

  const archivedCount = threads.filter((x) => x.archivedAt).length;
  const visible = showArchived ? threads : threads.filter((x) => !x.archivedAt);
  const placeOf = new Map(comparisons.flatMap((c) => c.threadIds.map((id, place) => [id, place] as const)));
  const { pinned, rest } = splitPinned(visible, pinnedIds, (id) => placeOf.has(id));
  const pinnedSet = new Set(pinned.map((x) => x.id));
  const byProject = new Map<string, Thread[]>();
  for (const x of rest) byProject.set(x.projectId, [...(byProject.get(x.projectId) ?? []), x]);

  // Threads without a project first (Claude Code style), then the projects.
  const scratch = projects.find((p) => p.scratch);
  const rows: Row[] = [
    { id: NO_PROJECT, name: t.sidebar.chats, path: scratch?.path, list: (scratch && byProject.get(scratch.id)) || [], home: true },
    ...projects.filter((p) => !p.scratch).map((p) => ({ id: p.id, name: p.name, path: p.path, list: byProject.get(p.id) ?? [], home: false })),
  ];
  const rowProps = { activeThreadId, waiting, pinned: pinnedSet };

  return (
    <aside className="flex h-full min-h-0 flex-col text-white">
      <header className="@container/brand flex items-center gap-2.5 pt-5 pr-3 pb-4 pl-5">
        <Moon size={30} />
        <span className="font-display text-xl font-medium">Yume</span>
        {/* Gives way to the pill in a narrow sidebar. */}
        <span className={cx("text-sm text-white/70", withBakus && "hidden @[15rem]/brand:inline")} lang="ja" aria-hidden="true">
          夢
        </span>
        <BakuPill />
      </header>

      <div className="space-y-2 px-3">
        <button
          type="button"
          onClick={() => startNewThread()}
          className="flex w-full items-center gap-2 rounded-control bg-cloud px-3.5 py-2.5 text-sm font-medium text-ink shadow-[var(--shadow-ink-sm)] transition-transform duration-150 hover:-translate-y-px active:translate-y-0 active:scale-[0.98] disabled:opacity-60"
        >
          <IconPlus className="text-sky-ink" />
          {t.sidebar.newThread}
          <kbd className="ml-auto font-sans text-2xs font-normal text-ink-mute">{kbd("Mod+N")}</kbd>
        </button>
        <button
          type="button"
          onClick={openPalette}
          aria-haspopup="dialog"
          className="flex w-full items-center gap-2 rounded-chip yume-item bg-white/10 px-2.5 py-1.5 text-sm text-white/80 transition-colors hover:bg-white/14 hover:text-white"
        >
          <IconSearch width={16} height={16} className="shrink-0" />
          <span className="flex-1 text-left">{t.sidebar.search}</span>
          <kbd className="font-sans text-2xs text-white/70">{kbd("Mod+K")}</kbd>
        </button>
      </div>

      <nav ref={nav} className="yume-scroll-sky mt-4 min-h-0 flex-1 overflow-y-auto px-3 pb-4" aria-label={t.sidebar.nav}>
        {pinned.length > 0 && (
          <section className="mb-3" aria-label={t.sidebar.pinned}>
            <h2 className="mb-1 flex items-center gap-1.5 px-2 text-xs font-medium text-white/75">
              <IconPin width={13} height={13} />
              {t.sidebar.pinned}
            </h2>
            <ul className="space-y-px">
              {pinned.map((thread) => (
                <li key={thread.id}>
                  <ThreadRow thread={thread} active={thread.id === activeThreadId} child={false} subagents={[]} waiting={waiting.has(thread.id)} pinned place={placeOf.get(thread.id)} apart />
                </li>
              ))}
            </ul>
          </section>
        )}

        <ul className="mb-3">
          <ProjectRow row={rows[0]!} expanded={expanded.includes(NO_PROJECT)} {...rowProps} />
        </ul>
        <div className="mb-1 flex items-center justify-between pl-2">
          <h2 className="text-xs font-medium text-white/75">{t.sidebar.projects}</h2>
          <Tooltip label={t.sidebar.addProject}>
            <button
              type="button"
              onClick={() => setAdding((v) => !v)}
              aria-expanded={adding}
              className="grid size-6 place-items-center rounded-icon text-white/75 hover:bg-white/10 hover:text-white"
              aria-label={t.sidebar.addProject}
            >
              <IconPlus width={16} height={16} />
            </button>
          </Tooltip>
        </div>

        {adding && (
          <div className="mb-3">
            <ProjectForm tone="sky" onDone={() => setAdding(false)} />
          </div>
        )}

        <ul className="space-y-0.5">
          {rows.slice(1).map((row) => (
            <ProjectRow key={row.id} row={row} expanded={expanded.includes(row.id)} {...rowProps} />
          ))}
        </ul>
        {archivedCount > 0 && (
          <button
            type="button"
            onClick={toggleArchived}
            className="mt-3 flex min-h-6 items-center gap-2 rounded-chip yume-item px-2 py-1 text-xs text-white/75 hover:bg-white/8 hover:text-white"
          >
            <IconArchive width={14} height={14} />
            {showArchived ? t.sidebar.hideArchived : t.sidebar.archived(archivedCount)}
          </button>
        )}
      </nav>

      <UpdateCard />
      {/* The footer rests on the painted clouds: every control sits on its own cloud paper pill,
          ink on paper, so it reads on white clouds as well as on the deep sky, in every theme. */}
      <footer className="flex items-center gap-2 px-3 pt-2 pb-3">
        <DaemonStatus />
        <div className="ml-auto flex shrink-0 items-center gap-0.5 rounded-full bg-cloud/95 p-0.5 shadow-[var(--shadow-ink-sm)] ring-1 ring-ink/5">
          <FooterButton label={t.sidebar.usage} onClick={() => openScreen("usage")}>
            <IconGauge width={18} height={18} />
          </FooterButton>
          <FooterButton label={t.sidebar.mcp} onClick={() => openMcp()}>
            <IconPlug width={18} height={18} />
            {mcpCount > 0 && (
              <span
                className={cx(
                  "absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full px-1 text-[0.6875rem] leading-none font-semibold text-white ring-2 ring-cloud",
                  mcpFailing > 0 ? "bg-ember" : "bg-sky",
                )}
              >
                {mcpCount}
              </span>
            )}
          </FooterButton>
          <FooterButton label={t.sidebar.settings} onClick={() => openScreen("settings")}>
            <IconSettings width={18} height={18} />
          </FooterButton>
        </div>
      </footer>
      <CommandPalette />
    </aside>
  );
}

function FooterButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip label={label}>
      <button
        type="button"
        onClick={onClick}
        className="yume-press relative grid size-8 shrink-0 place-items-center rounded-full text-ink-soft transition-colors hover:bg-cloud-line hover:text-ink active:bg-cloud-shade active:text-ink"
        aria-label={label}
      >
        {children}
      </button>
    </Tooltip>
  );
}

/** Small square button of a row (24 px), shown on hover or focus in the row's fixed slot. */
export function RowButton({ label, onClick, children, menu }: { label: string; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void; children: ReactNode; menu?: boolean }) {
  return (
    <Tooltip label={label}>
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        aria-haspopup={menu ? "menu" : undefined}
        className="grid size-6 shrink-0 place-items-center rounded-icon text-white/80 hover:bg-white/15 hover:text-white data-[menu-open]:bg-white/15"
      >
        {children}
      </button>
    </Tooltip>
  );
}

/** How long ago a thread last moved. It keeps counting while nothing else happens. */
function Age({ at }: { at: number }) {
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

/**
 * Right end of a row: the row's info (count, time, state) and its buttons share one grid cell, so the
 * slot keeps the width of the wider one and nothing reflows. The info fades out and the buttons fade
 * in on hover, on focus and while the row's menu is open.
 */
export function Slot({ info, children }: { info: ReactNode; children: ReactNode }) {
  return (
    <span className="mr-1 grid h-6 shrink-0 items-center justify-items-end">
      <span className="pointer-events-none flex items-center justify-end pr-1 whitespace-nowrap transition-opacity [grid-area:1/1] group-focus-within:opacity-0 group-hover:opacity-0 group-data-[menu-open]:opacity-0 group-has-[[data-menu-open]]:opacity-0">
        {info}
      </span>
      <span className="flex opacity-0 transition-opacity [grid-area:1/1] group-focus-within:opacity-100 group-hover:opacity-100 group-data-[menu-open]:opacity-100 group-has-[[data-menu-open]]:opacity-100">
        {children}
      </span>
    </span>
  );
}

/** Inline rename field: Enter or a click elsewhere saves, Esc cancels (and never stops the agent). */
export function RenameInput({ value, label, maxLength, onDone }: { value: string; label: string; maxLength: number; onDone: (next: string | null, refocus: boolean) => void }) {
  const [text, setText] = useState(value);
  const done = useRef(false);
  const finish = (next: string | null, refocus: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(next, refocus);
  };
  return (
    <input
      autoFocus
      value={text}
      maxLength={maxLength}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => finish(text, false)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          finish(text, true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          finish(null, true);
        }
      }}
      aria-label={label}
      className="w-full rounded-chip bg-white/90 px-2 py-1.5 text-sm text-ink outline-none ring-2 ring-glow"
    />
  );
}

/** Editing state of a row: focus goes back to the row's button once the field closes from the keyboard. */
export function useRename(save: (next: string) => void, current: string) {
  const [editing, setEditing] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (!editing && refocus.current) {
      refocus.current = false;
      button.current?.focus();
    }
  }, [editing]);
  const onDone = (next: string | null, back: boolean) => {
    refocus.current = back;
    setEditing(false);
    const value = next?.trim();
    if (value && value !== current) save(value);
  };
  return { editing, start: () => setEditing(true), button, onDone };
}

type Row = { id: string; name: string; path?: string; list: Thread[]; home: boolean };

/** A project (or the "Chats" entry) and its threads. A click opens or closes it; right click or "more": its actions. */
function ProjectRow({
  row,
  expanded,
  activeThreadId,
  waiting,
  pinned,
}: {
  row: Row;
  expanded: boolean;
  activeThreadId: string | null;
  waiting: Set<string>;
  pinned: Set<string>;
}) {
  const t = useT();
  const rename = useRename((name) => attempt(renameProject(row.id, name)), row.name);
  const list = row.list;
  const comparisons = useApp((s) => s.comparisons);
  const activeComparisonId = useApp((s) => s.activeComparisonId);
  const newThread = () => {
    toggleProject(row.id, true);
    if (row.home) startScratchThread();
    else startNewThread(row.id);
  };

  const entries = (): MenuEntry[] => [
    { id: "new", label: t.sidebar.newThread, icon: <IconPlus width={16} height={16} />, onSelect: newThread },
    ...(row.home
      ? []
      : ([
          { id: "rename", label: t.common.rename, icon: <IconPencil width={16} height={16} />, onSelect: rename.start },
          { id: "sep", separator: true },
          {
            id: "remove",
            label: t.sidebar.removeProject,
            icon: <IconFolderMinus width={16} height={16} />,
            danger: true,
            ask: { title: t.sidebar.removeProjectTitle(row.name), note: t.sidebar.removeProjectNote, action: t.sidebar.remove },
            onSelect: () => attempt(removeProject(row.id)),
          },
        ] satisfies MenuEntry[])),
  ];

  return (
    <li>
      {rename.editing ? (
        <RenameInput value={row.name} label={t.project.projectName} maxLength={120} onDone={rename.onDone} />
      ) : (
        <div
          className="group relative flex items-center rounded-chip text-white/85 hover:bg-white/8 hover:text-white data-[menu-open]:bg-white/10"
          onContextMenu={(e) => {
            e.preventDefault();
            openContextMenu(menuPoint(e), t.sidebar.projectActions, entries(), e.currentTarget);
          }}
        >
          <button
            ref={rename.button}
            type="button"
            onClick={() => toggleProject(row.id)}
            onKeyDown={(e) => {
              if (e.key === "F2" && !row.home) {
                e.preventDefault();
                rename.start();
              }
            }}
            aria-expanded={expanded}
            title={row.path}
            className="flex min-w-0 flex-1 items-center gap-2 rounded-chip yume-item py-1.5 pl-2 text-left text-sm"
          >
            {row.home ? <IconHome width={16} height={16} className="shrink-0 opacity-80" /> : <IconFolder width={16} height={16} className="shrink-0 opacity-80" />}
            <span className="truncate font-medium">{row.name}</span>
            <IconChevron width={14} height={14} className={cx("shrink-0 opacity-70 transition-transform", !expanded && "-rotate-90")} />
          </button>
          <Slot
            info={
              !expanded && list.length > 0 ? (
                <span className="text-2xs text-white/75" title={t.sidebar.threadCount(list.length)} aria-label={t.sidebar.threadCount(list.length)}>
                  {list.length}
                </span>
              ) : null
            }
          >
            <RowButton label={t.sidebar.newThreadIn(row.name)} onClick={newThread}>
              <IconPlus width={16} height={16} />
            </RowButton>
            <RowButton label={t.sidebar.actionsFor(row.name)} menu onClick={(e) => openMenuFrom(e.currentTarget, t.sidebar.projectActions, entries())}>
              <IconMore width={16} height={16} />
            </RowButton>
          </Slot>
        </div>
      )}
      {expanded && (
        <ul className="mt-0.5 mb-2 ml-[15px] space-y-px border-l border-white/20 pl-2">
          {list.length === 0 && (
            <li>
              <button
                type="button"
                onClick={newThread}
                className="flex w-full items-center gap-2 rounded-chip yume-item px-2 py-1.5 text-left text-sm text-white/75 hover:bg-white/8 hover:text-white"
              >
                <IconPlus width={14} height={14} />
                {t.sidebar.newThread}
              </button>
            </li>
          )}
          {groupThreads(list, comparisons).map(({ key, comparison, threads }) => {
            const rows = treeOf(threads).map(({ thread, depth, children }) => (
              <li key={thread.id} className={cx(arrived(thread.id) && "yume-enter")} style={depth ? { paddingLeft: Math.min(depth, 3) * 12 } : undefined}>
                <ThreadRow
                  thread={thread}
                  active={thread.id === activeThreadId}
                  child={depth > 0}
                  subagents={children}
                  waiting={waiting.has(thread.id)}
                  pinned={pinned.has(thread.id)}
                  place={depth ? undefined : comparison?.threadIds.indexOf(thread.id)}
                />
              </li>
            ));
            if (!comparison) return <Fragment key={key}>{rows}</Fragment>;
            const open = key === activeComparisonId || threads.some((x) => x.id === activeThreadId);
            return (
              <li key={key} className={cx(arrived(threads[0]!.id) && "yume-enter")}>
                <CompareRow comparison={comparison} active={key === activeComparisonId} waiting={!open && threads.some((x) => waiting.has(x.id))} />
                {open && <ul className="yume-unfold mt-px ml-[15px] space-y-px border-l border-white/20 pl-2">{rows}</ul>}
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

function ThreadRow({
  thread,
  active,
  child,
  subagents,
  waiting,
  pinned,
  place,
  apart,
}: {
  thread: Thread;
  active: boolean;
  child: boolean;
  subagents: Thread[];
  waiting: boolean;
  pinned: boolean;
  /** In a comparison: which contender it is. The title is the same for all, so the model names the row. */
  place?: number;
  /** Away from its comparison: the title tells which one it belongs to. */
  apart?: boolean;
}) {
  const t = useT();
  const providers = useApp((s) => s.providers);
  const agent = modelLabel(providers, thread, t);
  const rename = useRename((title) => attempt(renameThread(thread.id, title)), thread.title);
  const archived = thread.archivedAt !== null;
  const running = subagents.filter((x) => x.status === "running").length;

  const entries = (): MenuEntry[] => [
    { id: "rename", label: t.common.rename, icon: <IconPencil width={16} height={16} />, onSelect: rename.start },
    ...(archived
      ? []
      : [{ id: "pin", label: pinned ? t.sidebar.unpin : t.sidebar.pin, icon: <IconPin width={16} height={16} />, onSelect: () => togglePin(thread.id, !pinned) }]),
    ...(archived
      ? [{ id: "reopen", label: t.sidebar.reopen, icon: <IconUnarchive width={16} height={16} />, onSelect: () => attempt(reopenThread(thread.id)) }]
      : [
          { id: "archive", label: t.sidebar.archive, icon: <IconArchive width={16} height={16} />, onSelect: () => attempt(settleThread(thread.id, false)) },
          ...(thread.worktree
            ? [
                {
                  id: "archive-worktree",
                  label: t.sidebar.archiveWorktree,
                  icon: <IconBranch width={16} height={16} />,
                  confirm: t.sidebar.archiveWorktreeConfirm,
                  onSelect: () => attempt(settleThread(thread.id, true)),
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
      confirm: t.sidebar.deleteConfirm,
      onSelect: () => attempt(deleteThread(thread.id)),
    },
  ];

  if (rename.editing) return <RenameInput value={thread.title} label={t.thread.title} maxLength={200} onDone={rename.onDone} />;

  return (
    <div
      onContextMenu={(e) => {
        e.preventDefault();
        openContextMenu(menuPoint(e), t.sidebar.threadActions, entries(), e.currentTarget);
      }}
      className={cx(
        "group relative flex items-center rounded-chip transition-colors data-[menu-open]:bg-white/10",
        active
          ? "bg-white/16 text-white shadow-[inset_0_0_0_1px_rgb(255_255_255/0.12)]"
          : archived
            ? "text-white/70 hover:bg-white/8 hover:text-white"
            : "text-white/85 hover:bg-white/8 hover:text-white",
      )}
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
        className="flex min-w-0 flex-1 items-center gap-2 rounded-chip yume-item py-1.5 pr-1 pl-2 text-left text-sm"
      >
        {child && <SubagentDot thread={thread} />}
        {place !== undefined ? (
          <Phase place={place} size={15} />
        ) : (
          thread.worktree && <IconBranch width={14} height={14} className="shrink-0 opacity-75" aria-label={t.common.worktree} />
        )}
        <span className="flex min-w-0 flex-1 flex-col items-start">
          <span className="w-full truncate" title={thread.title}>
            {place === undefined ? thread.title : compactModel(agent.provider, agent.model)}
            {place !== undefined && (apart || thread.effort) && <span className="text-white/75"> {apart ? thread.title : effortLabel(thread.effort!, t)}</span>}
          </span>
          {waiting && <span className="mt-0.5 rounded-full bg-glow px-1.5 py-px text-2xs font-medium text-night-deep">{t.sidebar.needsApproval}</span>}
        </span>
        {subagents.length > 0 && (
          <span
            className={cx("flex shrink-0 items-center gap-1 rounded-full px-1.5 py-px text-2xs", running ? "bg-glow/25 text-white" : "bg-white/10 text-white/75")}
            title={t.subagents.count(subagents.length, running)}
            aria-label={t.subagents.count(subagents.length, running)}
          >
            <IconAgents width={12} height={12} />
            {running || subagents.length}
          </span>
        )}
      </button>
      <Slot
        info={
          // A sub-agent already shows its state with its dot.
          thread.status === "running" && !child ? (
            <StreamingMark label={t.common.running} />
          ) : thread.status === "error" && !child ? (
            <span className="block size-1.5 rounded-full bg-ember" aria-label={t.common.error} />
          ) : archived ? (
            <IconArchive width={13} height={13} className="opacity-80" aria-label={t.common.archived} />
          ) : (
            <Age at={thread.updatedAt} />
          )
        }
      >
        <RowButton label={`${t.common.rename} (F2)`} onClick={rename.start}>
          <IconPencil width={15} height={15} />
        </RowButton>
        <RowButton label={t.sidebar.actionsFor(thread.title)} menu onClick={(e) => openMenuFrom(e.currentTarget, t.sidebar.threadActions, entries())}>
          <IconMore width={16} height={16} />
        </RowButton>
      </Slot>
    </div>
  );
}
