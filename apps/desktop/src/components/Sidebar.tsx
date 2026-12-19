import { useEffect, useMemo, useRef, useState } from "react";
import { StreamingMark, cx } from "@yume/ui";
import type { Thread } from "@yume/protocol";
import { relativeTime } from "../lib/format.ts";
import {
  deleteThread,
  forgetConnection,
  openMcp,
  renameThread,
  reopenThread,
  selectProject,
  selectThread,
  setSearch,
  setTheme,
  settleThread,
  startNewThread,
  toggleArchived,
  useApp,
} from "../state/store.ts";
import { IconArchive, IconBranch, IconClose, IconCrescent, IconFolder, IconMore, IconPencil, IconPlug, IconPlus, IconSearch, IconSun, IconTrash } from "./icons.tsx";
import { Moon } from "./Moon.tsx";
import { Popover } from "./Popover.tsx";
import { ProjectForm } from "./ProjectForm.tsx";

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Arbre des threads d'un projet : les sous-threads (lancés par un agent) sous leur parent. */
function treeOf(list: Thread[]): { thread: Thread; depth: number }[] {
  const ids = new Set(list.map((t) => t.id));
  const children = new Map<string, Thread[]>();
  for (const t of list) if (t.parentThreadId && ids.has(t.parentThreadId)) children.set(t.parentThreadId, [...(children.get(t.parentThreadId) ?? []), t]);
  const out: { thread: Thread; depth: number }[] = [];
  const walk = (t: Thread, depth: number) => {
    out.push({ thread: t, depth });
    for (const c of children.get(t.id) ?? []) walk(c, depth + 1);
  };
  for (const t of list) if (!t.parentThreadId || !ids.has(t.parentThreadId)) walk(t, 0);
  return out;
}

