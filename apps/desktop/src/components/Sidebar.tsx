import { useEffect, useMemo, useRef, useState } from "react";
import { StreamingMark, cx } from "@yume/ui";
import type { Thread } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { relativeTime } from "../lib/format.ts";
import {
  NO_PROJECT,
  deleteThread,
  isNoProject,
  openMcp,
  openScreen,
  removeProject,
  renameProject,
  renameThread,
  reopenThread,
  selectProject,
  selectThread,
  setSearch,
  settleThread,
  startNewThread,
  startScratchThread,
  toggleArchived,
  useApp,
} from "../state/store.ts";
import {
  IconAgents,
  IconArchive,
  IconBranch,
  IconClose,
  IconFolder,
  IconFolderMinus,
  IconGauge,
  IconHome,
  IconMore,
  IconPencil,
  IconPlug,
  IconPlus,
  IconSearch,
  IconSettings,
  IconTrash,
} from "./icons.tsx";
import { DaemonStatus } from "./DaemonStatus.tsx";
import { Moon } from "./Moon.tsx";
import { menuPoint, openContextMenu, openMenuFrom, type MenuEntry } from "./ContextMenu.tsx";
import { SubagentDot } from "./SubagentDot.tsx";
import { UpdateButton } from "./UpdateButton.tsx";
import { ProjectForm } from "./ProjectForm.tsx";

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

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

