import { useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ProviderUsage, QuotaWindow, UsagePeriod, UsageReport } from "@yume/protocol";
import { formatCount, formatShare } from "@yume/desktop/src/lib/format.ts";
import { moment } from "@yume/desktop/src/lib/requests.ts";
import { amountIn, PERIODS, quotaPace, summarize, totalTokens, type Amount, type Metric, type UsageSummary } from "@yume/desktop/src/lib/usage.ts";
import { locale, t } from "../src/i18n/index.ts";
import { ageOf } from "../src/lib/format.ts";
import { readJson, writeJson } from "../src/lib/storage.ts";
import { amountText, leftOf, limitsShown, outdated, tokensText } from "../src/lib/usage.ts";
import { useApp } from "../src/state/store.ts";
import { useUsage } from "../src/state/usage.ts";
import { AgentMark } from "../src/ui/AgentMark.tsx";
import { Button, Card, Empty, ErrorNote, Header, IconButton, Segmented, Text } from "../src/ui/kit.tsx";
import { alpha, agentColors, RADIUS } from "../src/ui/palette.ts";
import { useColors, useLook } from "../src/ui/theme.tsx";
import { UsageChart } from "../src/ui/UsageChart.tsx";

type Tab = Metric | "limits";
const TABS: Tab[] = ["cost", "tokens", "limits"];
/** Past this, a card says how old its figures are. */
const OLD_MS = 5 * 60_000;

/** A choice of this screen, kept on this phone. */
function useSaved<T extends string>(key: string, among: T[], first: T): [T, (value: T) => void] {
  const [value, setValue] = useState(first);
  useEffect(() => {
    void readJson<unknown>(key, null).then((saved) => setValue((now) => among.find((one) => one === saved) ?? now));
  }, [key, among]);
  return [
    value,
    (next) => {
      setValue(next);
      writeJson(key, next);
    },
  ];
}

/** What Yume counted on the computer, in API cost or in tokens, and the limits each agent reports. */
export default function Usage() {
  const c = useColors();
  const { bottom } = useSafeAreaInsets();
  const [tab, setTab] = useSaved<Tab>("usageTab", TABS, "cost");
  const [period, setPeriod] = useSaved<UsagePeriod>("usagePeriod", PERIODS, "30d");
  const usage = useUsage(period);
  const connection = useApp((s) => s.connection.state);
  const { connected, spent, limits, busy, refresh } = usage;
  const shown = tab === "limits" ? limits : spent.report;

  return (
    <View style={{ flex: 1 }}>
      <Header
        title={t.usage.title}
        right={busy.includes("all") ? <ActivityIndicator color={c.inkMute} style={{ width: 44, height: 44 }} /> : <IconButton icon="refresh" label={t.common.refresh} disabled={!connected || busy.length > 0} onPress={() => void refresh()} />}
      />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: bottom + 32, gap: 20 }}>
        <View style={{ gap: 8 }}>
          <Segmented label={t.usage.view} value={tab} onChange={setTab} options={TABS.map((id) => ({ id, label: t.usage.views[id] }))} />
          {/* Limits are always current: no period. */}
          {tab !== "limits" && <Segmented label={t.usage.period} value={period} onChange={setPeriod} options={PERIODS.map((id) => ({ id, label: t.usage.periods[id] }))} />}
        </View>
        {!connected && shown && connection !== "open" && connection !== "paused" && (
          <Text size="xs" tone="inkMute" style={{ textAlign: "center" }}>
            {t.mobile.status[connection]}
          </Text>
        )}
        {tab === "limits" ? <Limits {...usage} /> : <Spent metric={tab} {...usage} />}
      </ScrollView>
    </View>
  );
}

type Loaded = ReturnType<typeof useUsage>;

/** Nothing to show yet: it is coming, or the computer is out of reach. */
function Waiting() {
  const c = useColors();
  const state = useApp((s) => s.connection.state);
  if (state === "waiting" || state === "refused" || state === "incompatible") return <Empty icon="screen" title={t.mobile.status[state]} />;
  return <ActivityIndicator color={c.inkMute} style={{ paddingVertical: 64 }} accessibilityLabel={t.common.loading} />;
}

