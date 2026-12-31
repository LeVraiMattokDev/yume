import { useT } from "../i18n/index.ts";
import { kbd } from "../lib/kbd.ts";
import { groupedShortcuts } from "../lib/shortcuts.ts";
import { useApp } from "../state/store.ts";
import { Modal } from "./Modal.tsx";

/** Every shortcut at a glance ("?" or Mod+/). */
export function ShortcutsOverlay({ onClose }: { onClose: () => void }) {
  const t = useT();
  return (
    <Modal title={t.shortcuts.title} onClose={onClose} width={672}>
      <ShortcutList />
    </Modal>
  );
}

/** The shortcut table, grouped; Settings shows it too. */
export function ShortcutList() {
  const t = useT();
  const enterQueues = useApp((s) => s.enterQueues);
  const labels = {
    ...t.shortcuts.items,
    send: `${t.shortcuts.items.send} / ${enterQueues ? t.composer.queue : t.composer.steer}`,
    queue: enterQueues ? t.composer.steerHint : t.shortcuts.items.queue,
  };
  return (
    <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
      {groupedShortcuts().map(({ group, items }) => (
        <section key={group} className={group === "tools" ? "space-y-1.5 sm:row-span-2" : "space-y-1.5"}>
          <h2 className="text-xs font-semibold tracking-wide text-ink-mute uppercase">{group === "terminal" ? t.thread.terminal : t.shortcuts.groups[group]}</h2>
          <dl className="space-y-1">
            {items.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <dt className="flex-[1_1_5rem] text-ink">{labels[s.id]}</dt>
                <dd className="ml-auto flex max-w-full flex-wrap justify-end gap-1">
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