/** Sidebar painted directly on the sky: white text, no card. */
export function Sidebar() {
  const projects = useApp((s) => s.projects);
  const threads = useApp((s) => s.threads);
  const activeProjectId = useApp((s) => s.activeProjectId);
  const noProject = useApp((s) => isNoProject(s));
  const activeThreadId = useApp((s) => s.activeThreadId);
  const search = useApp((s) => s.search);
  const showArchived = useApp((s) => s.showArchived);
  const mcpCount = useApp((s) => s.mcpServers.filter((m) => m.enabled).length);
  const [adding, setAdding] = useState(false);
  const t = useT();
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const query = fold(search.trim());
  const archivedCount = threads.filter((t) => t.archivedAt).length;
  const byProject = useMemo(() => {
    const map = new Map<string, Thread[]>();
    for (const t of threads) {
      if (!showArchived && t.archivedAt) continue;
      if (query && !fold(t.title).includes(query)) continue;
      map.set(t.projectId, [...(map.get(t.projectId) ?? []), t]);
    }
    return map;
  }, [threads, showArchived, query]);

  // Threads without a project first (Claude Code style), then the projects.
  const scratch = projects.find((p) => p.scratch);
  const rows = [
    { id: NO_PROJECT, name: t.sidebar.chats, path: scratch?.path, list: (scratch && byProject.get(scratch.id)) || [], home: true, expanded: noProject },
    ...projects
      .filter((p) => !p.scratch)
      .map((p) => ({ id: p.id, name: p.name, path: p.path, list: byProject.get(p.id) ?? [], home: false, expanded: p.id === activeProjectId })),
  ];

  const renderRow = (p: (typeof rows)[number]) => {
    if (query && !p.list.length) return null;
    return <ProjectRow key={p.id} row={p} expanded={p.expanded || Boolean(query)} activeThreadId={activeThreadId} />;
  };

  return (
    <aside className="flex h-full min-h-0 flex-col text-white">
      <header className="flex items-center gap-2.5 px-5 pt-5 pb-4">
        <Moon size={30} />
        <span className="font-display text-xl font-medium">Yume</span>
        <span className="text-sm text-white/45" lang="ja">
          夢
        </span>
      </header>

      <div className="space-y-2 px-3">
        <button
          type="button"
          onClick={() => startNewThread()}
          className="flex w-full items-center gap-2 rounded-control bg-cloud px-3.5 py-2.5 text-sm font-medium text-ink shadow-[var(--shadow-ink-sm)] transition-transform duration-150 hover:-translate-y-px active:translate-y-0 active:scale-[0.98] disabled:opacity-60"
        >
          <IconPlus className="text-sky-ink" />
          {t.sidebar.newThread}
          <kbd className="ml-auto font-sans text-2xs font-normal text-ink-mute">Ctrl N</kbd>
        </button>
        <label className="flex items-center gap-2 rounded-chip bg-white/10 px-2.5 py-1.5 text-sm text-white/80 ring-white/30 focus-within:bg-white/14 focus-within:ring-1">
          <IconSearch width={16} height={16} className="shrink-0 opacity-70" />
          <input
            ref={searchRef}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && (setSearch(""), e.currentTarget.blur())}
            placeholder={t.sidebar.search}
            aria-label={t.sidebar.searchThreads}
            className="min-w-0 flex-1 bg-transparent text-white outline-none placeholder:text-white/55 focus-visible:outline-none"
          />
          {search ? (
            <button type="button" onClick={() => setSearch("")} className="rounded-icon p-0.5 text-white/60 hover:text-white" aria-label={t.sidebar.clearSearch}>
              <IconClose width={14} height={14} />
            </button>
          ) : (
            <kbd className="font-sans text-2xs text-white/45">Ctrl K</kbd>
          )}
        </label>
      </div>

      <nav className="yume-scroll-sky mt-4 min-h-0 flex-1 overflow-y-auto px-3 pb-4" aria-label={t.sidebar.nav}>
        <ul className="mb-3">{renderRow(rows[0]!)}</ul>
        <div className="mb-1.5 flex items-center justify-between px-2">
          <h2 className="text-xs font-medium text-white/60">{t.sidebar.projects}</h2>
          <button
            type="button"
            onClick={() => setAdding((v) => !v)}
            className="rounded-icon p-0.5 text-white/60 hover:bg-white/10 hover:text-white"
            aria-label={t.sidebar.addProject}
            title={t.sidebar.addProject}
          >
            <IconPlus width={16} height={16} />
          </button>
        </div>

        {adding && (
          <div className="mb-3">
            <ProjectForm tone="sky" onDone={() => setAdding(false)} />
          </div>
        )}

        <ul className="space-y-0.5">
          {rows.slice(1).map(renderRow)}
        </ul>
        {query && byProject.size === 0 && <p className="px-2 py-2 text-sm text-white/60">{t.sidebar.noMatch}</p>}
        {archivedCount > 0 && (
          <button
            type="button"
            onClick={toggleArchived}
            className="mt-3 flex items-center gap-2 rounded-chip px-2 py-1 text-xs text-white/55 hover:bg-white/8 hover:text-white"
          >
            <IconArchive width={14} height={14} />
            {showArchived ? t.sidebar.hideArchived : t.sidebar.archived(archivedCount)}
          </button>
        )}
      </nav>

      {/* The footer rests on the painted clouds: every control sits on its own cloud paper pill,
          ink on paper, so it reads on white clouds as well as on the deep sky, in every theme. */}
      <footer className="flex items-center gap-2 px-3 pt-2 pb-3">
        <DaemonStatus />
        <span className="ml-auto" />
        <UpdateButton />
        <div className="flex shrink-0 items-center gap-0.5 rounded-full bg-cloud/95 p-0.5 shadow-[var(--shadow-ink-sm)] ring-1 ring-ink/5">
          <FooterButton label={t.sidebar.usage} onClick={() => openScreen("usage")}>
            <IconGauge width={17} height={17} />
          </FooterButton>
          <FooterButton label={t.mcp.title} title="MCP" onClick={() => openMcp()}>
            <IconPlug width={17} height={17} />
            {mcpCount > 0 && (
              <span className="absolute -top-1 -right-1 grid h-4 min-w-4 place-items-center rounded-full bg-sky px-1 text-[0.6875rem] leading-none font-semibold text-white ring-2 ring-cloud">
                {mcpCount}
              </span>
            )}
          </FooterButton>
          <FooterButton label={t.sidebar.settings} onClick={() => openScreen("settings")}>
            <IconSettings width={17} height={17} />
          </FooterButton>
        </div>
      </footer>
    </aside>
  );
}

function FooterButton({ label, title, onClick, children }: { label: string; title?: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="yume-press relative grid size-7 shrink-0 place-items-center rounded-full text-ink-soft transition-colors hover:bg-cloud-line hover:text-ink active:bg-cloud-shade active:text-ink"
      aria-label={label}
      title={title ?? label}
    >
      {children}
    </button>
  );
}

