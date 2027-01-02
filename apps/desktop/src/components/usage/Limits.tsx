import { StreamingMark, cx } from "@yume/ui";
import type { ProviderUsage, QuotaWindow } from "@yume/protocol";
import { getLocale, useT, type Messages } from "../../i18n/index.ts";
import { formatCount, formatTokens, relativeTime } from "../../lib/format.ts";
import { limitsOrder, localText, noLimitsText, quotaPace } from "../../lib/usage.ts";
import { attempt, loadUsage, useApp } from "../../state/store.ts";
import { SoftButton } from "../Modal.tsx";
import { AgentMark } from "../AgentMark.tsx";

/** Past this, a card says how old its figures are. */
const OLD_MS = 5 * 60_000;

/**
 * What each CLI really reports about its subscription. The grid reads row by row: cards of a row are as
 * tall as the tallest, and a last card alone on its row takes all of it, so no cell stays empty.
 */
export function Limits({ hidden }: { hidden: string[] }) {
  const t = useT();
  const usage = useApp((s) => s.usage);
  const providers = useApp((s) => s.providers);
  const busy = useApp((s) => s.usageBusy);

  if (!usage) {
    return (
      <div className="grid place-items-center py-24">
        <StreamingMark label={t.common.loading} />
      </div>
    );
  }
  const enabled = new Set(providers.filter((p) => p.enabled !== false).map((p) => p.id));
  // Agents that are off or not installed have nothing to show.
  const shown = usage.filter((u) => enabled.has(u.providerId) && u.status !== "missing" && !hidden.includes(u.providerId));
  if (!shown.length) return <p className="py-24 text-center text-sm text-ink-mute">{t.usage.noAgents}</p>;
  return (
    <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,24rem),1fr))] gap-5">
      {limitsOrder(shown).map((u) => (
        <li key={u.providerId} className="min-w-0 last:odd:col-span-full">
          <ProviderCard usage={u} busy={busy.includes(u.providerId)} />
        </li>
      ))}
    </ul>
  );
}

function ProviderCard({ usage, busy }: { usage: ProviderUsage; busy: boolean }) {
  const t = useT();
  const { quota, local } = usage;
  return (
    <article className="flex h-full flex-col rounded-bubble bg-cloud-warm px-6 py-5 shadow-[inset_0_0_0_1px_var(--color-cloud-line)]">
      <header className="flex min-h-8.5 items-center gap-3">
        <AgentMark id={usage.providerId} size={26} />
        <h2 className="min-w-0 truncate text-base font-semibold text-ink">{usage.label}</h2>
        {quota?.plan && <span className="rounded-full bg-sky/10 px-2 py-0.5 text-2xs font-medium text-sky-ink capitalize">{quota.plan}</span>}
        <span className="ml-auto shrink-0 text-xs text-ink-mute">{quota && quota.groups.length > 0 && Date.now() - quota.checkedAt > OLD_MS && relativeTime(quota.checkedAt)}</span>
        {(usage.refresh === "request" || usage.refresh === "slow") && (
          <SoftButton onClick={() => attempt(loadUsage({ refresh: true, providerId: usage.providerId }))} disabled={busy} title={usage.refresh === "request" ? t.usage.checkHint : undefined}>
            {busy ? t.usage.checking : t.usage.check}
          </SoftButton>
        )}
      </header>
      {quota?.groups.length ? (
        quota.groups.map((g, i) => (
          <section key={g.name ?? i} className="mt-5">
            {g.name && <h3 className="mb-3 text-xs font-medium text-ink-soft">{g.name}</h3>}
            <div className="space-y-5">
              {g.windows.map((w, j) => (
                <Window key={`${w.kind}-${j}`} window={w} />
              ))}
            </div>
          </section>
        ))
      ) : (
        <p className="mt-3 text-sm text-ink-soft" title={usage.error}>
          {statusText(usage, t)}
        </p>
      )}
      {/* Every token, cache included, as in the report: the same turns show the same total. */}
      <div className="mt-auto pt-5">
        <p className="border-t border-cloud-line pt-3 text-xs text-ink-mute">
          {t.usage.local}
          {t.common.colon}
          {localText(t.usage, local.last7d, formatCount, (n) => formatTokens(n)!)}
        </p>
      </div>
    </article>
  );
}

function statusText(u: ProviderUsage, t: Messages) {
  switch (u.status) {
    case "pending":
      return u.refresh === "free" ? t.usage.checking : t.usage.afterTurn;
    case "error":
      return t.usage.failed;
    default:
      return noLimitsText(t.usage, u.providerId);
  }
}

/** One window: what is left, as a bar, with a mark where an even use would be, and when it resets. */
function Window({ window: w }: { window: QuotaWindow }) {
  const t = useT();
  const name = w.scope ? (w.scope.name ?? t.usage.oneModel) : t.usage.windows[w.kind];
  // A new window started since the last read: what was left of the old one says nothing about it.
  if (w.resetsAt && w.resetsAt <= Date.now()) {
    return (
      <div>
        <p className="text-sm text-ink-soft">{name}</p>
        <div className="mt-2 h-3 rounded-full bg-sky/40" />
        <p className="mt-2 text-right text-xs text-ink-mute">{t.usage.wasReset(relativeTime(w.resetsAt))}</p>
      </div>
    );
  }
  const left = Math.round((1 - w.usedFraction) * 100);
  const pace = quotaPace(w);
  const paceText = pace && (pace.margin > 0 ? t.usage.underPace(pace.margin) : pace.margin < 0 ? t.usage.overPace(-pace.margin) : t.usage.onPace);
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm text-ink-soft">{name}</span>
        <span className="text-sm font-semibold text-ink">{t.usage.left(left)}</span>
      </div>
      <div
        className="relative mt-2 h-3"
        title={pace ? t.usage.paceHint : undefined}
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={left}
        aria-valuetext={paceText ? `${t.usage.left(left)}, ${paceText}` : t.usage.left(left)}
        aria-label={name}
      >
        <div className="h-full overflow-hidden rounded-full bg-cloud-line">
          <div className={cx("h-full rounded-full transition-[width] duration-500 ease-drift", left <= 15 ? "bg-ember" : "bg-sky")} style={{ width: `${left}%` }} />
        </div>
        {pace && (
          <span aria-hidden className="absolute -inset-y-0.5 w-0.5 -translate-x-1/2 rounded-full bg-ink ring-2 ring-cloud-warm" style={{ left: `${pace.expected * 100}%` }} />
        )}
      </div>
      {pace && w.resetsAt && (
        <div className="mt-2 flex flex-wrap justify-between gap-x-4 text-xs">
          <span className={pace.margin < 0 ? "text-ember-ink" : "text-ink-soft"}>{paceText}</span>
          <span className="text-ink-mute">{resetText(w.resetsAt, t)}</span>
        </div>
      )}
    </div>
  );
}

/** "resets in 2h, 16:40"; past a day, with the day too. */
function resetText(at: number, t: Messages) {
  const soon = at - Date.now() < 86_400_000;
  const when = new Date(at).toLocaleString(getLocale(), { hour: "numeric", minute: "2-digit", ...(!soon && { weekday: "short", day: "numeric", month: "short" }) });
  return `${t.usage.resets(relativeTime(at))} (${when})`;
}