function Spent({ metric, spent: { report, fading, error }, loadReport }: Loaded & { metric: Metric }) {
  if (!report && error !== null) {
    // Yume on the computer is older than the app: it does not know this report.
    const old = /unknown method/i.test(error);
    return (
      <Empty icon="alert" title={old ? t.usage.reportOld : t.usage.reportFailed} hint={old ? t.usage.reportOldHint : error}>
        <Button label={t.common.retry} icon="refresh" onPress={() => void loadReport()} />
      </Empty>
    );
  }
  if (!report) return <Waiting />;
  // The period before stays in place, faded, until the new one answers.
  return (
    <View style={{ gap: 20, opacity: fading ? 0.4 : 1 }} accessibilityState={{ busy: fading }}>
      {error !== null && <ErrorNote text={error} onRetry={() => void loadReport()} />}
      {report.models.length ? <Overview report={report} metric={metric} /> : <Empty icon="gauge" title={t.usage.empty} hint={t.usage.emptyHint} />}
    </View>
  );
}

function Overview({ report, metric }: { report: UsageReport; metric: Metric }) {
  const providers = useApp((s) => s.providers);
  const agentName = (id: string) => providers.find((p) => p.id === id)?.label ?? id;
  const summary = summarize(report, []);
  const whole = amountIn(metric, summary);
  const most = <T extends Amount>(list: T[]) => [...list].sort((a, b) => amountIn(metric, b) - amountIn(metric, a) || b.tokens - a.tokens);
  const shareOf = (amount: Amount) => (whole ? amountIn(metric, amount) / whole : 0);
  const requests = (n: number) => t.usage.turns(formatCount(n), n);
  const models = summary.models.map((m) => ({ ...m, tokens: totalTokens(m) }));
  return (
    <>
      <Headline summary={summary} metric={metric} pricesAsOf={report.pricesAsOf} />
      <Card>
        <View style={{ padding: 16 }}>
          <UsageChart key={`${report.period} ${report.unit}`} report={report} summary={summary} metric={metric} agentName={agentName} />
        </View>
      </Card>
      <Card title={t.usage.agents}>
        {most(summary.agents).map((a) => (
          <Line key={a.id} agent={a.id} name={agentName(a.id)} hint={requests(a.turns)} amount={amountText(metric, a)} share={shareOf(a)} />
        ))}
      </Card>
      <Card title={t.usage.by.model}>
        {most(models).map((m) => (
          <Line key={`${m.providerId}/${m.model ?? ""}`} agent={m.providerId} name={m.label || t.usage.unknownModel} hint={requests(m.turns)} amount={amountText(metric, m)} share={shareOf(m)} />
        ))}
      </Card>
      <Totals summary={summary} />
    </>
  );
}

function Headline({ summary, metric, pricesAsOf }: { summary: UsageSummary; metric: Metric; pricesAsOf: string }) {
  const date = new Date(`${pricesAsOf}T12:00:00Z`).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
  const unpriced = [...new Set(summary.unpriced.map((m) => m.label || t.usage.unknownModel))];
  const notes = metric === "tokens" ? [t.usage.allTokens] : summary.source ? [t.usage.sources[summary.source](date), ...(unpriced.length ? [t.usage.notCounted(unpriced.join(", "))] : [])] : [t.usage.noPrice];
  return (
    <View style={{ paddingHorizontal: 4, gap: 2 }}>
      <Text size="2xl" font="display" adjustsFontSizeToFit numberOfLines={1}>
        {metric === "cost" && summary.costUsd === null ? "-" : amountText(metric, summary)}
      </Text>
      <Text size="sm" font="medium" tone="inkSoft">
        {t.usage.turns(formatCount(summary.turns), summary.turns)}
      </Text>
      {notes.map((note) => (
        <Text key={note} size="xs" tone="inkMute">
          {note}
        </Text>
      ))}
    </View>
  );
}

