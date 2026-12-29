import { useEffect, useState } from "react";
import { formatTps } from "../lib/format.ts";
import { useT } from "../i18n/index.ts";
import { StreamRate } from "../lib/stream-rate.ts";
import { useThreadUsage } from "../lib/use-thread-usage.ts";
import { onDaemonEvent } from "../state/store.ts";

export function LiveTps({ threadId }: { threadId: string }) {
  const t = useT();
  const [rate, setRate] = useState<number | null>(null);
  useEffect(() => {
    const stream = new StreamRate();
    const unsubscribe = onDaemonEvent((e) => {
      if (!("threadId" in e) || e.threadId !== threadId) return;
      if (e.type === "message.delta") stream.add(e.text, performance.now());
      if (e.type === "turn.started" || (e.type === "message.part" && e.part.kind === "tool")) {
        stream.reset();
        setRate(null);
      }
    });
    const timer = window.setInterval(() => setRate(stream.read(performance.now())), 250);
    return () => {
      unsubscribe();
      window.clearInterval(timer);
    };
  }, [threadId]);

  if (rate === null) return null;
  return <span className="shrink-0 tabular-nums" title={t.thread.liveTps}>≈{formatTps(rate)}</span>;
}

/** Providers without a context gauge have no usage popover. */
export function LastTurnTps({ threadId }: { threadId: string }) {
  const t = useT();
  const rate = useThreadUsage(threadId)?.lastTurnTps;
  if (rate == null) return null;
  return <span className="shrink-0 tabular-nums" title={t.thread.averageTps}>Ø {formatTps(rate)}</span>;
}
