import { useT } from "../i18n/index.ts";
import { formatShare } from "../lib/format.ts";
import { dismissUpdate, installUpdate, useAppUpdate, useDismissedUpdate } from "../lib/updater.ts";
import { useApp } from "../state/store.ts";
import { IconAlert, IconClose, IconDownload } from "./icons.tsx";

/**
 * Sidebar card above the footer, shown only when a new version is ready (or its install failed).
 * Full width on its own line, so it never squeezes the connection pill. "Later" hides it, failed or
 * not, until a newer version shows up; Settings still offers the update.
 */
export function UpdateCard() {
  const t = useT();
  const update = useAppUpdate();
  const dismissed = useDismissedUpdate();
  const running = useApp((s) => s.threads.filter((x) => x.status === "running").length);
  if (update.kind !== "available" && update.kind !== "failed") return null;
  if (dismissed === update.version) return null;

  const failed = update.kind === "failed";
  const title = failed ? t.update.failed : t.update.ready;
  return (
    <div
      role="status"
      className="yume-pop @container/update mx-3 mb-1 grid shrink-0 grid-cols-[auto_minmax(0,1fr)_auto_1.5rem] items-center gap-x-1 rounded-chip bg-cloud/95 pt-1 pr-1 pb-1.5 pl-2 text-ink shadow-[var(--shadow-ink-sm)] ring-1 ring-ink/5"
      title={failed ? update.error : undefined}
    >
      <span className={failed ? "text-ember-ink" : "text-sky-ink"}>
        {failed ? <IconAlert width={15} height={15} /> : <IconDownload width={15} height={15} />}
      </span>
      <p className="min-w-0 truncate text-2xs leading-4 font-semibold @max-[14rem]/update:col-span-2 @max-[14rem]/update:line-clamp-2 @max-[14rem]/update:whitespace-normal" title={title}>
        {title}
      </p>
      <button
        type="button"
        onClick={() => void installUpdate()}
        className="yume-press whitespace-nowrap rounded-chip bg-sky px-1.5 py-1 text-2xs leading-4 font-medium text-white transition-colors hover:bg-sky-ink @max-[14rem]/update:col-start-3 @max-[14rem]/update:col-end-5 @max-[14rem]/update:row-start-2 @max-[14rem]/update:mt-1 @max-[14rem]/update:justify-self-end"
      >
        {failed ? t.common.retry : t.update.restart}
      </button>
      <button
        type="button"
        onClick={() => dismissUpdate(update.version)}
        aria-label={t.update.later}
        title={t.update.later}
        className="yume-press grid size-6 place-items-center rounded-icon text-ink-mute transition-colors hover:bg-cloud-line hover:text-ink"
      >
        <IconClose width={14} height={14} />
      </button>
      <p className="col-start-2 col-end-5 text-2xs leading-tight text-ink-mute @max-[14rem]/update:col-start-1 @max-[14rem]/update:col-end-3 @max-[14rem]/update:row-start-2 @max-[14rem]/update:mt-1">
        {running > 0 && !failed ? t.update.stops(running) : `Yume ${update.version}`}
      </p>
    </div>
  );
}

/**
 * Full window veil while the update downloads, installs and relaunches. It covers the app on
 * purpose: the daemon stops mid way, and nothing should flash "disconnected" meanwhile.
 */
export function UpdateOverlay() {
  const t = useT();
  const update = useAppUpdate();
  if (update.kind !== "installing") return null;

  const { phase, progress } = update;
  const label =
    phase === "download"
      ? progress === null
        ? t.update.downloading
        : `${t.update.downloading} ${formatShare(progress)}`
      : phase === "install"
        ? t.update.installing
        : t.update.restarting;
  const determinate = phase === "download" && progress !== null;

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label={t.update.title}
      className="yume-backdrop fixed inset-0 z-[100] grid place-items-center bg-[rgb(9_24_61/0.55)] backdrop-blur-md"
    >
      <div className="yume-panel w-[min(360px,calc(100vw-48px))] rounded-panel bg-cloud p-6 text-ink shadow-[var(--shadow-ink-lg)] ring-1 ring-ink/5">
        <p className="font-display text-xl">{t.update.title}</p>
        <p className="mt-1 text-sm text-ink-mute">{update.version}</p>
        <div
          className="relative mt-5 h-1.5 overflow-hidden rounded-full bg-cloud-line"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={determinate ? Math.round(progress * 100) : undefined}
        >
          {determinate ? (
            <span className="absolute inset-y-0 left-0 rounded-full bg-sky transition-[width] duration-200" style={{ width: `${progress * 100}%` }} />
          ) : phase === "download" ? (
            <span aria-hidden className="yume-loading-bar absolute inset-0" />
          ) : (
            <span className="absolute inset-0 animate-pulse rounded-full bg-sky" />
          )}
        </div>
        <p className="mt-2.5 text-xs font-medium text-ink-soft tabular-nums">{label}</p>
        <p className="mt-4 text-xs text-ink-mute">{t.update.note}</p>
      </div>
    </div>
  );
}
