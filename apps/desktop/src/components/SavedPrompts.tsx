import { useEffect, useRef, useState, type FormEvent } from "react";
import { PROMPT_NAME_MAX, PROMPT_TEXT_MAX, type SavedPrompt } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { getState, updateSettings, useApp } from "../state/store.ts";
import { Field, FIELD } from "./Field.tsx";
import { IconPencil, IconPlus } from "./icons.tsx";
import { Row, Section, SoftButton } from "./Modal.tsx";
import { RemoveButton } from "./RemoveButton.tsx";

const NEW = "new";

/** Changes the list as it is now: another device may have changed it since. */
const saveAll = (change: (prompts: SavedPrompt[]) => SavedPrompt[]) => updateSettings({ prompts: change(getState().settings?.prompts ?? []) });

/** Settings section: the prompts "/" offers in the composer. */
export function SavedPrompts({ onDirty }: { onDirty: (dirty: boolean) => void }) {
  const t = useT();
  const prompts = useApp((s) => s.settings?.prompts);
  const [editing, setEditing] = useState<SavedPrompt | typeof NEW | null>(null);
  const [error, setError] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  /** Row whose button takes the focus back once a form or a prompt is gone. */
  const returnTo = useRef<string | null>(null);

  useEffect(() => {
    if (!returnTo.current) return;
    list.current?.querySelector<HTMLElement>(`[data-prompt="${returnTo.current}"] button`)?.focus({ preventScroll: true });
    returnTo.current = null;
  });

  // A daemon that does not keep them.
  if (!prompts) return null;

  // Deleted from another device while it is edited here: its form stays.
  const rows = editing && editing !== NEW && !prompts.some((p) => p.id === editing.id) ? [...prompts, editing] : prompts;

  const done = () => {
    returnTo.current = editing === NEW ? NEW : (editing?.id ?? null);
    setEditing(null);
    onDirty(false);
  };
  const remove = (id: string) => {
    setError(null);
    returnTo.current = NEW;
    saveAll((all) => all.filter((p) => p.id !== id)).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };

  return (
    <Section title={t.prompts.title} id="prompts">
      <div ref={list} className="divide-y divide-cloud-line">
        {rows.map((p) =>
          editing !== NEW && editing?.id === p.id ? (
            <PromptForm key={p.id} prompt={p} onDone={done} onDirty={onDirty} />
          ) : (
            <div key={p.id} data-prompt={p.id}>
              <Row label={p.name} hint={p.text.slice(0, 200)}>
                <button
                  type="button"
                  onClick={() => setEditing(p)}
                  disabled={editing !== null}
                  className="grid size-7 shrink-0 place-items-center rounded-icon text-ink-mute hover:bg-cloud-line hover:text-ink disabled:opacity-40"
                  aria-label={t.prompts.edit(p.name)}
                  title={t.prompts.edit(p.name)}
                >
                  <IconPencil width={15} height={15} />
                </button>
                <RemoveButton label={t.prompts.remove(p.name)} confirm={t.common.delete} onRemove={() => remove(p.id)} />
              </Row>
            </div>
          ),
        )}
        {editing === NEW ? (
          <PromptForm onDone={done} onDirty={onDirty} />
        ) : (
          <div data-prompt={NEW}>
            <Row label={t.prompts.new} hint={t.prompts.hint}>
              <SoftButton onClick={() => setEditing(NEW)} disabled={editing !== null}>
                <IconPlus width={16} height={16} />
                {t.common.add}
              </SoftButton>
            </Row>
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="py-2 text-xs text-ember-ink [overflow-wrap:anywhere]">
          {error}
        </p>
      )}
    </Section>
  );
}

/** Adds a prompt, or edits one (`prompt` given). */
function PromptForm({ prompt, onDone, onDirty }: { prompt?: SavedPrompt; onDone: () => void; onDirty: (dirty: boolean) => void }) {
  const t = useT();
  const [name, setName] = useState(prompt?.name ?? "");
  const [text, setText] = useState(prompt?.text ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = name !== (prompt?.name ?? "") || text !== (prompt?.text ?? "");
  useEffect(() => onDirty(dirty), [dirty, onDirty]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const saved = { id: prompt?.id ?? `prm_${Date.now()}`, name: name.trim(), text };
    try {
      // One deleted from another device meanwhile comes back.
      await saveAll((all) => (all.some((p) => p.id === saved.id) ? all.map((p) => (p.id === saved.id ? saved : p)) : [...all, saved]));
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => void submit(e)}
      onKeyDown={(e) => {
        // Escape closes the form alone. With something typed, the panel asks before dropping it.
        if (e.key !== "Escape" || dirty) return;
        e.preventDefault();
        onDone();
      }}
      className="space-y-3 py-3.5"
      aria-label={prompt ? t.prompts.edit(prompt.name) : t.prompts.new}
    >
      <Field label={t.prompts.name}>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={PROMPT_NAME_MAX} placeholder={t.prompts.namePlaceholder} className={FIELD} />
      </Field>
      <Field label={t.prompts.text}>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={PROMPT_TEXT_MAX}
          rows={5}
          placeholder={t.prompts.textPlaceholder}
          className={`${FIELD} yume-scroll min-h-20 resize-y`}
        />
      </Field>
      {error && (
        <p role="alert" className="text-xs text-ember-ink [overflow-wrap:anywhere]">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className="rounded-chip px-3 py-1.5 text-sm text-ink-soft hover:bg-cloud-line">
          {t.common.cancel}
        </button>
        <button
          type="submit"
          disabled={busy || !name.trim() || !text.trim()}
          className="rounded-chip bg-sky px-3.5 py-1.5 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)] disabled:opacity-60"
        >
          {prompt ? t.common.save : t.common.add}
        </button>
      </div>
    </form>
  );
}
