import { StreamingMark, cx } from "@yume/ui";
import type { ProviderUsage, QuotaGroup, QuotaWindow } from "@yume/protocol";
import { getLocale, useT, type Messages } from "../../i18n/index.ts";
import { formatCount, formatTokens, relativeTime } from "../../lib/format.ts";
import { limitsOrder, localText, noLimitsText, quotaPace } from "../../lib/usage.ts";
import { attempt, loadUsage, useApp } from "../../state/store.ts";
import { SoftButton } from "../Modal.tsx";
import { AgentMark } from "../AgentMark.tsx";

/** Past this, the provider shows how old its figures are. */
const OLD_MS = 5 * 60_000;

/** Each provider shares its plan, refresh action and local totals across its quota windows. */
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
    <ul className="@container divide-y divide-cloud-line">
      {limitsOrder(shown).map((u) => (
        <li key={u.providerId} className="min-w-0 py-5 first:pt-0 last:pb-0">
          <ProviderLimits usage={u} busy={busy.includes(u.providerId)} />
        </li>
      ))}
    </ul>
  );
}

function ProviderLimits({ usage, busy }: { usage: ProviderUsage; busy: boolean }) {
  const t = useT();
  const { quota, local } = usage;
  return (
    <article>
      <header className="mb-2 flex flex-wrap items-center gap-2">
        <AgentMark id={usage.providerId} size={26} />
        <h2 className="min-w-0 wrap-anywhere text-base font-semibold text-ink">{usage.label}</h2>
        {quota?.plan && <span className="wrap-anywhere rounded-full bg-sky/10 px-2 py-0.5 text-2xs font-medium text-sky-ink capitalize">{quota.plan}</span>}
        <span className="ml-auto text-xs text-ink-mute">{quota && quota.groups.length > 0 && Date.now() - quota.checkedAt > OLD_MS && relativeTime(quota.checkedAt)}</span>
        {(usage.refresh === "request" || usage.refresh === "slow") && (
          <SoftButton onClick={() => attempt(loadUsage({ refresh: true, providerId: usage.providerId }))} disabled={busy} title={usage.refresh === "request" ? t.usage.checkHint : undefined}>
            {busy ? t.usage.checking : t.usage.check}
          </SoftButton>
        )}
      </header>
      <div className="min-w-0">
        {quota?.groups.length ? (
          quota.groups.map((group) => (
            <section key={group.name ?? usage.providerId} className="not-first:mt-3">
              {group.name && <h3 className="text-xs font-medium wrap-anywhere text-ink-mute">{group.name}</h3>}
              {windowRows(usage.providerId, group).map(({ key, window }) => (
                <Window key={key} window={window} provider={usage.label} group={group.name} />
              ))}
            </section>
          ))
        ) : (
          <p className="py-2 text-sm text-ink-soft" title={usage.error}>{statusText(usage, t)}</p>
        )}
        <p className="mt-1 text-xs text-ink-mute">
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

/** Only identical buckets need a tie-breaker. Usage, reset times and model labels change on refresh. */
function windowRows(provider: string, group: QuotaGroup) {
  const occurrences = new Map<string, number>();
  return group.windows.map((window) => {
    const id = JSON.stringify([provider, group.name, window.kind, window.scope?.id, window.durationMs]);
    const occurrence = occurrences.get(id) ?? 0;
    occurrences.set(id, occurrence + 1);
    return { key: `${id}:${occurrence}`, window };
  });
}

/** One window: what is left, as a bar, with a mark where an even use would be, and when it resets. */
function Window({ window: w, provider, group }: { window: QuotaWindow; provider: string; group: string | null }) {
  const t = useT();
  const name = w.scope ? (w.scope.name ?? t.usage.oneModel) : t.usage.windows[w.kind];
  const left = Math.round((1 - w.usedFraction) * 100);
  const pace = quotaPace(w);
  const paceText = pace && (pace.margin > 0 ? t.usage.underPace(pace.margin) : pace.margin < 0 ? t.usage.overPace(-pace.margin) : t.usage.onPace);
  const expired = w.resetsAt != null && w.resetsAt <= Date.now();
  return (
    <div
      data-limit
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 py-2 text-sm @3xl:grid-cols-[11rem_minmax(0,1fr)_7.5rem_16rem] @4xl:grid-cols-[12rem_minmax(0,1fr)_8rem_21rem] @4xl:gap-x-4"
    >
      <span className="font-medium wrap-anywhere text-ink">{provider} · {name}</span>
      {expired ? (
        <div className="col-span-full row-start-2 h-2.5 rounded-full bg-cloud-line @3xl:col-auto @3xl:row-auto" />
      ) : (
        <>
          <div
            className="relative col-span-full row-start-2 h-2.5 rounded-full bg-cloud-line @3xl:col-auto @3xl:row-auto"
            title={pace ? t.usage.paceHint : undefined}
            role="meter"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={left}
            aria-valuetext={paceText ? `${t.usage.left(left)}, ${paceText}` : t.usage.left(left)}
            aria-label={[provider, group, name].filter(Boolean).join(", ")}
          >
            <div className={cx("h-full rounded-full transition-[width] duration-500 ease-drift", left <= 15 ? "bg-ember" : "bg-sky")} style={{ width: `${left}%` }} />
            {pace && (
              <span aria-hidden className="absolute -inset-y-0.5 w-0.5 -translate-x-1/2 rounded-full bg-ink ring-2 ring-cloud" style={{ left: `${pace.expected * 100}%` }} />
            )}
          </div>
          <div className="text-right tabular-nums">
            <strong className="font-semibold text-ink">{t.usage.left(left)}</strong>
            {pace && <p className={cx("max-w-40 text-xs", pace.margin < 0 ? "text-ember-ink" : "text-ink-soft")}>{paceText}</p>}
          </div>
        </>
      )}
      {w.resetsAt != null && (
        <time dateTime={new Date(w.resetsAt).toISOString()} className="col-span-full text-right text-xs text-ink-mute @3xl:col-auto @3xl:col-start-4 @4xl:whitespace-nowrap">
          {expired ? t.usage.wasReset(relativeTime(w.resetsAt)) : resetText(w.resetsAt, t)}
        </time>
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