/** What an agent or a model spent, and its part of the whole. */
function Line({ agent, name, hint, amount, share }: { agent: string; name: string; hint: string; amount: string | null; share: number }) {
  const { sky, c } = useLook();
  return (
    <View accessible style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 10 }}>
      <AgentMark id={agent} size={24} />
      <View style={{ flex: 1, gap: 3 }}>
        <Pair left={<Text size="sm" font="medium" numberOfLines={1}>{name}</Text>} right={amount !== null && <Text size="sm" font="bold">{amount}</Text>} />
        <View style={{ height: 4, borderRadius: 2, backgroundColor: c.cloudLine }}>
          {share > 0 && <View style={{ height: 4, minWidth: 4, width: `${share * 100}%`, borderRadius: 2, backgroundColor: agentColors(sky)[agent] ?? c.inkMute }} />}
        </View>
        <Pair left={<Text size="xs" tone="inkMute">{hint}</Text>} right={<Text size="xs" tone="inkMute">{amount === null ? t.usage.noPrice : formatShare(share)}</Text>} />
      </View>
    </View>
  );
}

const Pair = ({ left, right }: { left: ReactNode; right: ReactNode }) => (
  <View style={{ flexDirection: "row", alignItems: "baseline", gap: 12 }}>
    <View style={{ flex: 1 }}>{left}</View>
    {right}
  </View>
);

function Totals({ summary: s }: { summary: UsageSummary }) {
  const figures: [string, string, string?][] = [
    [t.usage.totals.processed, tokensText(s.tokens)],
    [t.usage.totals.cached, tokensText(s.cacheReadTokens)],
    [t.usage.totals.fresh, tokensText(s.inputTokens + s.cacheWriteTokens), s.cacheWriteTokens > 0 ? t.usage.totals.written(tokensText(s.cacheWriteTokens)) : undefined],
    [t.usage.totals.output, tokensText(s.outputTokens)],
    // Little read back from the cache can cost more than it saved: nothing saved, then.
    [t.usage.totals.saved, s.savedUsd === null ? "-" : amountText("cost", { tokens: 0, costUsd: Math.max(0, s.savedUsd) })!, s.savedUsd === null ? t.usage.noPrice : t.usage.totals.savedHint],
  ];
  return (
    <Card title={t.usage.totals.title}>
      {figures.map(([label, value, note]) => (
        <View key={label} accessible style={{ paddingHorizontal: 16, paddingVertical: 10 }}>
          <Pair left={<Text size="sm" tone="inkSoft">{label}</Text>} right={<Text size="sm" font="bold">{value}</Text>} />
          {note && (
            <Text size="xs" tone="inkMute">
              {note}
            </Text>
          )}
        </View>
      ))}
    </Card>
  );
}

function Limits({ connected, limits, limitsError, busy, refresh }: Loaded) {
  const providers = useApp((s) => s.providers);
  if (!limits) return limitsError ? <ErrorNote text={limitsError} onRetry={() => void refresh()} /> : <Waiting />;
  const shown = limitsShown(limits, providers);
  return (
    <>
      {limitsError && <ErrorNote text={limitsError} onRetry={() => void refresh()} />}
      {shown.length ? shown.map((u) => <LimitCard key={u.providerId} usage={u} busy={busy.includes(u.providerId)} disabled={!connected || busy.length > 0} onCheck={() => void refresh(u.providerId)} />) : <Empty icon="gauge" title={t.usage.noAgents} />}
    </>
  );
}