/** Barre latérale posée directement sur le ciel : texte blanc, aucune carte. */
export function Sidebar() {
  const projects = useApp((s) => s.projects);
  const threads = useApp((s) => s.threads);
  const activeProjectId = useApp((s) => s.activeProjectId);
  const activeThreadId = useApp((s) => s.activeThreadId);
  const connection = useApp((s) => s.connection);
  const search = useApp((s) => s.search);
  const showArchived = useApp((s) => s.showArchived);
  const theme = useApp((s) => s.theme);
  const mcpCount = useApp((s) => s.mcpServers.filter((m) => m.enabled).length);
  const [adding, setAdding] = useState(false);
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

  return (
    <aside className="flex h-full min-h-0 flex-col text-white">
      <header className="flex items-center gap-2.5 px-5 pt-5 pb-4">
        <Moon size={30} />
        <span className="text-[1.0625rem] font-medium tracking-[0.01em]">Yume</span>
        <span className="text-sm text-white/45" lang="ja">
          夢
        </span>
      </header>

      <div className="space-y-2 px-3">
        <button
          type="button"
          onClick={() => startNewThread()}
          disabled={!activeProjectId}
          className="flex w-full items-center gap-2 rounded-[var(--radius-control)] bg-cloud px-3.5 py-2.5 text-sm font-medium text-ink shadow-[var(--shadow-ink-sm)] transition-transform duration-150 hover:-translate-y-px active:translate-y-0 disabled:opacity-60"
        >
          <IconPlus className="text-sky-ink" />
          Nouveau thread
          <kbd className="ml-auto font-sans text-2xs font-normal text-ink-mute">Ctrl N</kbd>
        </button>
        <label className="flex items-center gap-2 rounded-[var(--radius-chip)] bg-white/10 px-2.5 py-1.5 text-sm text-white/80 ring-white/30 focus-within:bg-white/14 focus-within:ring-1">
          <IconSearch width={16} height={16} className="shrink-0 opacity-70" />
          <input
            ref={searchRef}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && (setSearch(""), e.currentTarget.blur())}
            placeholder="Rechercher un thread"
            aria-label="Rechercher un thread"
            className="min-w-0 flex-1 bg-transparent text-white outline-none placeholder:text-white/55 focus-visible:outline-none"
          />
          {search ? (
            <button type="button" onClick={() => setSearch("")} className="rounded p-0.5 text-white/60 hover:text-white" aria-label="Effacer la recherche">
              <IconClose width={14} height={14} />
            </button>
          ) : (
            <kbd className="font-sans text-2xs text-white/45">Ctrl K</kbd>
          )}
        </label>
      </div>

      <nav className="yume-scroll-sky mt-4 min-h-0 flex-1 overflow-y-auto px-3 pb-4" aria-label="Projets et threads">
        <div className="mb-1.5 flex items-center justify-between px-2">
          <h2 className="text-xs font-medium text-white/60">Projets</h2>
          <button
            type="button"
            onClick={() => setAdding((v) => !v)}
            className="rounded-md p-0.5 text-white/60 hover:bg-white/10 hover:text-white"
            aria-label="Ajouter un projet"
            title="Ajouter un projet"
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
          {projects.map((p) => {
            const list = byProject.get(p.id) ?? [];
            if (query && !list.length) return null;
            const expanded = p.id === activeProjectId || Boolean(query);
            return (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => selectProject(p.id)}
                  title={p.path}
                  className={cx(
                    "flex w-full items-center gap-2 rounded-[var(--radius-chip)] px-2 py-1.5 text-left text-sm",
                    expanded ? "text-white" : "text-white/75 hover:bg-white/8 hover:text-white",
                  )}
                >
                  <IconFolder width={16} height={16} className="shrink-0 opacity-70" />
                  <span className="truncate font-medium">{p.name}</span>
                  {!expanded && list.length > 0 && <span className="ml-auto text-2xs text-white/45">{list.length}</span>}
                </button>
                {expanded && (
                  <ul className="mt-0.5 mb-2 ml-[15px] space-y-px border-l border-white/15 pl-2">
                    {list.length === 0 && <li className="px-2 py-1.5 text-sm text-white/50">Aucun thread pour l'instant</li>}
                    {treeOf(list).map(({ thread, depth }) => (
                      <li key={thread.id} style={depth ? { paddingLeft: Math.min(depth, 3) * 12 } : undefined}>
                        <ThreadRow thread={thread} active={thread.id === activeThreadId} child={depth > 0} />
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
        {query && byProject.size === 0 && <p className="px-2 py-2 text-sm text-white/60">Aucun thread ne correspond.</p>}
        {archivedCount > 0 && (
          <button
            type="button"
            onClick={toggleArchived}
            className="mt-3 flex items-center gap-2 rounded-[var(--radius-chip)] px-2 py-1 text-xs text-white/55 hover:bg-white/8 hover:text-white"
          >
            <IconArchive width={14} height={14} />
            {showArchived ? "Masquer les threads clôturés" : `Afficher les threads clôturés (${archivedCount})`}
          </button>
        )}
      </nav>

      <footer className="flex items-center gap-1.5 px-4 pt-2 pb-4">
        <button
          type="button"
          onClick={() => {
            if (confirm("Oublier cette connexion et revenir à l'écran de connexion ?")) forgetConnection();
          }}
          className="flex min-w-0 items-center gap-2 rounded-full bg-cloud/95 py-1 pr-3 pl-2.5 text-xs text-ink-soft shadow-[var(--shadow-ink-sm)] hover:text-ink"
          title="Changer de daemon"
        >
          <span
            className={cx(
              "size-2 shrink-0 rounded-full",
              connection.state === "open" ? "bg-leaf" : connection.state === "connecting" ? "bg-glow" : "bg-ember",
            )}
          />
          <span className="truncate">
            {connection.state === "open"
              ? `${connection.daemon.mode === "remote" ? "Distant" : "Local"}, ${connection.daemon.hostname}`
              : connection.state === "connecting"
                ? "Connexion au daemon…"
                : connection.state === "closed"
                  ? connection.reason
                  : "Hors ligne"}
          </span>
        </button>
        <button
          type="button"
          onClick={() => openMcp()}
          className="relative ml-auto grid size-8 shrink-0 place-items-center rounded-full text-white/80 hover:bg-white/12 hover:text-white"
          aria-label="Serveurs MCP"
          title="Serveurs MCP"
        >
          <IconPlug width={18} height={18} />
          {mcpCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-cloud px-1 text-[0.625rem] font-semibold text-sky-ink">{mcpCount}</span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setTheme(theme === "day" ? "dusk" : "day")}
          className="grid size-8 shrink-0 place-items-center rounded-full text-white/80 hover:bg-white/12 hover:text-white"
          aria-label={theme === "day" ? "Passer au crépuscule" : "Revenir au jour"}
          title={theme === "day" ? "Crépuscule" : "Jour"}
        >
          {theme === "day" ? <IconCrescent width={18} height={18} /> : <IconSun width={18} height={18} />}
        </button>
      </footer>
    </aside>
  );
}

function ThreadRow({ thread, active, child }: { thread: Thread; active: boolean; child: boolean }) {
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(thread.title);
  const more = useRef<HTMLButtonElement>(null);
  const archived = thread.archivedAt !== null;

  function commit() {
    setEditing(false);
    const next = title.trim();
    if (next && next !== thread.title) void renameThread(thread.id, next);
    else setTitle(thread.title);
  }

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
        aria-label="Nouveau titre"
        className="w-full rounded-[var(--radius-chip)] bg-white/90 px-2 py-1.5 text-sm text-ink outline-none"
      />
    );

  return (
    <div
      className={cx(
        "group relative flex items-center rounded-[var(--radius-chip)] transition-colors",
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
        {child && <span className="shrink-0 text-white/40">↳</span>}
        {thread.worktree && <IconBranch width={14} height={14} className="shrink-0 opacity-60" aria-label="Worktree" />}
        <span className="min-w-0 flex-1 truncate">{thread.title}</span>
        <span className="shrink-0 group-hover:hidden group-focus-within:hidden">
          {thread.status === "running" ? (
            <StreamingMark />
          ) : thread.status === "error" ? (
            <span className="block size-1.5 rounded-full bg-ember" aria-label="Erreur" />
          ) : archived ? (
            <IconArchive width={13} height={13} className="opacity-70" aria-label="Clôturé" />
          ) : (
            <span className="text-2xs text-white/45">{relativeTime(thread.updatedAt)}</span>
          )}
        </span>
      </button>
      <button
        ref={more}
        type="button"
        onClick={() => setMenu((v) => !v)}
        aria-label={`Actions pour ${thread.title}`}
        aria-haspopup="menu"
        aria-expanded={menu}
        className={cx("mr-1 hidden shrink-0 rounded-md p-0.5 text-white/70 hover:bg-white/15 hover:text-white group-focus-within:block group-hover:block", menu && "block")}
      >
        <IconMore width={16} height={16} />
      </button>
      <Popover anchor={more} open={menu} onClose={() => setMenu(false)} width={250} prefer="down" label="Actions du thread">
        <div className="p-1.5 text-sm" role="menu">
          <MenuItem icon={<IconPencil width={16} height={16} />} onClick={() => (setMenu(false), setEditing(true))}>
            Renommer
          </MenuItem>
          {archived ? (
            <MenuItem icon={<IconArchive width={16} height={16} />} onClick={() => (setMenu(false), void reopenThread(thread.id))}>
              Rouvrir
            </MenuItem>
          ) : (
            <>
              <MenuItem icon={<IconArchive width={16} height={16} />} onClick={() => (setMenu(false), void settleThread(thread.id, false))}>
                Clôturer
              </MenuItem>
              {thread.worktree && (
                <MenuItem
                  icon={<IconBranch width={16} height={16} />}
                  onClick={() => {
                    setMenu(false);
                    if (confirm(`Clôturer et supprimer le worktree ? La branche ${thread.worktree?.branch} est conservée.`)) void settleThread(thread.id, true);
                  }}
                >
                  Clôturer et retirer le worktree
                </MenuItem>
              )}
            </>
          )}
          <div className="my-1 border-t border-cloud-line" />
          <MenuItem
            danger
            icon={<IconTrash width={16} height={16} />}
            onClick={() => {
              setMenu(false);
              if (confirm(`Supprimer « ${thread.title} » et son historique ?`)) void deleteThread(thread.id);
            }}
          >
            Supprimer
          </MenuItem>
        </div>
      </Popover>
    </div>
  );
}

function MenuItem({ icon, children, onClick, danger }: { icon: React.ReactNode; children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={cx(
        "flex w-full items-center gap-2.5 rounded-[var(--radius-chip)] px-2.5 py-1.5 text-left outline-none",
        danger ? "text-ember hover:bg-ember/8 focus-visible:bg-ember/8" : "text-ink hover:bg-cloud-line focus-visible:bg-cloud-line",
      )}
    >
      <span className={danger ? "" : "text-ink-mute"}>{icon}</span>
      {children}
    </button>
  );
}
