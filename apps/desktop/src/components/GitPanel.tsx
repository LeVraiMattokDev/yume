import { useEffect, useState } from "react";
import { cx } from "@yume/ui";
import type { GitDiff, GitFileChange, Thread } from "@yume/protocol";
import { relativeTime } from "../lib/format.ts";
import { call, refreshGit, showDiff, togglePanel, useApp } from "../state/store.ts";
import { DiffView } from "./DiffView.tsx";
import { IconBranch, IconClose, IconRefresh } from "./icons.tsx";

const LETTER: Record<GitFileChange["status"], { letter: string; className: string; label: string }> = {
  added: { letter: "A", className: "bg-leaf/14 text-leaf", label: "Ajouté" },
  untracked: { letter: "A", className: "bg-leaf/14 text-leaf", label: "Nouveau, non suivi" },
  modified: { letter: "M", className: "bg-sky/12 text-sky-ink", label: "Modifié" },
  deleted: { letter: "D", className: "bg-ember/12 text-ember", label: "Supprimé" },
  renamed: { letter: "R", className: "bg-sky/12 text-sky-ink", label: "Renommé" },
  conflicted: { letter: "!", className: "bg-glow/30 text-ink", label: "En conflit" },
};

const POLL_MS = 4000;

/** Panneau Git du thread : branche, fichiers modifiés et diff, rafraîchis en direct. */
export function GitPanel({ thread }: { thread: Thread }) {
  const status = useApp((s) => s.git[thread.id]);
  const selected = useApp((s) => s.diffPath[thread.id]);
  const [diff, setDiff] = useState<GitDiff | null>(null);
  const [loading, setLoading] = useState(false);

  // Statut en direct : à l'ouverture, toutes les 4 s tant que la fenêtre est visible, et sur git.changed.
  useEffect(() => {
    void refreshGit(thread.id);
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refreshGit(thread.id);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [thread.id]);

  const files = status?.files ?? [];
  const current = files.find((f) => f.path === selected) ?? files[0];
  const at = status?.at;

  useEffect(() => {
    if (!current) {
      setDiff(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    call("git.diff", { threadId: thread.id, path: current.path })
      .then((d) => !cancelled && setDiff(d))
      .catch(() => !cancelled && setDiff(null))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
    // Le diff suit le statut : nouveau calcul quand le fichier ou ses compteurs changent.
  }, [thread.id, current?.path, current?.additions, current?.deletions, at]);

  const totals = files.reduce((acc, f) => ({ a: acc.a + (f.additions ?? 0), d: acc.d + (f.deletions ?? 0) }), { a: 0, d: 0 });

  return (
    <aside
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-[var(--radius-panel)] bg-cloud shadow-[var(--shadow-ink-lg)]"
      aria-label="Modifications git"
    >
      <header className="border-b border-cloud-line px-5 pt-4 pb-3">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-ink">Modifications</h2>
          {files.length > 0 && (
            <span className="font-mono text-2xs tabular-nums">
              <span className="text-leaf">+{totals.a}</span> <span className="text-ember">−{totals.d}</span>
            </span>
          )}
          <button
            type="button"
            onClick={() => void refreshGit(thread.id)}
            className="ml-auto rounded-md p-1 text-ink-mute hover:bg-cloud-line hover:text-ink"
            aria-label="Rafraîchir"
            title={at ? `Lu ${relativeTime(at)}` : "Rafraîchir"}
          >
            <IconRefresh width={16} height={16} />
          </button>
          <button
            type="button"
            onClick={() => togglePanel("git", false)}
            className="rounded-md p-1 text-ink-mute hover:bg-cloud-line hover:text-ink"
            aria-label="Fermer le panneau Git"
            title="Fermer (Ctrl+Maj+G)"
          >
            <IconClose width={16} height={16} />
          </button>
        </div>
        {status?.isRepo && (
          <div className="mt-1.5 flex min-w-0 items-center gap-1.5 text-xs text-ink-soft">
            <IconBranch width={14} height={14} className="shrink-0 text-ink-mute" />
            <span className="truncate font-mono">{status.branch ?? "HEAD détachée"}</span>
            {(status.ahead > 0 || status.behind > 0) && (
              <span className="shrink-0 text-ink-mute">
                {status.ahead > 0 && `↑${status.ahead}`} {status.behind > 0 && `↓${status.behind}`}
              </span>
            )}
            {thread.worktree && <span className="ml-auto shrink-0 rounded-full bg-sky/10 px-2 py-0.5 text-2xs text-sky-ink">worktree · depuis {thread.worktree.baseRef}</span>}
          </div>
        )}
      </header>

      {!status ? (
        <p className="px-5 py-4 text-sm text-ink-mute">Lecture du dépôt…</p>
      ) : !status.isRepo ? (
        <p className="px-5 py-4 text-sm text-ink-mute">Ce dossier n'est pas un dépôt git.</p>
      ) : files.length === 0 ? (
        <div className="px-5 py-6 text-sm">
          <p className="font-medium text-ink">Rien à signaler</p>
          <p className="mt-0.5 text-ink-mute">L'arbre de travail est propre.</p>
        </div>
      ) : (
        <>
          <ul className="yume-scroll max-h-[38%] shrink-0 overflow-y-auto border-b border-cloud-line p-1.5" aria-label="Fichiers modifiés">
            {files.map((f) => {
              const meta = LETTER[f.status];
              const slash = f.path.lastIndexOf("/");
              const active = f.path === current?.path;
              return (
                <li key={f.path}>
                  <button
                    type="button"
                    onClick={() => showDiff(thread.id, f.path)}
                    aria-current={active ? "true" : undefined}
                    className={cx(
                      "flex w-full items-center gap-2.5 rounded-[var(--radius-chip)] px-2 py-1.5 text-left text-[0.8rem]",
                      active ? "bg-cloud-line" : "hover:bg-cloud-line/60",
                    )}
                    title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}
                  >
                    <span className={cx("grid size-5 shrink-0 place-items-center rounded-md font-mono text-2xs font-semibold", meta.className)} aria-label={meta.label}>
                      {meta.letter}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-mono">
                      {slash > 0 && <span className="text-ink-mute">{f.path.slice(0, slash + 1)}</span>}
                      <span className="text-ink">{f.path.slice(slash + 1)}</span>
                    </span>
                    <span className="shrink-0 font-mono text-2xs tabular-nums">
                      {(f.additions ?? 0) > 0 && <span className="text-leaf">+{f.additions}</span>}{" "}
                      {(f.deletions ?? 0) > 0 && <span className="text-ember">−{f.deletions}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="flex min-h-0 flex-1 flex-col">
            {current && (
              <div className="flex items-center gap-2 px-4 pt-2.5 pb-1.5 text-xs">
                <span className="min-w-0 truncate font-mono text-ink">{current.path}</span>
                {loading && <span className="text-ink-mute">…</span>}
              </div>
            )}
            {diff?.binary ? (
              <p className="px-4 text-sm text-ink-mute">Fichier binaire : pas d'aperçu.</p>
            ) : diff ? (
              <DiffView diff={diff.diff} className="min-h-0 flex-1 pb-3" />
            ) : null}
          </div>
        </>
      )}
    </aside>
  );
}
