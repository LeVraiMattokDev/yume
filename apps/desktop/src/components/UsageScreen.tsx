import { StreamingMark, cx } from "@yume/ui";
import type { LocalUsage, ProviderUsage, QuotaWindow } from "@yume/protocol";
import { useT, type Messages } from "../i18n/index.ts";
import { formatTokens, relativeTime } from "../lib/format.ts";
import { loadUsage, openScreen, useApp } from "../state/store.ts";
import { IconGauge, IconRefresh } from "./icons.tsx";
import { Modal, SoftButton } from "./Modal.tsx";

/**
 * Subscription usage: the limits each CLI really reports (bars show what is left), and the tokens
 * Yume counted itself. A provider that reports nothing says so; nothing is estimated.
 */
export function UsageScreen() {
  const t = useT();
  const usage = useApp((s) => s.usage);
  const providers = useApp((s) => s.providers);
  const busy = useApp((s) => s.usageBusy);
  const enabled = new Set(providers.filter((p) => p.enabled).map((p) => p.id));
  // Agents that are off or not installed have nothing to show.
  const shown = (usage ?? []).filter((u) => enabled.has(u.providerId) && u.status !== "missing");

  return (
    <Modal
      title={t.usage.title}
      icon={<IconGauge />}
      onClose={() => openScreen(null)}
      width={620}
      actions={
        <SoftButton onClick={() => void loadUsage({ refresh: true })} disabled={busy !== null} title={t.common.refresh}>
          <IconRefresh width={16} height={16} className={cx(busy === "all" && "animate-spin")} />
        </SoftButton>
      }
    >
      {!usage ? (
        <div className="grid place-items-center py-10">
          <StreamingMark label={t.common.loading} />
        </div>
      ) : (
        <ul className="space-y-3">
          {shown.map((u) => (
            <li key={u.providerId}>
              <ProviderCard usage={u} busy={busy === u.providerId} />
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

function ProviderCard({ usage, busy }: { usage: ProviderUsage; busy: boolean }) {
  const t = useT();
  const plan = usage.quota?.plan;
  return (
    <article className="rounded-[var(--radius-bubble)] bg-cloud-warm px-4 py-3.5 shadow-[inset_0_0_0_1px_var(--color-cloud-line)]">
      <header className="flex items-center gap-2">
        <h2 className="text-sm font-semibold text-ink">{usage.label}</h2>
        {plan && <span className="rounded-full bg-sky/10 px-2 py-0.5 text-2xs font-medium text-sky-ink capitalize">{plan}</span>}
        <span className="ml-auto text-2xs text-ink-mute">{usage.quota ? relativeTime(usage.quota.checkedAt) : null}</span>
        {usage.refresh === "request" && usage.status !== "missing" && (
          <SoftButton onClick={() => void loadUsage({ refresh: true, providerId: usage.providerId })} disabled={busy} title={t.usage.checkHint}>
            {busy ? t.usage.checking : t.usage.check}
          </SoftButton>
        )}
      </header>

      <div className="mt-2.5 space-y-3">
        {usage.quota ? (
          usage.quota.groups.map((g, i) => (
            <div key={g.name ?? i} className="space-y-2">
              {g.name && <div className="text-xs font-medium text-ink-soft">{g.name}</div>}
              {g.windows.map((w, j) => (
                <WindowBar key={`${w.kind}-${j}`} window={w} t={t} />
              ))}
            </div>
          ))
        ) : (
          <p className="text-sm text-ink-mute" title={usage.error}>
            {statusText(usage, t)}
          </p>
        )}
        <LocalLine local={usage.local} t={t} />
      </div>
    </article>
  );
}

function statusText(u: ProviderUsage, t: Messages) {
  switch (u.status) {
    case "missing":
      return t.models.notInstalled;
    case "pending":
      return t.usage.afterTurn;
    case "error":
      return t.usage.failed;
    default:
      return t.usage.unavailable;
  }
}

/** One window: what is left, as a bar, and when it resets. */
function WindowBar({ window: w, t }: { window: QuotaWindow; t: Messages }) {
  const left = Math.round((1 - w.usedFraction) * 100);
  return (
    <div className="grid grid-cols-[64px_minmax(0,1fr)_auto] items-center gap-3">
      <span className="text-xs text-ink-soft">{t.usage.windows[w.kind]}</span>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-cloud-line"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={left}
        aria-label={`${t.usage.windows[w.kind]}: ${t.usage.left(left)}`}
      >
        <div className={cx("h-full rounded-full", left <= 15 ? "bg-ember" : "bg-sky")} style={{ width: `${left}%` }} />
      </div>
      <span className="text-right text-xs text-ink-soft tabular-nums">
        {t.usage.left(left)}
        {w.resetsAt && w.usedFraction > 0 ? <span className="text-ink-mute"> · {t.usage.resets(relativeTime(w.resetsAt))}</span> : null}
      </span>
    </div>
  );
}

/** Tokens spent through Yume over the last 7 days (always available). */
function LocalLine({ local, t }: { local: { last5h: LocalUsage; last7d: LocalUsage }; t: Messages }) {
  const week = local.last7d;
  const tokens = formatTokens(week.inputTokens + week.outputTokens) ?? "0";
  return (
    <p className="text-xs text-ink-mute">
      {t.usage.local}: {week.turns ? t.usage.localWeek(week.turns, tokens) : t.usage.none}
    </p>
  );
}
