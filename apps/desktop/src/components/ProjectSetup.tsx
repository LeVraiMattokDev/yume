import { useState, type FormEvent } from "react";
import type { Project } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { setUpProject } from "../state/store.ts";
import { Field, FIELD } from "./Field.tsx";
import { Modal } from "./Modal.tsx";

/** What a project gives its new worktrees (files git ignores, an install command), and the command its terminals offer. */
export function ProjectSetupDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  const t = useT();
  const saved = { copy: project.setup?.copy.join("\n") ?? "", install: project.setup?.install ?? "", run: project.setup?.run ?? "" };
  const [form, setForm] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = form.copy !== saved.copy || form.install !== saved.install || form.run !== saved.run;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const copy = form.copy.split("\n").map((line) => line.trim()).filter(Boolean);
      await setUpProject(project.id, { copy, install: form.install.trim() || null, run: form.run.trim() || null });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <Modal title={t.setup.title(project.name)} onClose={onClose} width={520} dirty={dirty && !busy}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={t.setup.copy} hint={t.setup.copyHint}>
          <textarea
            data-autofocus
            rows={3}
            spellCheck={false}
            placeholder={".env*\napps/*/.env"}
            value={form.copy}
            onChange={(e) => setForm({ ...form, copy: e.target.value })}
            className={`${FIELD} resize-y font-mono`}
          />
        </Field>
        <Field label={t.setup.install} hint={t.setup.installHint}>
          <input spellCheck={false} placeholder="pnpm install" maxLength={2000} value={form.install} onChange={(e) => setForm({ ...form, install: e.target.value })} className={`${FIELD} font-mono`} />
        </Field>
        <Field label={t.setup.run} hint={t.setup.runHint}>
          <input spellCheck={false} placeholder="pnpm dev" maxLength={2000} value={form.run} onChange={(e) => setForm({ ...form, run: e.target.value })} className={`${FIELD} font-mono`} />
        </Field>
        {error && (
          <p role="alert" className="text-xs text-ember-ink">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy || !dirty} className="rounded-chip bg-sky px-3.5 py-1.5 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)] disabled:opacity-60">
          {t.common.save}
        </button>
      </form>
    </Modal>
  );
}
