import { useEffect, useState } from "react";
import { StreamingMark, cx } from "@yume/ui";
import type { LocalUsage, ModelUsage, ProviderUsage, QuotaWindow, UsagePeriod, UsageReport } from "@yume/protocol";
import { getLocale, useT, type Messages } from "../i18n/index.ts";
import { formatTokens, formatUsd, relativeTime } from "../lib/format.ts";
import { quotaPace, totalTokens } from "../lib/usage.ts";
import { attempt, loadUsage, loadUsageReport, openScreen, useApp } from "../state/store.ts";
import { IconRefresh } from "./icons.tsx";
import { Modal, SoftButton } from "./Modal.tsx";
import { Segmented } from "./Segmented.tsx";

type Tab = "models" | "limits";
const PERIODS: UsagePeriod[] = ["7d", "30d", "all"];
/** While the screen is open: figures reread this often (the daemon reuses free reads for 60 s). */
const AUTO_REFRESH_MS = 30_000;

/** Keeps the open Usage screen current: on a timer, and when the window comes back to the front. */
function useAutoRefresh() {
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      void loadUsage({ silent: true });
      void loadUsageReport();
    };
    const id = setInterval(tick, AUTO_REFRESH_MS);
    const onVisible = () => document.visibilityState === "visible" && tick();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", tick);
    };
  }, []);
}

function readTab(): Tab {
  try {
    return localStorage.getItem("yume.usageTab") === "limits" ? "limits" : "models";
  } catch {
    return "models";
  }
}

/**
 * Usage, two views:
 * - Models: tokens Yume counted per model, with what they would cost on the public API (an
 *   estimate, labelled as such);
 * - Limits: what each CLI really reports about its subscription (bars show what is left).
 */
