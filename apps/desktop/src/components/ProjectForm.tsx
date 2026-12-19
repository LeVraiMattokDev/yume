import { useState, type FormEvent } from "react";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { canPickFolder, pickFolder } from "../lib/folder-picker.ts";
import { createProject, useApp } from "../state/store.ts";
import { IconFolder } from "./icons.tsx";

/** Registers a working folder (path on the daemon machine, local or remote). */
export function ProjectForm({ tone = "paper", onDone }: { tone?: "sky" | "paper"; onDone?: () => void }) {
  const t = useT();
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Native picker in the app with a local daemon; typing the path always works (web, remote daemon).
  const canBrowse = canPickFolder(useApp((s) => s.target?.url), useApp((s) => s.daemon?.mode));

  async function browse() {
    try {
      const picked = await pickFolder(t.project.chooseFolder, path.trim() || undefined);
      if (picked) setPath(picked);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!path.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const finalName = name.trim() || path.trim().replace(/[\\/]+$/, "").split(/[\\/]/).pop() || t.project.defaultName;
      await createProject(finalName, path.trim());
      onDone?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const field = cx(
    "w-full min-w-0 rounded-chip px-3 py-2 text-sm outline-none transition-shadow",
    tone === "sky"
      ? "bg-white/12 text-white placeholder:text-white/45 focus:bg-white/18 focus:shadow-[0_0_0_2px_rgb(255_255_255/0.35)]"
      : "bg-white text-ink placeholder:text-ink-mute shadow-[inset_0_0_0_1px_var(--color-cloud-shade)] focus:shadow-[inset_0_0_0_2px_var(--color-sky)]",
  );

  return (
    <form onSubmit={submit} className="space-y-2">
      <div className="flex gap-1.5">
        <input
          className={field}
          placeholder="~/projects/app"
          value={path}
          onChange={(e) => setPath(e.target.value)}
          autoFocus
          spellCheck={false}
          aria-label={t.project.folderPath}
        />
        {canBrowse && (
          <button
            type="button"
            onClick={() => void browse()}
            title={t.project.chooseFolder}
            className={cx(
              "yume-press flex shrink-0 items-center gap-1.5 rounded-chip px-2.5 text-sm font-medium",
              tone === "sky" ? "bg-white/14 text-white hover:bg-white/22" : "bg-cloud-line text-ink hover:bg-cloud-shade",
            )}
          >
            <IconFolder width={16} height={16} />
            {t.project.browse}
          </button>
        )}
      </div>
      <input className={field} placeholder={t.project.nameOptional} value={name} onChange={(e) => setName(e.target.value)} aria-label={t.project.projectName} />
      {error && <p className={cx("text-xs", tone === "sky" ? "text-white" : "text-ember")}>{error}</p>}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={busy || !path.trim()}
          className={cx(
            "rounded-chip px-3 py-1.5 text-sm font-medium disabled:opacity-50",
            tone === "sky" ? "bg-cloud text-ink shadow-[var(--shadow-ink-sm)]" : "bg-sky text-white shadow-[var(--shadow-ink-sm)]",
          )}
        >
          {t.common.add}
        </button>
        {onDone && (
          <button type="button" onClick={onDone} className={cx("px-2 text-sm", tone === "sky" ? "text-white/70 hover:text-white" : "text-ink-mute hover:text-ink")}>
            {t.common.cancel}
          </button>
        )}
      </div>
    </form>
  );
}
