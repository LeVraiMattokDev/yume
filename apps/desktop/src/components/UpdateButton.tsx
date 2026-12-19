import { useT } from "../i18n/index.ts";
import { installUpdate, useAppUpdate } from "../lib/updater.ts";
import { IconDownload } from "./icons.tsx";

/** Shown only when a new version of the app is ready to install. */
export function UpdateButton() {
  const t = useT();
  const update = useAppUpdate();
  if (update.kind !== "available" && update.kind !== "installing" && update.kind !== "failed") return null;

  const installing = update.kind === "installing";
  const label = installing
    ? update.progress === null
      ? t.update.updating
      : `${Math.round(update.progress * 100)}%`
    : update.kind === "failed"
      ? t.update.retry
      : t.update.update;

  return (
    <button
      type="button"
      disabled={installing}
      onClick={() => void installUpdate()}
      className="yume-press flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-cloud pr-3 pl-2 text-xs font-medium text-sky-ink shadow-[var(--shadow-ink-sm)] ring-1 ring-ink/5 transition-colors hover:bg-cloud-line disabled:opacity-80"
      title={update.kind === "failed" ? update.error : `Yume ${update.version}`}
    >
      <IconDownload width={14} height={14} />
      {label}
    </button>
  );
}
