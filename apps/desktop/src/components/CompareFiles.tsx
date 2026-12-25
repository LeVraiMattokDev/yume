import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import type { TouchedFile } from "../lib/compare.ts";
import type { ContenderName } from "./CompareView.tsx";
import { Phase } from "./Phase.tsx";
import { onRadioKey } from "./Segmented.tsx";

/** Every file changed by someone, with the moons of the contenders that touched it. Picks the one to compare. */
export function CompareFiles({ files, contenders, value, onChange }: { files: TouchedFile[]; contenders: ContenderName[]; value: string; onChange: (path: string) => void }) {
  const t = useT();
  const paths = files.map((f) => f.path);
  return (
    <section
      aria-label={t.git.changedFiles}
      className="yume-enter flex max-h-[26%] shrink-0 flex-col overflow-hidden rounded-panel bg-cloud shadow-[var(--shadow-ink-sm)] @min-[52rem]/compare:max-h-none @min-[52rem]/compare:w-60"
    >
      <div
        role="listbox"
        aria-label={t.git.changedFiles}
        onKeyDown={(e) => onRadioKey(e, paths, value, onChange)}
        className="yume-scroll min-h-0 space-y-px overflow-y-auto p-2"
      >
        {files.map(({ path, by }) => {
          const cut = path.lastIndexOf("/") + 1;
          const selected = path === value;
          return (
            <button
              key={path}
              type="button"
              role="option"
              aria-selected={selected}
              aria-label={`${path}. ${t.compare.changedBy(contenders.flatMap((c) => (by.has(c.id) ? [c.name] : [])).join(", "))}`}
              title={path}
              tabIndex={selected ? 0 : -1}
              data-radio={path}
              onClick={() => onChange(path)}
              className={cx(
                "yume-item flex w-full items-center gap-2 rounded-[calc(var(--radius-panel)-0.5rem)] px-3 py-1.5 text-left",
                selected ? "bg-sky/12" : "hover:bg-cloud-line/70",
              )}
            >
              <span className="flex min-w-0 flex-1 items-baseline gap-2.5 @min-[52rem]/compare:block">
                <span className={cx("block max-w-full shrink-0 truncate text-sm", selected ? "font-medium text-ink" : "text-ink-soft")}>{path.slice(cut)}</span>
                {cut > 0 && <span className="block truncate font-mono text-2xs text-ink-mute">{path.slice(0, cut - 1)}</span>}
              </span>
              <span className="flex shrink-0 gap-0.5 text-sky-ink">
                {contenders.map((c) => (
                  <Phase key={c.id} place={c.place} size={15} className={cx(!by.has(c.id) && "opacity-20")} />
                ))}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
