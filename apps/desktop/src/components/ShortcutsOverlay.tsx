import { useT } from "../i18n/index.ts";
import { kbd } from "../lib/kbd.ts";
import { groupedShortcuts } from "../lib/shortcuts.ts";
import { Modal } from "./Modal.tsx";

/** Every shortcut at a glance ("?" or Mod+/). */
export function ShortcutsOverlay({ onClose }: { onClose: () => void }) {
  const t = useT();
  return (
    <Modal title={t.shortcuts.title} onClose={onClose} width={560}>
      <ShortcutList />
    </Modal>
  );
}

/** The shortcut table, grouped; Settings shows it too. */
export function ShortcutList() {
  const t = useT();
  return (
    <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
      {groupedShortcuts().map(({ group, items }) => (
        <section key={group} className="space-y-1.5">
          <h2 className="text-xs font-semibold tracking-wide text-ink-mute uppercase">{t.shortcuts.groups[group]}</h2>
          <dl className="space-y-1">
            {items.map((s) => (
              <div key={s.id} className="flex items-center gap-3 text-sm">
                <dt className="min-w-0 flex-1 truncate text-ink">{t.shortcuts.items[s.id]}</dt>
                <dd className="flex shrink-0 gap-1">
                  {s.keys.map((k) => (
                    <kbd key={k} className="rounded-icon bg-cloud-line px-1.5 py-0.5 font-sans text-xs text-ink-soft">
                      {kbd(k)}
                    </kbd>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
