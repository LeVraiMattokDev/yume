import { useState, type FormEvent } from "react";
import { cx } from "@yume/ui";
import { createProject } from "../state/store.ts";

/** Déclare un dossier de travail (chemin côté machine du daemon, locale ou VPS). */
export function ProjectForm({ tone = "paper", onDone }: { tone?: "sky" | "paper"; onDone?: () => void }) {
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!path.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const finalName = name.trim() || path.trim().replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "Projet";
      await createProject(finalName, path.trim());
      onDone?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const field = cx(
    "w-full rounded-[var(--radius-chip)] px-3 py-2 text-sm outline-none transition-shadow",
    tone === "sky"
      ? "bg-white/12 text-white placeholder:text-white/45 focus:bg-white/18 focus:shadow-[0_0_0_2px_rgb(255_255_255/0.35)]"
      : "bg-white text-ink placeholder:text-ink-mute shadow-[inset_0_0_0_1px_var(--color-cloud-shade)] focus:shadow-[inset_0_0_0_2px_var(--color-sky)]",
  );

  return (
    <form onSubmit={submit} className="space-y-2">
      <input
        className={field}
        placeholder="Dossier, ex. C:\dev\yume ou /srv/yume"
        value={path}
        onChange={(e) => setPath(e.target.value)}
        autoFocus
        spellCheck={false}
        aria-label="Chemin du dossier"
      />
      <input className={field} placeholder="Nom (facultatif)" value={name} onChange={(e) => setName(e.target.value)} aria-label="Nom du projet" />
      {error && <p className={cx("text-xs", tone === "sky" ? "text-white" : "text-ember")}>{error}</p>}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={busy || !path.trim()}
          className={cx(
            "rounded-[var(--radius-chip)] px-3 py-1.5 text-sm font-medium disabled:opacity-50",
            tone === "sky" ? "bg-cloud text-ink shadow-[var(--shadow-ink-sm)]" : "bg-sky text-white shadow-[var(--shadow-ink-sm)]",
          )}
        >
          Ajouter le projet
        </button>
        {onDone && (
          <button type="button" onClick={onDone} className={cx("px-2 text-sm", tone === "sky" ? "text-white/70 hover:text-white" : "text-ink-mute hover:text-ink")}>
            Annuler
          </button>
        )}
      </div>
    </form>
  );
}
