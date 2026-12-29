import { useRef, useState, type ReactNode } from "react";
import { cx } from "@yume/ui";
import type { UsageReport } from "@yume/protocol";
import { getLocale, useT } from "../../i18n/index.ts";
import { formatCount, formatShare, formatSlice, formatTokens, formatUsd } from "../../lib/format.ts";
import { addAmounts, agentColor, amountIn, summarize, type Amount, type Metric, type UsageSummary } from "../../lib/usage.ts";
import { IconInfo } from "../icons.tsx";
import { Popover } from "../Popover.tsx";
import { Breakdown } from "./Breakdown.tsx";
import { AgentMark } from "../AgentMark.tsx";
import { UsageChart } from "./UsageChart.tsx";

/** What was spent over the period: the figure and its agents, the chart, the totals and the breakdown. */
export function Overview({ report, metric, hidden, agentName }: { report: UsageReport; metric: Metric; hidden: string[]; agentName: (id: string) => string }) {
  const summary = summarize(report, hidden);
  const whole = amountIn(metric, summary);
  return (
    <div className="@container space-y-10">
      <div className="grid gap-x-10 gap-y-8 @2xl:grid-cols-[15rem_minmax(0,1fr)] @5xl:grid-cols-[18rem_minmax(0,1fr)]">
        <div className="min-w-0">
          <Headline summary={summary} metric={metric} pricesAsOf={report.pricesAsOf} />
          <ul className="mt-7 grid gap-x-8 gap-y-4 @md:grid-cols-2 @2xl:grid-cols-1">
            {summary.agents
              .toSorted((a, b) => amountIn(metric, b) - amountIn(metric, a) || b.tokens - a.tokens)
              .map((a) => (
                <AgentRow key={a.id} id={a.id} name={agentName(a.id)} turns={a.turns} metric={metric} amount={a} share={whole ? amountIn(metric, a) / whole : 0} />
              ))}
          </ul>
        </div>
        <Chart report={report} summary={summary} metric={metric} agentName={agentName} />
      </div>
      <Totals summary={summary} />
      <Breakdown report={report} summary={summary} metric={metric} agentName={agentName} />
    </div>
  );
}

function Headline({ summary, metric, pricesAsOf }: { summary: UsageSummary; metric: Metric; pricesAsOf: string }) {
  const t = useT();
  const figure = metric === "tokens" ? formatTokens(summary.tokens)! : summary.costUsd === null ? "-" : formatUsd(summary.costUsd);
  return (
    <>
      <p className={cx("flex h-11 items-end font-display leading-none font-semibold tracking-tight text-ink", figure.length > 9 ? "text-3xl" : "text-[2.75rem]")}>{figure}</p>
      <p className="mt-3 text-sm font-medium text-ink-soft">{t.usage.turns(formatCount(summary.turns), summary.turns)}</p>
      {metric === "cost" && summary.source ? (
        <Prices source={summary.source} unpriced={summary.unpriced} pricesAsOf={pricesAsOf} />
      ) : (
        <p className="mt-1 text-xs text-ink-mute">{metric === "tokens" ? t.usage.allTokens : t.usage.noPrice}</p>
      )}
    </>
  );
}

/** What the amount is counted at. Where the prices come from, and the models left out, are one click away. */
function Prices({ source, unpriced, pricesAsOf }: { source: NonNullable<UsageSummary["source"]>; unpriced: UsageSummary["unpriced"]; pricesAsOf: string }) {
  const t = useT();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const date = new Date(`${pricesAsOf}T12:00:00Z`).toLocaleDateString(getLocale(), { day: "numeric", month: "short", year: "numeric" });
  const names = [...new Set(unpriced.map((m) => m.label || t.usage.unknownModel))];
  return (
    <>
      <button
        ref={anchor}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={cx("yume-press mt-0.5 -ml-1.5 flex items-center gap-1 rounded-icon px-1.5 py-0.5 text-xs text-ink-mute hover:bg-cloud-line hover:text-ink", open && "bg-cloud-line text-ink")}
      >
        {t.usage.apiPrices}
        <IconInfo width={14} height={14} />
      </button>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={290} prefer="down" label={t.usage.apiPrices}>
        <div className="space-y-2 p-4 text-sm text-ink-soft [text-wrap:pretty]">
          <p>{t.usage.sources[source](date)}</p>
          {names.length > 0 && <p>{t.usage.notCounted(names.join(", "))}</p>}
        </div>
      </Popover>
    </>
  );
}

