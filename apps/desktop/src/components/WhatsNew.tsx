import { useT } from "../i18n/index.ts";
import { openScreen, useApp } from "../state/store.ts";
import { IconCheck, IconSparkle } from "./icons.tsx";
import { Modal } from "./Modal.tsx";

/** What changed in the versions installed since the last start (or the current one, from Settings). */
export function WhatsNew() {
  const t = useT();
  const releases = useApp((s) => s.whatsNew);

  return (
    <Modal title={t.whatsNew.title} icon={<IconSparkle />} onClose={() => openScreen(null)} width={460}>
      <div className="space-y-6">
        {releases.map((version) => {
          const notes = t.whatsNew.notes[version];
          return (
            <section key={version} className="space-y-3">
              <h2 className="text-sm font-semibold text-ink">{t.whatsNew.version(version)}</h2>
              <NoteList title={t.whatsNew.added} items={notes.added} />
              {notes.fixed.length > 0 && <NoteList title={t.whatsNew.fixed} items={notes.fixed} />}
            </section>
          );
        })}
        <button type="button" onClick={() => openScreen(null)} className="w-full rounded-[var(--radius-control)] bg-sky py-2.5 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)]">
          {t.whatsNew.ok}
        </button>
      </div>
    </Modal>
  );
}

function NoteList({ title, items }: { title: string; items: readonly string[] }) {
  return (
    <div>
      <h3 className="mb-1.5 text-xs font-semibold tracking-wide text-ink-mute uppercase">{title}</h3>
      <ul className="space-y-1.5">
        {items.map((item) => (
          <li key={item} className="flex items-start gap-2 text-sm text-ink">
            <IconCheck width={16} height={16} className="mt-0.5 shrink-0 text-sky-ink" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
