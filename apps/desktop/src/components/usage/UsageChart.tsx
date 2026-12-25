import { Fragment, useState, type KeyboardEvent, type PointerEvent } from "react";
import { cx } from "@yume/ui";
import type { UsageReport } from "@yume/protocol";
import { useT, type Messages } from "../../i18n/index.ts";
import { formatCount, formatSlice, formatTokensTick, formatUsd, formatUsdTick } from "../../lib/format.ts";
import { addAmounts, amountIn, axisTicks, flexShare, labelledSlices, type Amount, type Metric } from "../../lib/usage.ts";

export interface Series {
  id: string;
  name: string;
  color: string;
  slices: Amount[];
}

/** An amount to the last cent or token, as opposed to the rounded figures around the chart. */
function exact(metric: Metric, a: Amount, t: Messages): string {
  if (metric === "tokens") return formatCount(a.tokens);
  return a.costUsd === null && a.tokens ? t.usage.noPrice : formatUsd(a.costUsd ?? 0);
}

/**
 * Stacked columns, one per slice of the report. The plot is a slider over the slices: the pointer
 * or the arrow keys pick one, and its value reads out what the tooltip shows. Fills the height it is given.
 */
export function UsageChart({ report, series, metric, minHeight = 260 }: { report: Pick<UsageReport, "starts" | "unit">; series: Series[]; metric: Metric; minHeight?: number }) {
  const t = useT();
  const { starts, unit } = report;
  const count = starts.length;
  const [picked, setPicked] = useState<number | null>(null);
  // The period can change under the pointer.
  const active = picked === null ? null : Math.min(picked, count - 1);
  const totals = starts.map((_, i) => addAmounts(series.map((s) => s.slices[i]!)));
  const heights = totals.map((a) => amountIn(metric, a));
  const ticks = axisTicks(Math.max(...heights), metric === "cost" ? 0.01 : 1);
  const top = ticks.at(-1)!;
  const title = t.usage.per[metric][unit];

  const readout = (i: number) => {
    const spent = series.length > 1 ? series.filter((s) => s.slices[i]!.tokens > 0) : [];
    return [formatSlice(starts[i]!, unit, "full"), ...spent.map((s) => `${s.name} ${exact(metric, s.slices[i]!, t)}`), `${t.usage.total} ${exact(metric, totals[i]!, t)}`].join(", ");
  };

  const point = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setPicked(Math.max(0, Math.min(count - 1, Math.floor(((e.clientX - box.left) / box.width) * count))));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const from = active ?? count - 1;
    const to = { ArrowLeft: from - 1, ArrowDown: from - 1, ArrowRight: from + 1, ArrowUp: from + 1, PageDown: from - 7, PageUp: from + 7, Home: 0, End: count - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    setPicked(Math.max(0, Math.min(count - 1, to)));
  };

  return (
    <div className="@container grid h-full grid-cols-[auto_minmax(0,1fr)] gap-x-3" style={{ gridTemplateRows: `minmax(${minHeight}px, 1fr) auto` }}>
      <div aria-hidden className="flex flex-col-reverse justify-between">
        {ticks.map((tick) => (
          <span key={tick} className="flex h-0 items-center justify-end text-2xs text-ink-mute">
            {metric === "cost" ? formatUsdTick(tick, ticks[1]!) : formatTokensTick(tick)}
          </span>
        ))}
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label={series.length === 1 ? `${series[0]!.name}, ${title}` : title}
        aria-valuemin={0}
        aria-valuemax={count - 1}
        aria-valuenow={active ?? count - 1}
        aria-valuetext={readout(active ?? count - 1)}
        className="relative touch-pan-y rounded-icon"
        onPointerMove={point}
        onPointerDown={point}
        onPointerLeave={() => setPicked(null)}
        onFocus={(e) => e.currentTarget.matches(":focus-visible") && setPicked((i) => i ?? count - 1)}
        onBlur={() => setPicked(null)}
        onKeyDown={onKeyDown}
      >
        {ticks.map((tick) => (
          <span key={tick} aria-hidden className={cx("absolute inset-x-0 h-px", tick === 0 ? "bg-cloud-shade" : "bg-cloud-line")} style={{ bottom: `${(tick / top) * 100}%` }} />
        ))}
        <div aria-hidden className="absolute inset-0 flex">
          {starts.map((start, i) => (
            <div key={start} className={cx("flex min-w-0 flex-1 items-end justify-center rounded-t-icon", active === i && "bg-ink/6")}>
              {heights[i]! > 0 && (
                <div
                  className="flex min-h-0.5 w-[min(24px,72%)] flex-col-reverse gap-0.5 overflow-hidden rounded-t-[4px] transition-[height] duration-300 ease-(--ease-drift)"
                  style={{ height: `${(heights[i]! / top) * 100}%` }}
                >
                  {series.map((s) => {
                    const value = amountIn(metric, s.slices[i]!);
                    return value > 0 && <span key={s.id} className="min-h-px basis-0" style={{ flexGrow: flexShare(value, heights[i]!), background: s.color }} />;
                  })}
                </div>
              )}
            </div>
          ))}
        </div>
        {active !== null && (
          <div
            aria-hidden
            className="pointer-events-none absolute top-0 z-10 w-max min-w-44 rounded-control bg-cloud-warm px-3.5 py-3 shadow-[var(--shadow-ink)] ring-1 ring-cloud-shade transition-[left,translate] duration-150 ease-(--ease-drift)"
            style={active < count / 2 ? { left: `calc(${((active + 1) / count) * 100}% + 8px)` } : { left: `calc(${(active / count) * 100}% - 8px)`, translate: "-100%" }}
          >
            <div className="text-xs font-medium text-ink-soft">{formatSlice(starts[active]!, unit, "full")}</div>
            {series.length > 1 && (
              <div className="mt-2 mb-2.5 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 border-b border-cloud-line pb-2.5 text-sm">
                {series.map((s) => (
                  <Fragment key={s.id}>
                    <span className="h-3 w-1 rounded-full" style={{ background: s.color }} />
                    <span className="truncate text-ink-soft">{s.name}</span>
                    <span className={cx("pl-4 text-right tabular-nums", s.slices[active]!.tokens ? "font-medium text-ink" : "text-ink-mute")}>{exact(metric, s.slices[active]!, t)}</span>
                  </Fragment>
                ))}
              </div>
            )}
            <div className="mt-1 flex justify-between gap-6 text-sm">
              <span className="text-ink-soft">{t.usage.total}</span>
              <span className="font-semibold text-ink tabular-nums">{exact(metric, totals[active]!, t)}</span>
            </div>
          </div>
        )}
      </div>
      <div aria-hidden className="relative col-start-2 mt-2 h-4">
        {labelledSlices(count, 8).map((i, k, all) => (
          <span
            key={i}
            className={cx("absolute text-center text-2xs whitespace-nowrap text-ink-mute", i < count - 1 && "-translate-x-1/2", (all.length - k) % 2 === 0 && "@max-lg:hidden")}
            // Wider than its column, the last one stays inside the chart.
            style={i < count - 1 ? { left: `${((i + 0.5) / count) * 100}%` } : { right: 0, minWidth: `${100 / count}%` }}
          >
            {formatSlice(starts[i]!, unit, "short")}
          </span>
        ))}
      </div>
    </div>
  );
}