/** What one agent really reports about its subscription. */
function LimitCard({ usage, busy, disabled, onCheck }: { usage: ProviderUsage; busy: boolean; disabled: boolean; onCheck: () => void }) {
  const c = useColors();
  const { quota } = usage;
  const now = Date.now();
  const failed = outdated(usage);
  const week = usage.local.last7d;
  const tokens = totalTokens(week);
  const details = [quota?.plan && quota.plan[0]!.toUpperCase() + quota.plan.slice(1), quota && (failed || now - quota.checkedAt > OLD_MS) && ageOf(quota.checkedAt, now, t)].filter(Boolean).join(" · ");
  return (
    <Card>
      <View style={{ padding: 16, gap: 16 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 }}>
          <AgentMark id={usage.providerId} size={26} />
          <View style={{ flex: 1 }}>
            <Text font="bold" numberOfLines={1}>
              {usage.label}
            </Text>
            {details !== "" && (
              <Text size="xs" tone="inkMute">
                {details}
              </Text>
            )}
          </View>
          {(usage.refresh === "request" || usage.refresh === "slow") && (
            <Button label={busy ? t.usage.checking : t.usage.check} disabled={disabled} onPress={onCheck} accessibilityHint={usage.refresh === "request" ? t.usage.checkHint : undefined} />
          )}
        </View>
        {failed && <ErrorNote text={`${t.usage.failed}${t.common.colon}${failed}`} />}
        {quota?.groups.length ? (
          quota.groups.map((group, i) => (
            <View key={group.name ?? i} style={{ gap: 14 }}>
              {group.name && (
                <Text size="xs" font="medium" tone="inkSoft">
                  {group.name}
                </Text>
              )}
              {group.windows.map((w, j) => (
                <Window key={`${w.kind}-${j}`} window={w} now={now} />
              ))}
            </View>
          ))
        ) : (
          <Text size="sm" tone="inkSoft">
            {usage.status === "pending" ? (usage.refresh === "free" ? t.usage.checking : t.usage.afterTurn) : usage.error ? t.usage.failed : t.usage.unavailable}
          </Text>
        )}
        {usage.refresh === "request" && (
          <Text size="xs" tone="inkMute">
            {`${t.usage.check}${t.common.colon}${t.usage.checkHint}`}
          </Text>
        )}
        <Text size="xs" tone="inkMute" style={{ borderTopWidth: 1, borderTopColor: c.cloudLine, paddingTop: 12 }}>
          {`${t.usage.local}${t.common.colon}${week.turns ? t.usage.localWeek(t.usage.turns(formatCount(week.turns), week.turns), tokensText(tokens), tokens) : t.usage.none}`}
        </Text>
      </View>
    </Card>
  );
}

/** One window: what is left, as a bar, with a mark where an even use would be, and when it resets. */
function Window({ window: w, now }: { window: QuotaWindow; now: number }) {
  const c = useColors();
  const left = leftOf(w, now);
  const pace = left === null ? null : quotaPace(w, now);
  const paceText = pace && (pace.margin > 0 ? t.usage.underPace(pace.margin) : pace.margin < 0 ? t.usage.overPace(-pace.margin) : t.usage.onPace);
  const at = w.resetsAt && moment(w.resetsAt, locale, now);
  return (
    <View accessible style={{ gap: 8 }}>
      <Pair
        left={
          <Text size="sm" tone="inkSoft">
            {w.scope ? (w.scope.name ?? t.usage.oneModel) : t.usage.windows[w.kind]}
          </Text>
        }
        right={left !== null && <Text size="sm" font="bold">{t.usage.left(left)}</Text>}
      />
      <View style={{ height: 12, borderRadius: RADIUS.full, backgroundColor: left === null ? alpha(c.sky, 0.4) : c.cloudLine }}>
        {left !== null && left > 0 && <View style={{ height: 12, width: `${Math.min(100, left)}%`, borderRadius: RADIUS.full, backgroundColor: left <= 15 ? c.ember : c.sky }} />}
        {pace && <View style={{ position: "absolute", top: -3, bottom: -3, left: `${pace.expected * 100}%`, width: 6, marginLeft: -3, borderRadius: 3, borderWidth: 2, borderColor: c.cloudWarm, backgroundColor: c.ink }} />}
      </View>
      {at && (
        <Pair
          left={
            <Text size="xs" tone={pace && pace.margin < 0 ? "emberInk" : "inkSoft"}>
              {paceText ?? ""}
            </Text>
          }
          right={
            <Text size="xs" tone="inkMute">
              {left === null ? t.usage.wasReset(at) : t.usage.resets(at)}
            </Text>
          }
        />
      )}
    </View>
  );
}
