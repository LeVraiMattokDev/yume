import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { StreamingMark, cx } from "@yume/ui";
import type { UsagePeriod } from "@yume/protocol";
import { useT } from "../../i18n/index.ts";
import { unknownMethod } from "../../lib/daemon-client.ts";
import type { ShareCardInput } from "../../lib/share-card.ts";
import { PERIODS, type Metric } from "../../lib/usage.ts";
import { attempt, loadUsage, loadUsageReport, openScreen, readJson, useApp, writeJson } from "../../state/store.ts";
import { IconGauge, IconRefresh, IconShare } from "../icons.tsx";
import { Modal, SoftButton } from "../Modal.tsx";
import { Segmented } from "../Segmented.tsx";
import { AgentFilter } from "./AgentFilter.tsx";
import { Limits } from "./Limits.tsx";
import { Overview } from "./Overview.tsx";

const ShareCardModal = lazy(() => import("../ShareCardModal.tsx").then((m) => ({ default: m.ShareCardModal })));

type View = Metric | "limits";
const VIEWS: View[] = ["cost", "tokens", "limits"];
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
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
    };
  }, []);
}

/** A choice of this screen, remembered on this device. */
function useSaved<T>(key: string, read: (saved: unknown) => T): [T, (value: T) => void] {
  const [value, setValue] = useState(() => read(readJson<unknown>(key, null)));
  return [
    value,
    (next) => {
      setValue(next);
      writeJson(key, next);
    },
  ];
}

/** Agents that can be filtered: those in use here, and those the report still knows. */
function useAgents() {
  const providers = useApp((s) => s.providers);
  const usage = useApp((s) => s.usage);
  const report = useApp((s) => s.usageReport);
  const enabled = new Set(providers.filter((p) => p.enabled !== false).map((p) => p.id));
  const ids = new Set([...(usage ?? []).filter((u) => enabled.has(u.providerId) && u.status !== "missing").map((u) => u.providerId), ...(report?.agents ?? []).map((a) => a.providerId)]);
  const agentName = (id: string) => providers.find((p) => p.id === id)?.label ?? id;
  return { agents: [...ids].map((id) => ({ id, name: agentName(id) })), agentName };
}

/**
 * Usage: what Yume counted over a period, in API cost or in tokens, and the limits each CLI
 * reports about its subscription.
 */
export function UsageScreen() {
  const t = useT();
  const busy = useApp((s) => s.usageBusy);
  const period = useApp((s) => s.usagePeriod);
  const report = useApp((s) => s.usageReport);
  const providers = useApp((s) => s.providers);
  const [view, setView] = useSaved<View>("yume.usageView", (saved) => VIEWS.find((v) => v === saved) ?? "cost");
  const [hidden, setHidden] = useSaved<string[]>("yume.usageHidden", (saved) => (Array.isArray(saved) ? saved.filter((id) => typeof id === "string") : []));
  const [shareOpen, setShareOpen] = useState(false);
  const { agents, agentName } = useAgents();
  useAutoRefresh();

  const hasReport = Boolean(report && report.models.some((m) => !hidden.includes(m.providerId)));
  const shareInput = useMemo<ShareCardInput | null>(() => {
    if (!shareOpen || !report || view === "limits") return null;
    const agentNames: Record<string, string> = {};
    for (const p of providers) agentNames[p.id] = p.label;
    for (const a of report.agents) if (!(a.providerId in agentNames)) agentNames[a.providerId] = a.providerId;
    return { kind: "usage", report, hidden, initialMetric: view, agentNames };
  }, [shareOpen, report, view, hidden, providers]);

  return (
    <Modal
      title={t.usage.title}
      onClose={() => openScreen(null)}
      width={1360}
      tall
      actions={
        <>
          <div className="order-last flex basis-full flex-wrap items-center gap-x-3 gap-y-2 lg:order-none lg:basis-auto">
            <div className="mr-auto -ml-2.5 min-w-0 lg:ml-0">
              <AgentFilter agents={agents} hidden={hidden} onChange={setHidden} />
            </div>
            {/* Limits are always current: no period. It sits before the views, which stay in place. */}
            {view !== "limits" && (
              <Segmented<UsagePeriod>
                label={t.usage.period}
                value={period}
                onChange={(p) => void loadUsageReport(p)}
                options={PERIODS.map((id) => ({ id, label: t.usage.periods[id] }))}
                className="max-sm:flex max-sm:w-full max-sm:*:flex-auto max-sm:*:px-1"
              />
            )}
            <Segmented<View> label={t.usage.view} value={view} onChange={setView} options={VIEWS.map((id) => ({ id, label: t.usage.views[id] }))} />
          </div>
          {/* Reserve Share's space so a repeat click still lands on Limits. */}
          {hasReport && (
            <div className={view === "limits" ? "invisible" : undefined}>
              <SoftButton onClick={() => setShareOpen(true)} title={t.share.card}>
                <IconShare width={16} height={16} />
                <span className="sr-only">{t.share.card}</span>
              </SoftButton>
            </div>
          )}
          <SoftButton
            onClick={() => {
              attempt(loadUsage({ refresh: true }));
              void loadUsageReport();
            }}
            disabled={busy.length > 0}
            title={t.common.refresh}
          >
            <IconRefresh width={16} height={16} className={cx(busy.includes("all") && "animate-spin")} />
            <span className="sr-only">{t.common.refresh}</span>
          </SoftButton>
        </>
      }
    >
      {/* Keep the backdrop away from the header when switching to the narrower cards. */}
      {view === "limits" ? (
        <div className="mx-auto max-w-[1044px]">
          <Limits hidden={hidden} />
        </div>
      ) : (
        <Spent metric={view} hidden={hidden} agentName={agentName} onShowAll={() => setHidden([])} />
      )}
      {shareInput && (
        <Suspense fallback={null}>
          <ShareCardModal input={shareInput} onClose={() => setShareOpen(false)} />
        </Suspense>
      )}
    </Modal>
  );
}