function AgentRow({ id, name, turns, metric, amount, share }: { id: string; name: string; turns: number; metric: Metric; amount: Amount; share: number }) {
  const t = useT();
  const unknown = metric === "cost" && amount.costUsd === null;
  return (
    <li className="flex items-center gap-3">
      <AgentMark id={id} size={26} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-3">
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{name}</span>
          {!unknown && <span className="text-sm font-semibold text-ink tabular-nums">{metric === "tokens" ? formatTokens(amount.tokens) : formatUsd(amount.costUsd!)}</span>}
        </div>
        <div className="flex items-baseline gap-3 text-xs text-ink-mute">
          <span className="min-w-0 flex-1 truncate">{t.usage.turns(formatCount(turns), turns)}</span>
          <span>{unknown ? t.usage.noPrice : formatShare(share)}</span>
        </div>
        <div aria-hidden className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-cloud-line">
          <div
            className="h-full rounded-full transition-[width] duration-300"
            style={{ width: `${share > 0 ? Math.max(2, Math.min(100, share * 100)) : 0}%`, background: agentColor(id) }}
          />
        </div>
      </div>
    </li>
  );
}

function Chart({ report, summary, metric, agentName }: { report: UsageReport; summary: UsageSummary; metric: Metric; agentName: (id: string) => string }) {
  const t = useT();
  const series = summary.agents.map((a) => ({ id: a.id, name: agentName(a.id), color: agentColor(a.id), slices: a.slices }));
  const totals = report.starts.map((_, i) => amountIn(metric, addAmounts(summary.agents.map((a) => a.slices[i]!))));
  const peak = Math.max(...totals);
  const when = formatSlice(report.starts[totals.indexOf(peak)]!, report.unit, "full");
  return (
    <section className="flex min-w-0 flex-col">
      <div className="mb-5 flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 className="text-sm font-semibold text-ink">{t.usage.per[metric][report.unit]}</h2>
        {peak > 0 && <p className="text-xs text-ink-mute">{t.usage.peak(when, metric === "cost" ? formatUsd(peak) : formatTokens(peak)!)}</p>}
      </div>
      <div className="flex-1">
        <UsageChart report={report} series={series} metric={metric} />
      </div>
    </section>
  );
}

function Totals({ summary: s }: { summary: UsageSummary }) {
  const t = useT();
  const fresh = s.inputTokens + s.cacheWriteTokens;
  const figures: [string, string, ReactNode?][] = [
    [t.usage.totals.processed, formatTokens(s.tokens)!],
    [t.usage.totals.cached, formatTokens(s.cacheReadTokens)!],
    [t.usage.totals.fresh, formatTokens(fresh)!, s.cacheWriteTokens > 0 && t.usage.totals.written(formatTokens(s.cacheWriteTokens)!)],
    [t.usage.totals.output, formatTokens(s.outputTokens)!],
    // Little read back from the cache can cost more than it saved: nothing saved, then.
    [t.usage.totals.saved, s.savedUsd === null ? "-" : formatUsd(Math.max(0, s.savedUsd)), s.savedUsd === null ? t.usage.noPrice : t.usage.totals.savedHint],
  ];
  return (
    <section>
      <h2 className="sr-only">{t.usage.totals.title}</h2>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-5 border-y border-cloud-line py-5 @lg:grid-cols-3 @3xl:grid-cols-5">
        {figures.map(([label, value, note]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-ink-soft">{label}</dt>
            <dd className="mt-0.5 text-lg font-semibold text-ink">{value}</dd>
            {note && <dd className="text-2xs text-ink-mute [text-wrap:pretty]">{note}</dd>}
          </div>
        ))}
      </dl>
    </section>
  );
}
