import { useMemo, useState } from "react";
import { StreamingMark, cx } from "@yume/ui";
import type { Thread } from "@yume/protocol";
import { relativeTime } from "../lib/format.ts";
import { forgetConnection, selectProject, selectThread, startNewThread, useApp } from "../state/store.ts";
import { IconFolder, IconPlus } from "./icons.tsx";
import { Moon } from "./Moon.tsx";
import { ProjectForm } from "./ProjectForm.tsx";

/** Barre latérale posée directement sur le ciel : texte blanc, aucune carte. */
export function Sidebar() {
  const projects = useApp((s) => s.projects);
  const threads = useApp((s) => s.threads);
  const activeProjectId = useApp((s) => s.activeProjectId);
  const activeThreadId = useApp((s) => s.activeThreadId);
  const connection = useApp((s) => s.connection);
  const [adding, setAdding] = useState(false);

  const byProject = useMemo(() => {
    const map = new Map<string, Thread[]>();
    for (const t of threads) map.set(t.projectId, [...(map.get(t.projectId) ?? []), t]);
    return map;
  }, [threads]);

  return (
    <aside className="flex h-full min-h-0 flex-col text-white">
      <header className="flex items-center gap-2.5 px-5 pt-5 pb-4">
        <Moon size={30} />
        <span className="text-[1.0625rem] font-medium tracking-[0.01em]">Yume</span>
        <span className="text-sm text-white/45" lang="ja">
          夢
        </span>
      </header>

      <div className="px-3">
        <button
          type="button"
          onClick={() => startNewThread()}
          disabled={!activeProjectId}
          className="flex w-full items-center gap-2 rounded-[var(--radius-control)] bg-cloud px-3.5 py-2.5 text-sm font-medium text-ink shadow-[var(--shadow-ink-sm)] transition-transform duration-150 hover:-translate-y-px active:translate-y-0 disabled:opacity-60"
        >
          <IconPlus className="text-sky" />
          Nouveau thread
          <kbd className="ml-auto font-sans text-2xs font-normal text-ink-mute">Ctrl N</kbd>
        </button>
      </div>

      <nav className="yume-scroll-sky mt-5 min-h-0 flex-1 overflow-y-auto px-3 pb-6" aria-label="Projets et threads">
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
            const active = p.id === activeProjectId;
            const list = byProject.get(p.id) ?? [];
            return (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => selectProject(p.id)}
                  title={p.path}
                  className={cx(
                    "flex w-full items-center gap-2 rounded-[var(--radius-chip)] px-2 py-1.5 text-left text-sm",
                    active ? "text-white" : "text-white/75 hover:bg-white/8 hover:text-white",
                  )}
                >
                  <IconFolder width={16} height={16} className="shrink-0 opacity-70" />
                  <span className="truncate font-medium">{p.name}</span>
                  {!active && list.length > 0 && <span className="ml-auto text-2xs text-white/45">{list.length}</span>}
                </button>
                {active && (
                  <ul className="mt-0.5 mb-2 ml-[15px] space-y-px border-l border-white/15 pl-2">
                    {list.length === 0 && <li className="px-2 py-1.5 text-sm text-white/50">Aucun thread pour l'instant</li>}
                    {list.map((t) => (
                      <li key={t.id}>
                        <ThreadRow thread={t} active={t.id === activeThreadId} />
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </nav>

      <footer className="px-5 pt-3 pb-4">
        <button
          type="button"
          onClick={() => {
            if (confirm("Oublier cette connexion et revenir à l'écran de connexion ?")) forgetConnection();
          }}
          className="flex max-w-full items-center gap-2 rounded-full bg-cloud/95 py-1 pr-3 pl-2.5 text-xs text-ink-soft shadow-[var(--shadow-ink-sm)] hover:text-ink"
          title="Changer de daemon"
        >
          <span
            className={cx(
              "size-2 shrink-0 rounded-full",
              connection.state === "open" ? "bg-leaf" : connection.state === "connecting" ? "bg-glow" : "bg-ember",
            )}
          />
          {connection.state === "open"
            ? `${connection.daemon.mode === "remote" ? "Distant" : "Local"}, ${connection.daemon.hostname}`
            : connection.state === "connecting"
              ? "Connexion au daemon…"
              : connection.state === "closed"
                ? connection.reason
                : "Hors ligne"}
        </button>
      </footer>
    </aside>
  );
}

function ThreadRow({ thread, active }: { thread: Thread; active: boolean }) {
  return (
    <button
      type="button"
      onClick={() => void selectThread(thread.id)}
      aria-current={active ? "page" : undefined}
      className={cx(
        "group flex w-full items-center gap-2 rounded-[var(--radius-chip)] px-2 py-1.5 text-left text-sm transition-colors",
        active ? "bg-white/16 text-white shadow-[inset_0_0_0_1px_rgb(255_255_255/0.12)]" : "text-white/80 hover:bg-white/8 hover:text-white",
      )}
    >
      <span className="min-w-0 flex-1 truncate">{thread.title}</span>
      {thread.status === "running" ? (
        <StreamingMark />
      ) : thread.status === "error" ? (
        <span className="size-1.5 rounded-full bg-ember" aria-label="Erreur" />
      ) : (
        <span className="shrink-0 text-2xs text-white/45">{relativeTime(thread.updatedAt)}</span>
      )}
    </button>
  );
}
