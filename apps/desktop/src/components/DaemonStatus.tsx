import { useRef, useState } from "react";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { compareVersions, APP_VERSION } from "../lib/whats-new.ts";
import { forgetConnection, useApp } from "../state/store.ts";
import { Popover } from "./Popover.tsx";

/**
 * Daemon pill at the bottom of the sidebar. A click shows the connection in place
 * (state, host, version, address); switching daemon is an explicit button, never a browser dialog.
 */
export function DaemonStatus() {
  const t = useT();
  const connection = useApp((s) => s.connection);
  const target = useApp((s) => s.target);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const daemon = connection.state === "open" ? connection.daemon : null;
  const outdated = daemon ? compareVersions(daemon.version, APP_VERSION) < 0 : false;

  const dot = connection.state === "open" ? (outdated ? "bg-glow" : "bg-leaf") : connection.state === "connecting" ? "bg-glow" : "bg-ember";
  const stateLabel =
    connection.state === "open"
      ? t.connection.connected
      : connection.state === "connecting"
        ? t.common.connecting
        : connection.state === "closed"
          ? connection.reason
          : t.sidebar.offline;

  return (
    <>
      <button
        ref={anchor}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={stateLabel}
        className="yume-press flex h-8 min-w-0 items-center gap-2 rounded-full bg-cloud/95 pr-3 pl-2.5 text-xs text-ink-soft shadow-[var(--shadow-ink-sm)] ring-1 ring-ink/5 transition-colors hover:bg-cloud hover:text-ink"
      >
        <span className={cx("size-2 shrink-0 rounded-full", dot, connection.state === "connecting" && "animate-pulse")} />
        <span className="truncate">{daemon ? daemon.hostname : stateLabel}</span>
      </button>

      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={280} prefer="up" label={t.settings.connection}>
        <div className="space-y-3 p-4 text-sm">
          <div className="flex items-center gap-2">
            <span className={cx("size-2 shrink-0 rounded-full", dot)} />
            <span className="font-medium text-ink">{stateLabel}</span>
            {daemon && <span className="ml-auto text-xs text-ink-mute">{daemon.mode === "remote" ? t.common.remote : t.common.local}</span>}
          </div>
          <dl className="space-y-1.5 text-xs">
            {daemon && <Line label={t.connection.host} value={daemon.hostname} />}
            {daemon && (
              <Line
                label={t.connection.version}
                value={daemon.version}
                hint={outdated ? t.connection.outdated : undefined}
              />
            )}
            {target && <Line label={t.connection.address} value={target.url} mono />}
          </dl>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              forgetConnection();
            }}
            className="yume-press w-full rounded-chip bg-cloud-line/70 py-1.5 text-sm font-medium text-ink hover:bg-cloud-line"
          >
            {t.sidebar.switchDaemon}
          </button>
        </div>
      </Popover>
    </>
  );
}

function Line({ label, value, hint, mono }: { label: string; value: string; hint?: string; mono?: boolean }) {
  return (
    <div className="flex items-baseline gap-3">
      <dt className="w-16 shrink-0 text-ink-mute">{label}</dt>
      <dd className={cx("min-w-0 flex-1 truncate text-ink", mono && "font-mono text-2xs")} title={value}>
        {value}
        {hint && <span className="ml-1.5 text-ember">{hint}</span>}
      </dd>
    </div>
  );
}
