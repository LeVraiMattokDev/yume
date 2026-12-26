import { Fragment, useRef, useState, type ReactNode } from "react";
import { cx } from "@yume/ui";
import type { ModelUsage, UsageReport } from "@yume/protocol";
import { useT } from "../../i18n/index.ts";
import { formatPrice, formatShare, formatSlice, formatTokens, formatUsd } from "../../lib/format.ts";
import { addAmounts, agentColor, amountIn, flexShare, sliceAmounts, totalTokens, type Amount, type Metric, type UsageSummary } from "../../lib/usage.ts";
import { useSize } from "../ApprovalCards.tsx";
import { IconArrowDown, IconChevron } from "../icons.tsx";
import { Segmented } from "../Segmented.tsx";
import { AgentMark } from "../AgentMark.tsx";
import { UsageChart } from "./UsageChart.tsx";

/** Narrower than this, the rank and the share leave their room to the names. */
const EVERY_COLUMN = 512;

type Column = "name" | Metric;

interface Row extends Amount {
  key: string;
  /** Start of a slice, which orders the first column; models go by name. */
  at?: number;
  bar: { color: string; value: number }[];
  model?: ModelUsage;
  label: string;
}

/** The period by model, or slice by slice. The figure on show orders the models, the date orders the slices. */
export function Breakdown({ report, summary, metric, agentName }: { report: UsageReport; summary: UsageSummary; metric: Metric; agentName: (id: string) => string }) {
  const t = useT();
  const [by, setBy] = useState<"model" | "time">("model");
  const [sort, setSort] = useState<{ column: Column; up: boolean } | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const area = useRef<HTMLElement>(null);
  const narrow = useSize(area).width < EVERY_COLUMN;

  const rows = by === "model" ? modelRows(summary, metric) : sliceRows(report, summary, metric);
  const { column, up } = sort ?? { column: by === "model" ? metric : "name", up: false };
  const compare = (a: Row, b: Row) => {
    if (column !== "name") return amountIn(column, a) - amountIn(column, b) || a.tokens - b.tokens;
    return a.at !== undefined && b.at !== undefined ? a.at - b.at : a.label.localeCompare(b.label);
  };
  rows.sort((a, b) => (up ? compare(a, b) : compare(b, a)));
  const whole = amountIn(metric, summary);
  const widest = Math.max(...rows.map((r) => amountIn(metric, r)));

  const header = (id: Column, label: string, className?: string) => (
    <th scope="col" aria-sort={column === id ? (up ? "ascending" : "descending") : undefined} className={cx("py-2 font-medium", className)}>
      <button
        type="button"
        onClick={() => setSort({ column: id, up: column === id ? !up : id === "name" })}
        className={cx("inline-flex items-center gap-1 rounded-icon align-top hover:text-ink", id !== "name" && "flex-row-reverse", column === id && "text-ink-soft")}
      >
        {label}
        <IconArrowDown width={12} height={12} className={cx("transition-transform", column !== id && "invisible", up && "rotate-180")} />
      </button>
    </th>
  );

  return (
    <section ref={area}>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-ink">{t.usage.breakdown}</h2>
        <Segmented<"model" | "time">
          label={t.usage.breakdown}
          value={by}
          onChange={(next) => {
            setBy(next);
            setSort(null);
          }}
          options={[
            { id: "model", label: t.usage.by.model },
            { id: "time", label: t.usage.by[report.unit] },
          ]}
        />
      </div>
      <table className="w-full table-fixed text-sm tabular-nums">
        <thead>
          <tr className="border-b border-cloud-line text-left text-xs text-ink-mute">
            {!narrow && (
              <th scope="col" className="w-9 py-2 font-medium">
                <span className="sr-only">{t.usage.cols.rank}</span>
                <span aria-hidden>#</span>
              </th>
            )}
            {header("name", by === "model" ? t.usage.by.model : t.usage.by[report.unit])}
            {header("cost", t.usage.views.cost, cx("text-right", narrow ? "w-20" : "w-28"))}
            {!narrow && (
              <th scope="col" className="w-20 py-2 text-right font-medium">
                {t.usage.cols.share}
              </th>
            )}
            {header("tokens", t.usage.views.tokens, cx("text-right", narrow ? "w-16" : "w-24"))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const open = opened === row.key;
            const value = amountIn(metric, row);
            return (
              <Fragment key={row.key}>
                <tr className={cx("relative border-b border-cloud-line/70", row.model && "hover:bg-cloud-line/50 has-focus-visible:bg-cloud-line/50", open && "border-transparent")}>
                  {!narrow && <td className="py-2.5 align-top text-xs leading-5 text-ink-mute">{i + 1}</td>}
                  <td className="py-2.5 pr-4 align-top">
                    {row.model ? (
                      <ModelName row={row} open={open} agent={agentName(row.model.providerId)} onToggle={() => setOpened(open ? null : row.key)} />
                    ) : (
                      <span className="block truncate font-medium text-ink">{row.label}</span>
                    )}
                    <Bar parts={row.bar} value={value} widest={widest} />
                  </td>
                  <td className="py-2.5 text-right align-top font-medium text-ink">
                    {row.costUsd === null && row.tokens > 0 ? <span className="text-xs font-normal text-ink-mute">{t.usage.noPrice}</span> : formatUsd(row.costUsd ?? 0)}
                  </td>
                  {!narrow && <td className="py-2.5 text-right align-top text-ink-soft">{formatShare(whole ? value / whole : 0)}</td>}
                  <td className="py-2.5 text-right align-top text-ink-soft">{formatTokens(row.tokens)}</td>
                </tr>
                {open && row.model && (
                  <tr className="border-b border-cloud-line/70">
                    {!narrow && <td />}
                    <td colSpan={narrow ? 3 : 4} className="pt-4 pb-8">
                      <ModelDetail model={row.model} report={report} metric={metric} agent={agentName(row.model.providerId)} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function modelRows(summary: UsageSummary, metric: Metric): Row[] {
  return summary.models.map((m) => {
    const amount = { tokens: totalTokens(m), costUsd: m.costUsd };
    return { key: `${m.providerId}/${m.model ?? ""}`, label: m.label, model: m, ...amount, bar: [{ color: agentColor(m.providerId), value: amountIn(metric, amount) }] };
  });
}

/** Slices without usage are left to the chart. */
function sliceRows(report: UsageReport, summary: UsageSummary, metric: Metric): Row[] {
  return report.starts
    .map((start, i) => ({
      key: String(start),
      at: start,
      label: formatSlice(start, report.unit, "full"),
      ...addAmounts(summary.agents.map((a) => a.slices[i]!)),
      bar: summary.agents.map((a) => ({ color: agentColor(a.id), value: amountIn(metric, a.slices[i]!) })),
    }))
    .filter((row) => row.tokens > 0);
}

/** The whole row opens the model, through its name. */
function ModelName({ row, open, agent, onToggle }: { row: Row; open: boolean; agent: string; onToggle: () => void }) {
  const t = useT();
  return (
    <button type="button" aria-expanded={open} onClick={onToggle} title={row.model!.model ?? undefined} className="flex w-full items-center gap-2 text-left outline-offset-4 after:absolute after:inset-0">
      <AgentMark id={row.model!.providerId} size={20} />
      <span className="font-medium text-ink @lg:truncate">{row.label || t.usage.unknownModel}</span>
      <span className="hidden truncate text-xs text-ink-mute @lg:block">{agent}</span>
      <IconChevron width={12} height={12} className={cx("shrink-0 text-ink-mute transition-transform", open && "rotate-180")} />
    </button>
  );
}

function Bar({ parts, value, widest }: { parts: Row["bar"]; value: number; widest: number }) {
  return (
    <div aria-hidden className="mt-2 h-1 max-w-md">
      {value > 0 && (
        <div className="flex h-full min-w-1 gap-px overflow-hidden rounded-full" style={{ width: `${(value / widest) * 100}%` }}>
          {parts.map((p, i) => p.value > 0 && <span key={i} className="basis-0" style={{ flexGrow: flexShare(p.value, value), background: p.color }} />)}
        </div>
      )}
    </div>
  );
}

/** One model over the period: its tokens by kind with their list price, and its own curve. */
function ModelDetail({ model: m, report, metric, agent }: { model: ModelUsage; report: UsageReport; metric: Metric; agent: string }) {
  const t = useT();
  const price = (usd: number | undefined): ReactNode => (usd === undefined ? "-" : formatPrice(usd));
  const kinds: [string, number, number | undefined][] = [
    [t.usage.kinds.input, m.inputTokens, m.price?.input],
    [t.usage.kinds.cacheRead, m.cacheReadTokens, m.price?.cacheRead],
    [t.usage.kinds.cacheWrite, m.cacheWriteTokens, m.price?.cacheWrite],
    [t.usage.kinds.output, m.outputTokens, m.price?.output],
  ];
  const source = m.source && (m.source === "prices" ? t.usage.fromPrices : m.source === "agent" ? t.usage.fromAgent(agent) : t.usage.fromBoth(agent));
  return (
    <div className="grid gap-x-10 gap-y-6 @3xl:grid-cols-[19rem_minmax(0,1fr)]">
      <div>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs text-ink-mute">
              <th scope="col" className="pb-1 text-left font-medium">
                {t.usage.turns(String(m.turns), m.turns)}
              </th>
              <th scope="col" className="pb-1 text-right font-medium">
                {t.usage.views.tokens}
              </th>
              <th scope="col" className="pb-1 pl-4 text-right font-medium">
                {t.usage.perMillion}
              </th>
            </tr>
          </thead>
          <tbody>
            {kinds.map(([label, tokens, usd]) => (
              <tr key={label}>
                <th scope="row" className="py-1 text-left font-normal text-ink-soft">
                  {label}
                </th>
                <td className="py-1 text-right text-ink">{formatTokens(tokens)}</td>
                <td className="py-1 text-right text-ink-soft">{price(usd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-ink-mute [text-wrap:pretty]">
          {source ?? t.usage.noPrice}
          {source && !m.complete && `. ${t.usage.partial}`}
        </p>
      </div>
      <UsageChart
        report={report}
        series={[{ id: m.providerId, name: m.label, color: agentColor(m.providerId), slices: sliceAmounts(report.starts.length, [m]) }]}
        metric={metric}
        minHeight={150}
      />
    </div>
  );
}
