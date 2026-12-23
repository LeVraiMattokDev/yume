import { useRef, useState } from "react";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { isServedApp } from "../lib/served-app.ts";
import { compareVersions, APP_VERSION } from "../lib/whats-new.ts";
import { openConnect, useApp } from "../state/store.ts";
import { Popover } from "./Popover.tsx";
import { Tooltip } from "./Tooltip.tsx";

/**
 * Connection pill at the bottom of the sidebar: "This computer", or the host name of a remote
 * Yume service. A click shows the details in place (state, host, version, address); switching
 * computer opens a dialog over the app and keeps this connection until the new one answers.
 */
export function DaemonStatus() {
  const t = useT();
  const connection = useApp((s) => s.connection);
  const target = useApp((s) => s.target);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const daemon = connection.state === "open" ? connection.daemon : null;
  const outdated = daemon ? compareVersions(daemon.version, APP_VERSION) < 0 : false;
  // Served to a phone, "this computer" is not the one in the hand: it goes by its name.
  const place = daemon ? (daemon.mode === "remote" || isServedApp() ? daemon.hostname : t.connect.thisComputer) : null;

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
      <Tooltip label={place ? `${place} · ${stateLabel}` : stateLabel}>
        <button
          ref={anchor}
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="dialog"
          aria-expanded={open}
          className="yume-press flex h-8 max-w-[150px] min-w-0 items-center gap-1.5 rounded-full bg-cloud/95 px-2.5 text-xs text-ink-soft shadow-[var(--shadow-ink-sm)] ring-1 ring-ink/5 transition-colors hover:bg-cloud hover:text-ink"
        >
          <span className={cx("size-2 shrink-0 rounded-full", dot, connection.state === "connecting" && "animate-pulse")} />
          <span className="truncate">{place ?? stateLabel}</span>
        </button>
      </Tooltip>

      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={280} prefer="up" label={t.settings.connection}>
        <div className="space-y-3 p-4 text-sm">
          <div className="flex items-center gap-2">
            <span className={cx("size-2 shrink-0 rounded-full", dot)} />
            <span className="font-medium text-ink">{stateLabel}</span>
            {daemon && <span className="ml-auto text-xs text-ink-mute">{daemon.mode === "remote" ? t.common.remote : t.common.local}</span>}
          </div>
          <dl className="space-y-1.5 text-xs">
            {daemon && <Line label={t.connection.host} value={daemon.hostname} />}
            {daemon && <Line label={t.connection.version} value={daemon.version} hint={outdated ? t.connection.outdated : undefined} />}
            {target && <Line label={t.connection.address} value={target.url} mono />}
          </dl>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              openConnect();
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
        {hint && <span className="ml-1.5 text-ember-ink">{hint}</span>}
      </dd>
    </div>
  );
}