function Spent({ metric, hidden, agentName, onShowAll }: { metric: Metric; hidden: string[]; agentName: (id: string) => string; onShowAll: () => void }) {
  const t = useT();
  const report = useApp((s) => s.usageReport);
  const stale = useApp((s) => s.usageReport?.period !== s.usagePeriod);
  const error = useApp((s) => s.usageReportError);

  if (!report && error) {
    // Older than the app: it does not know this report.
    const old = unknownMethod(error);
    return (
      <Message role="alert" title={old ? t.usage.reportOld : t.usage.reportFailed} text={old ? t.usage.reportOldHint : error}>
        <SoftButton onClick={() => void loadUsageReport()}>
          <IconRefresh width={15} height={15} />
          {t.common.retry}
        </SoftButton>
      </Message>
    );
  }
  if (!report) {
    return (
      <div className="grid place-items-center py-24">
        <StreamingMark label={t.common.loading} />
      </div>
    );
  }
  const filtered = report.models.some((m) => hidden.includes(m.providerId));
  // The previous period stays in place, faded, until the new one answers: the page never jumps.
  return (
    <div aria-busy={stale} className={cx("transition-opacity", stale && "opacity-40 delay-150")}>
      {report.models.some((m) => !hidden.includes(m.providerId)) ? (
        <Overview report={report} metric={metric} hidden={hidden} agentName={agentName} />
      ) : (
        <Message title={t.usage.empty} text={filtered ? t.usage.emptyFiltered : t.usage.emptyHint}>
          {filtered && <SoftButton onClick={onShowAll}>{t.usage.allAgents}</SoftButton>}
        </Message>
      )}
    </div>
  );
}

function Message({ title, text, role, children }: { title: string; text: string; role?: "alert"; children?: React.ReactNode }) {
  return (
    <div role={role} className="grid justify-items-center gap-1 py-24 text-center">
      <span
        className={cx("mb-2 grid size-10 place-items-center rounded-full", role === "alert" ? "bg-ember/10 text-ember-ink" : "bg-sky/10 text-sky-ink")}
        aria-hidden
      >
        <IconGauge width={18} height={18} />
      </span>
      <p className="text-base font-medium text-ink">{title}</p>
      <p className="max-w-md text-sm text-ink-mute">{text}</p>
      {children && <div className="mt-3">{children}</div>}
    </div>
  );
}