type Row = { id: string; name: string; path?: string; list: Thread[]; home: boolean };

/** A project (or the "no project" entry) and its threads. Right click or the "more" button: its actions. */
function ProjectRow({ row, expanded, activeThreadId }: { row: Row; expanded: boolean; activeThreadId: string | null }) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(row.name);
  const list = row.list;

  function commit() {
    setEditing(false);
    const next = name.trim();
    if (next && next !== row.name) void renameProject(row.id, next);
    else setName(row.name);
  }

  const entries = (): MenuEntry[] => [
    {
      id: "new",
      label: t.sidebar.newThread,
      icon: <IconPlus width={16} height={16} />,
      onSelect: () => (row.home ? startScratchThread() : startNewThread(row.id)),
    },
    ...(row.home
      ? []
      : ([
          { id: "rename", label: t.common.rename, icon: <IconPencil width={16} height={16} />, onSelect: () => (setName(row.name), setEditing(true)) },
          { id: "sep", separator: true },
          {
            id: "remove",
            label: t.sidebar.removeProject,
            icon: <IconFolderMinus width={16} height={16} />,
            danger: true,
            ask: { title: t.sidebar.removeProjectTitle(row.name), note: t.sidebar.removeProjectNote, action: t.sidebar.remove },
            onSelect: () => void removeProject(row.id),
          },
        ] satisfies MenuEntry[])),
  ];

  return (
    <li>
      {editing ? (
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") {
              setName(row.name);
              setEditing(false);
            }
          }}
          aria-label={t.project.projectName}
          className="w-full rounded-chip bg-white/90 px-2 py-1.5 text-sm text-ink outline-none"
        />
      ) : (
        <div
          className={cx(
            "group relative flex items-center rounded-chip data-[menu-open]:bg-white/10",
            expanded ? "text-white" : "text-white/75 hover:bg-white/8 hover:text-white",
          )}
          onContextMenu={(e) => {
            e.preventDefault();
            openContextMenu(menuPoint(e), t.sidebar.projectActions, entries(), e.currentTarget);
          }}
        >
          <button
            type="button"
            onClick={() => selectProject(row.id)}
            onDoubleClick={() => !row.home && (setName(row.name), setEditing(true))}
            title={row.path}
            className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-sm"
          >
            {row.home ? <IconHome width={16} height={16} className="shrink-0 opacity-70" /> : <IconFolder width={16} height={16} className="shrink-0 opacity-70" />}
            <span className="truncate font-medium">{row.name}</span>
            {!expanded && list.length > 0 && <span className="ml-auto text-2xs text-white/45 group-hover:hidden group-focus-within:hidden">{list.length}</span>}
          </button>
          <MoreButton label={t.sidebar.actionsFor(row.name)} menuLabel={t.sidebar.projectActions} entries={entries} />
        </div>
      )}
      {expanded && (
        <ul className="mt-0.5 mb-2 ml-[15px] space-y-px border-l border-white/15 pl-2">
          {list.length === 0 && <li className="px-2 py-1.5 text-sm text-white/50">{t.sidebar.noThreads}</li>}
          {treeOf(list).map(({ thread, depth, children }) => (
            <li key={thread.id} style={depth ? { paddingLeft: Math.min(depth, 3) * 12 } : undefined}>
              <ThreadRow thread={thread} active={thread.id === activeThreadId} child={depth > 0} subagents={children} />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** Discreet "more" button of a row, shown on hover or focus: opens the same menu as a right click. */
function MoreButton({ label, menuLabel, entries }: { label: string; menuLabel: string; entries: () => MenuEntry[] }) {
  return (
    <button
      type="button"
      onClick={(e) => openMenuFrom(e.currentTarget, menuLabel, entries())}
      aria-label={label}
      aria-haspopup="menu"
      className="mr-1 hidden shrink-0 rounded-icon p-0.5 text-white/70 group-focus-within:block group-hover:block hover:bg-white/15 hover:text-white data-[menu-open]:block data-[menu-open]:bg-white/15"
    >
      <IconMore width={16} height={16} />
    </button>
  );
}

function ThreadRow({ thread, active, child, subagents }: { thread: Thread; active: boolean; child: boolean; subagents: Thread[] }) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(thread.title);
  const archived = thread.archivedAt !== null;
  const running = subagents.filter((x) => x.status === "running").length;

  function commit() {
    setEditing(false);
    const next = title.trim();
    if (next && next !== thread.title) void renameThread(thread.id, next);
    else setTitle(thread.title);
  }

  const entries = (): MenuEntry[] => [
    { id: "rename", label: t.common.rename, icon: <IconPencil width={16} height={16} />, onSelect: () => (setTitle(thread.title), setEditing(true)) },
    ...(archived
      ? [{ id: "reopen", label: t.sidebar.reopen, icon: <IconArchive width={16} height={16} />, onSelect: () => void reopenThread(thread.id) }]
      : [
          { id: "archive", label: t.sidebar.archive, icon: <IconArchive width={16} height={16} />, onSelect: () => void settleThread(thread.id, false) },
          ...(thread.worktree
            ? [
                {
                  id: "archive-worktree",
                  label: t.sidebar.archiveWorktree,
                  icon: <IconBranch width={16} height={16} />,
                  confirm: t.sidebar.archiveWorktreeConfirm,
                  onSelect: () => void settleThread(thread.id, true),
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
      onSelect: () => void deleteThread(thread.id),
    },
  ];

  if (editing)
    return (
      <input
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") {
            setTitle(thread.title);
            setEditing(false);
          }
        }}
        aria-label={t.thread.title}
        className="w-full rounded-chip bg-white/90 px-2 py-1.5 text-sm text-ink outline-none"
      />
    );

  return (
    <div
      onContextMenu={(e) => {
        e.preventDefault();
        openContextMenu(menuPoint(e), t.sidebar.threadActions, entries(), e.currentTarget);
      }}
      className={cx(
        "group relative flex items-center rounded-chip transition-colors data-[menu-open]:bg-white/10",
        active ? "bg-white/16 text-white shadow-[inset_0_0_0_1px_rgb(255_255_255/0.12)]" : "text-white/80 hover:bg-white/8 hover:text-white",
        archived && "opacity-60",
      )}
    >
      <button
        type="button"
        onClick={() => void selectThread(thread.id)}
        onDoubleClick={() => setEditing(true)}
        aria-current={active ? "page" : undefined}
        className="flex min-w-0 flex-1 items-center gap-2 py-1.5 pr-1 pl-2 text-left text-sm"
      >
        {child && <SubagentDot thread={thread} />}
        {thread.worktree && <IconBranch width={14} height={14} className="shrink-0 opacity-60" aria-label={t.common.worktree} />}
        <span className="min-w-0 flex-1 truncate">{thread.title}</span>
        {subagents.length > 0 && (
          <span
            className={cx("flex shrink-0 items-center gap-1 rounded-full px-1.5 py-px text-2xs", running ? "bg-glow/25 text-white" : "bg-white/10 text-white/70")}
            title={t.subagents.count(subagents.length, running)}
            aria-label={t.subagents.count(subagents.length, running)}
          >
            <IconAgents width={12} height={12} />
            {running || subagents.length}
          </span>
        )}
        <span className="shrink-0 group-hover:hidden group-focus-within:hidden">
          {/* A sub-agent already shows its state with its dot. */}
          {thread.status === "running" && !child ? (
            <StreamingMark label={t.common.running} />
          ) : thread.status === "error" && !child ? (
            <span className="block size-1.5 rounded-full bg-ember" aria-label={t.common.error} />
          ) : archived ? (
            <IconArchive width={13} height={13} className="opacity-70" aria-label={t.common.archived} />
          ) : (
            <span className="text-2xs text-white/45">{relativeTime(thread.updatedAt)}</span>
          )}
        </span>
      </button>
      <MoreButton label={t.sidebar.actionsFor(thread.title)} menuLabel={t.sidebar.threadActions} entries={entries} />
    </div>
  );
}