export function UsageScreen() {
  const t = useT();
  const busy = useApp((s) => s.usageBusy);
  const period = useApp((s) => s.usagePeriod);
  const [tab, setTab] = useState<Tab>(readTab);
  useAutoRefresh();
  const choose = (next: Tab) => {
    setTab(next);
    try {
      localStorage.setItem("yume.usageTab", next);
    } catch {
      // private mode: the tab is not remembered
    }
  };

  return (
    <Modal
      title={t.usage.title}
      onClose={() => openScreen(null)}
      width={680}
      actions={
        <SoftButton
          onClick={() => {
            attempt(loadUsage({ refresh: true }));
            void loadUsageReport();
          }}
          disabled={busy !== null}
          title={t.common.refresh}
        >
          <IconRefresh width={16} height={16} className={cx(busy === "all" && "animate-spin")} />
          <span className="sr-only">{t.common.refresh}</span>
        </SoftButton>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented<Tab>
          label={t.usage.title}
          value={tab}
          onChange={choose}
          options={[
            { id: "models", label: t.usage.tabs.models },
            { id: "limits", label: t.usage.tabs.limits },
          ]}
        />
        {tab === "models" && (
          <Segmented<UsagePeriod>
            className="ml-auto"
            label={t.usage.period}
            value={period}
            onChange={(p) => void loadUsageReport(p)}
            options={PERIODS.map((id) => ({ id, label: t.usage.periods[id] }))}
          />
        )}
      </div>
      {tab === "models" ? <ModelsView /> : <LimitsView />}
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Models                                                              */
/* ------------------------------------------------------------------ */

function ModelsView() {
  const t = useT();
  // Only a report of the selected period is shown, whatever the store still holds.
  const report = useApp((s) => (s.usageReport?.period === s.usagePeriod ? s.usageReport : null));
  const error = useApp((s) => s.usageReportError);
  const providers = useApp((s) => s.providers);
  const usage = useApp((s) => s.usage);
  const agentName = (id: string) => providers.find((p) => p.id === id)?.label ?? usage?.find((u) => u.providerId === id)?.label ?? id;

  if (!report && error) {
    // A daemon older than 0.2.3 does not know the method.
    const old = /unknown method/i.test(error);
    return (
      <div role="alert" className="rounded-bubble bg-cloud-warm px-5 py-8 text-center shadow-[inset_0_0_0_1px_var(--color-cloud-line)]">
        <p className="text-base font-medium text-ink">{t.usage.reportFailed}</p>
        <p className="mt-1 text-sm text-ink-mute">{old ? t.usage.reportOld : error}</p>
        <div className="mt-3 flex justify-center">
          <SoftButton onClick={() => void loadUsageReport()}>
            <IconRefresh width={15} height={15} />
            {t.common.retry}
          </SoftButton>
        </div>
      </div>
    );
  }
  if (!report) {
    return (
      <div className="grid place-items-center py-10">
        <StreamingMark label={t.common.loading} />
      </div>
    );
  }
  if (!report.models.length) {
    return (
      <div className="rounded-bubble bg-cloud-warm px-5 py-10 text-center shadow-[inset_0_0_0_1px_var(--color-cloud-line)]">
        <p className="text-base font-medium text-ink">{t.usage.empty}</p>
        <p className="mt-1 text-sm text-ink-mute">{t.usage.emptyHint}</p>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <Summary report={report} />
      <div role="table" aria-label={t.usage.tabs.models} className="overflow-hidden rounded-bubble bg-cloud-warm shadow-[inset_0_0_0_1px_var(--color-cloud-line)]">
        <div role="row" className={cx(GRID, "border-b border-cloud-line px-4 py-2 text-2xs font-semibold tracking-wide text-ink-mute uppercase")}>
          <span role="columnheader">{t.usage.cols.model}</span>
          <span role="columnheader" className="text-right">
            {t.usage.cols.input}
          </span>
          <span role="columnheader" className="text-right">
            {t.usage.cols.output}
          </span>
          <span role="columnheader" className="text-right">
            {t.usage.cols.cache}
          </span>
          <span role="columnheader" className="text-right">
            {t.usage.cols.cost}
          </span>
        </div>
        {report.models.map((m) => (
          <ModelRow key={`${m.providerId}/${m.model ?? ""}`} row={m} agent={agentName(m.providerId)} />
        ))}
      </div>
      <p className="px-1 text-xs leading-relaxed text-ink-mute">{t.usage.footnote(priceDate(report.pricesAsOf))}</p>
    </div>
  );
}

const GRID = "grid grid-cols-[minmax(0,1fr)_68px_68px_76px_96px] items-center gap-3";

function Summary({ report }: { report: UsageReport }) {
  const t = useT();
  const tokens = report.models.reduce((n, m) => n + totalTokens(m), 0);
  const partial = report.models.some((m) => !m.complete);
  return (
    <div className="flex items-end gap-4 rounded-bubble bg-cloud-warm px-5 py-4 shadow-[inset_0_0_0_1px_var(--color-cloud-line)]">
      <div className="min-w-0">
        <div className="text-xs font-medium text-ink-soft">{t.usage.apiCost}</div>
        <div className="mt-0.5 font-display text-3xl font-semibold tracking-tight text-ink tabular-nums" title={partial ? t.usage.partial : undefined}>
          {report.costUsd === null ? "-" : formatUsd(report.costUsd)}
          {partial && report.costUsd !== null ? <span className="text-ink-mute">+</span> : null}
        </div>
        <div className="mt-0.5 text-xs text-ink-mute">{t.usage.estimate}</div>
      </div>
      <div className="ml-auto text-right text-sm text-ink-soft tabular-nums">{t.usage.summary(report.turns, formatTokens(tokens) ?? "0")}</div>
    </div>
  );
}

function ModelRow({ row, agent }: { row: ModelUsage; agent: string }) {
  const t = useT();
  const cache = row.cacheReadTokens + row.cacheWriteTokens;
  const source = row.source === "agent" ? t.usage.fromAgent(agent) : row.source === "both" ? t.usage.fromBoth(agent) : row.source === "prices" ? t.usage.fromPrices : undefined;
  return (
    <div role="row" className={cx(GRID, "border-b border-cloud-line/70 px-4 py-2.5 last:border-b-0")}>
      <div role="cell" className="min-w-0">
        <div className="truncate text-sm font-medium text-ink" title={row.model ?? undefined}>
          {row.model ? row.label : t.usage.unknownModel}
        </div>
        <div className="truncate text-xs text-ink-mute">
          {agent} · {t.usage.turns(row.turns)}
        </div>
      </div>
      <Num value={row.inputTokens} />
      <Num value={row.outputTokens} />
      <Num value={cache} title={cache ? t.usage.cacheHint(formatTokens(row.cacheReadTokens) ?? "0", formatTokens(row.cacheWriteTokens) ?? "0") : undefined} />
      <div role="cell" className="text-right text-sm tabular-nums" title={row.complete ? source : t.usage.partial}>
        {row.costUsd === null ? (
          <span className="text-xs text-ink-mute">{t.usage.noPrice}</span>
        ) : (
          <span className="font-medium text-ink">
            {formatUsd(row.costUsd)}
            {!row.complete && <span className="text-ink-mute">+</span>}
          </span>
        )}
      </div>
    </div>
  );
}

function Num({ value, title }: { value: number; title?: string }) {
  return (
    <div role="cell" className={cx("text-right text-sm tabular-nums", value ? "text-ink-soft" : "text-ink-mute/60")} title={title}>
      {value ? formatTokens(value) : "0"}
    </div>
  );
}

function priceDate(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? day : d.toLocaleDateString(getLocale(), { day: "numeric", month: "short", year: "numeric" });
}

/* ------------------------------------------------------------------ */
/* Limits                                                              */
/* ------------------------------------------------------------------ */

function LimitsView() {
  const t = useT();
  const usage = useApp((s) => s.usage);
  const providers = useApp((s) => s.providers);
  const busy = useApp((s) => s.usageBusy);
  const enabled = new Set(providers.filter((p) => p.enabled !== false).map((p) => p.id));
  // Agents that are off or not installed have nothing to show.
  const shown = (usage ?? []).filter((u) => enabled.has(u.providerId) && u.status !== "missing");

  if (!usage) {
    return (
      <div className="grid place-items-center py-10">
        <StreamingMark label={t.common.loading} />
      </div>
    );
  }
  if (!shown.length) {
    return <p className="rounded-bubble bg-cloud-warm px-5 py-10 text-center text-sm text-ink-mute shadow-[inset_0_0_0_1px_var(--color-cloud-line)]">{t.usage.noAgents}</p>;
  }
  return (
    <ul className="space-y-3">
      {shown.map((u) => (
        <li key={u.providerId}>
          <ProviderCard usage={u} busy={busy === u.providerId} />
        </li>
      ))}
    </ul>
  );
}

function ProviderCard({ usage, busy }: { usage: ProviderUsage; busy: boolean }) {
  const t = useT();
  const plan = usage.quota?.plan;
  return (
    <article className="rounded-bubble bg-cloud-warm px-4 py-3.5 shadow-[inset_0_0_0_1px_var(--color-cloud-line)]">
      <header className="flex items-center gap-2">
        <h2 className="text-base font-semibold text-ink">{usage.label}</h2>
        {plan && <span className="rounded-full bg-sky/10 px-2 py-0.5 text-2xs font-medium text-sky-ink capitalize">{plan}</span>}
        <span className="ml-auto text-xs text-ink-mute">{usage.quota ? relativeTime(usage.quota.checkedAt) : null}</span>
        {usage.refresh === "request" && usage.status !== "missing" && (
          <SoftButton onClick={() => attempt(loadUsage({ refresh: true, providerId: usage.providerId }))} disabled={busy} title={t.usage.checkHint}>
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

/** One window: what is left, as a bar, with a mark where an even use would be, and when it resets. */
function WindowBar({ window: w, t }: { window: QuotaWindow; t: Messages }) {
  const left = Math.round((1 - w.usedFraction) * 100);
  const name = w.scope ? (w.scope.name ?? t.usage.oneModel) : t.usage.windows[w.kind];
  const pace = quotaPace(w);
  const paceText = pace && (pace.margin > 0 ? t.usage.underPace(pace.margin) : pace.margin < 0 ? t.usage.overPace(-pace.margin) : t.usage.onPace);
  return (
    <div className="grid grid-cols-[88px_minmax(0,1fr)_88px] items-center gap-x-3 gap-y-1">
      <span className="text-xs text-ink-soft">{name}</span>
      <div
        className="relative h-2.5"
        title={pace ? t.usage.paceHint : undefined}
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={left}
        aria-valuetext={paceText ? `${t.usage.left(left)}, ${paceText}` : t.usage.left(left)}
        aria-label={name}
      >
        <div className="h-full overflow-hidden rounded-full bg-cloud-line">
          <div className={cx("h-full rounded-full", left <= 15 ? "bg-ember" : "bg-sky")} style={{ width: `${left}%` }} />
        </div>
        {pace && (
          <span
            aria-hidden
            className="absolute -inset-y-0.5 w-0.5 -translate-x-1/2 rounded-full bg-ink ring-2 ring-cloud-warm"
            style={{ left: `${pace.expected * 100}%` }}
          />
        )}
      </div>
      <span className="text-right text-xs text-ink-soft tabular-nums">{t.usage.left(left)}</span>
      {pace && w.resetsAt && (
        <div className="col-start-2 col-end-4 flex justify-between gap-3 text-2xs tabular-nums">
          <span className={pace.margin < 0 ? "text-ember-ink" : "text-ink-soft"}>{paceText}</span>
          <span className="text-ink-mute">{t.usage.resets(relativeTime(w.resetsAt))}</span>
        </div>
      )}
    </div>
  );
}

/** Tokens spent through Yume over the last 7 days (always available). */
function LocalLine({ local, t }: { local: { last5h: LocalUsage; last7d: LocalUsage }; t: Messages }) {
  const week = local.last7d;
  // Cache reads and writes count too, as in the Models view: the same turns show the same total.
  const tokens = formatTokens(totalTokens(week)) ?? "0";
  return (
    <p className="text-xs text-ink-mute">
      {t.usage.local}: {week.turns ? t.usage.localWeek(week.turns, tokens) : t.usage.none}
    </p>
  );
}
