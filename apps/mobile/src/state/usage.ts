import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import type { ProviderUsage, UsagePeriod, UsageReport } from "@yume/protocol";
import { reportShown, type ReportFailure } from "../lib/usage.ts";
import { call, errorText, isOffline, useApp } from "./store.ts";

/** While the screen is open: the daemon reuses free reads for 60 s. */
const REFRESH_MS = 30_000;
/** An agent may have to start to tell its limits. */
const READ_MS = 90_000;

const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** What the computer counted, and what its agents say of their limits, reread while the screen is in front. */
export function useUsage(period: UsagePeriod) {
  const connected = useApp((s) => s.connection.state === "open");
  const [report, setReport] = useState<UsageReport | null>(null);
  const [failure, setFailure] = useState<ReportFailure | null>(null);
  const [limits, setLimits] = useState<ProviderUsage[] | null>(null);
  const [limitsError, setLimitsError] = useState<string | null>(null);
  /** Agents asked by hand, "all" for the button of the screen. */
  const [busy, setBusy] = useState<string[]>([]);
  // Answers can cross: only the one to the latest question counts.
  const reportAsked = useRef(0);
  const limitsAsked = useRef(0);

  const loadReport = useCallback(async () => {
    const asked = ++reportAsked.current;
    try {
      const next = await call("usage.report", { period, timeZone: timeZone() });
      if (asked !== reportAsked.current) return;
      setReport(next);
      setFailure(null);
    } catch (error) {
      if (asked === reportAsked.current && !isOffline(error)) setFailure({ period, text: errorText(error) });
    }
  }, [period]);

  const loadLimits = useCallback(async (ask: { stored?: boolean; refresh?: boolean; providerId?: string } = {}) => {
    const asked = ++limitsAsked.current;
    try {
      const next = await call("usage.list", { ...ask, timeZone: timeZone() }, READ_MS);
      if (asked !== limitsAsked.current) return;
      setLimits(next);
      setLimitsError(null);
    } catch (error) {
      if (asked === limitsAsked.current && !isOffline(error)) setLimitsError(errorText(error));
    }
  }, []);

  /** `providerId` alone may cost a small request: only from its own button. */
  const refresh = async (providerId?: string) => {
    const who = providerId ?? "all";
    setBusy((now) => [...now, who]);
    await Promise.all([loadLimits({ refresh: true, providerId }), providerId ? undefined : loadReport()]);
    setBusy((now) => now.filter((id) => id !== who));
  };

  // A check by hand is not overtaken by the timer.
  const checking = useRef(false);
  useEffect(() => {
    checking.current = busy.length > 0;
  }, [busy]);

  useFocusEffect(
    useCallback(() => {
      if (!connected) return;
      // What is known already comes first: an agent can take seconds to answer.
      void loadLimits({ stored: true }).then(() => loadLimits());
      const timer = setInterval(() => {
        if (AppState.currentState === "active" && !checking.current) void loadLimits();
      }, REFRESH_MS);
      return () => clearInterval(timer);
    }, [connected, loadLimits]),
  );
  useFocusEffect(
    useCallback(() => {
      if (!connected) return;
      void loadReport();
      const timer = setInterval(() => AppState.currentState === "active" && void loadReport(), REFRESH_MS);
      return () => clearInterval(timer);
    }, [connected, loadReport]),
  );

  return { connected, spent: reportShown(period, report, failure, connected), limits, limitsError, busy, refresh, loadReport };
}
