import { useEffect, useRef, useState } from "react";
import { cx } from "@yume/ui";
import { BACKGROUND_COMPACT_AT, type Thread } from "@yume/protocol";
import { getLocale, useT } from "../i18n/index.ts";
import { canCompact, contextView, threadContext, type ContextPart } from "../lib/context.ts";
import { formatTokens, formatTps, formatUsd } from "../lib/format.ts";
import { useThreadUsage } from "../lib/use-thread-usage.ts";
import { compactThread, interrupt, updateSettings, useApp } from "../state/store.ts";
import { IconCompact } from "./icons.tsx";
import { Toggle } from "./Modal.tsx";
import { Popover } from "./Popover.tsx";

/** Window event that compacts the thread on screen (the /compact command, the palette). */
export const COMPACT_EVENT = "yume:compact";

/** From here the ring turns ember: the agent is about to compact by itself. */
const FULL = 0.95;
const RADIUS = 6.5;
const LENGTH = 2 * Math.PI * RADIUS;

const PART_COLOR: Record<ContextPart, string> = {
  conversation: "bg-sky-ink",
  tools: "bg-sky-haze",
  system: "bg-ink-mute",
  memory: "bg-leaf",
  skills: "bg-glow",
};

const percentFormatters = new Map<string, Intl.NumberFormat>();
const percent = (n: number) => {
  const locale = getLocale();
  let fmt = percentFormatters.get(locale);
  if (!fmt) {
    fmt = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 });
    percentFormatters.set(locale, fmt);
  }
  return fmt.format(n);
};

/** How full the agent's context is: a ring in the composer, the detail and "Compact now" on click. */
export function ContextGauge({ thread, prefer = "up" }: { thread: Thread; prefer?: "up" | "down" }) {
  const t = useT();
  const provider = useApp((s) => s.providers.find((p) => p.id === thread.providerId));
  const compactable = useApp((s) => canCompact(thread, s.providers));
  const autoCompact = useApp((s) => s.settings?.autoCompact !== false);
  const connected = useApp((s) => s.connection.state === "open");
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const compacting = thread.status === "compacting";
  const context = threadContext(thread);

  const fail = (err: unknown) => setNote({ text: err instanceof Error ? err.message : String(err), error: true });
  // Asked from the composer or the palette, the panel only opens to say why nothing happened.
  const compact = () => {
    setNote(null);
    compactThread(thread.id).then(
      (outcome) => {
        if (outcome !== "nothing") return;
        setNote({ text: t.context.nothing });
        setOpen(true);
      },
      (err: unknown) => {
        fail(err);
        setOpen(true);
      },
    );
  };

  const onRequest = useRef(compact);
  onRequest.current = compact;
  useEffect(() => {
    const listen = () => onRequest.current();
    window.addEventListener(COMPACT_EVENT, listen);
    return () => window.removeEventListener(COMPACT_EVENT, listen);
  }, []);
  useEffect(() => {
    setOpen(false);
    setNote(null);
  }, [thread.id]);

  if (!context) return null;
  const view = contextView(context);
  const { fraction, limit } = view;
  const tone = fraction === null || fraction < BACKGROUND_COMPACT_AT ? "text-sky-ink" : fraction < FULL ? "text-glow" : "text-ember-ink";
  const short = fraction === null ? formatTokens(view.used)! : percent(fraction);
  const title = compacting ? t.context.running : t.context.title(short);

  return (
    <>
      <button
        ref={anchor}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={title}
        title={title}
        className={cx(
          "yume-press flex h-8 min-w-8 shrink-0 items-center justify-center gap-1.5 rounded-chip px-1.5 text-xs transition-colors group-data-[tight~=ring]/bar:hidden hover:bg-cloud-line hover:text-ink",
          open ? "bg-cloud-line text-ink" : "text-ink-mute",
        )}
      >
        <svg viewBox="0 0 18 18" width={18} height={18} fill="none" strokeWidth="2.5" aria-hidden className={cx("shrink-0 -rotate-90", compacting && "animate-spin")}>
          <circle cx="9" cy="9" r={RADIUS} className="stroke-cloud-shade" />
          <circle
            cx="9"
            cy="9"
            r={RADIUS}
            stroke="currentColor"
            strokeLinecap="round"
            strokeDasharray={LENGTH}
            strokeDashoffset={LENGTH * (1 - (compacting ? 0.3 : (fraction ?? 0)))}
            className={cx("transition-[stroke-dashoffset,color] duration-500 ease-drift", compacting ? "text-glow" : tone)}
          />
        </svg>
        {/* During a turn, Steer, Queue and Stop need the room. */}
        {thread.status !== "running" && <span className="group-data-[tight~=gauge]/bar:hidden">{short}</span>}
      </button>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={312} prefer={prefer} align="end" label={t.context.label}>
        <div className="p-4 pb-3">
          <p className="text-xs font-semibold text-ink-mute">{t.context.label}</p>
          <p className="mt-1 flex items-baseline justify-between gap-3">
            <span className="font-display text-2xl text-ink">{short}</span>
            {limit && <span className="text-xs text-ink-mute">{t.context.used(formatTokens(view.used)!, formatTokens(limit)!)}</span>}
          </p>
          {limit && (
            <div className="mt-2 flex h-2 gap-px overflow-hidden rounded-full bg-cloud-line" aria-hidden>
              {view.parts.map((p) => (
                <span
                  key={p.id}
                  className={cx("h-full transition-[width] duration-500 ease-drift", PART_COLOR[p.id])}
                  style={{ width: `${(p.tokens / Math.max(limit, view.used)) * 100}%` }}
                />
              ))}
            </div>
          )}
          {view.parts.length > 1 && (
            <dl className="mt-3 space-y-1 text-xs">
              {view.parts.map((p) => (
                <div key={p.id} className="flex items-center gap-2">
                  <span className={cx("size-2 shrink-0 rounded-full", PART_COLOR[p.id])} aria-hidden />
                  <dt className="flex-1 text-ink-soft">{t.context.parts[p.id]}</dt>
                  <dd className="text-ink-mute">{formatTokens(p.tokens)}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        <Totals threadId={thread.id} />
        <div className="space-y-3 border-t border-cloud-line p-4 pt-3">
          {compactable ? (
            <>
              <div className="flex items-center gap-3">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm text-ink">{t.context.auto}</span>
                  <span className="block text-xs text-ink-mute">{t.context.autoHint(percent(BACKGROUND_COMPACT_AT))}</span>
                </span>
                <Toggle checked={autoCompact} onChange={(on) => void updateSettings({ autoCompact: on }).catch(fail)} label={t.context.auto} />
              </div>
              <button
                type="button"
                onClick={() => (compacting ? void interrupt().catch(fail) : compact())}
                disabled={!connected || thread.status === "running"}
                title={thread.status === "running" ? t.context.afterReply : undefined}
                className="yume-press flex h-9 w-full items-center justify-center gap-2 rounded-chip bg-cloud-line text-sm font-medium text-ink transition-colors hover:bg-cloud-shade disabled:opacity-60"
              >
                {compacting ? (
                  t.common.cancel
                ) : (
                  <>
                    <IconCompact width={16} height={16} />
                    {t.context.now}
                  </>
                )}
              </button>
            </>
          ) : (
            <p className="text-xs text-ink-mute">{t.context.selfManaged(provider?.label ?? thread.providerId)}</p>
          )}
          {note && (
            <p role={note.error ? "alert" : "status"} className={cx("text-xs break-words", note.error ? "text-ember-ink" : "text-ink-mute")}>
              {note.text}
            </p>
          )}
        </div>
      </Popover>
    </>
  );
}

/** What the whole thread took, as opposed to what its agent holds in mind now. */
function Totals({ threadId }: { threadId: string }) {
  const t = useT();
  const usage = useThreadUsage(threadId);
  if (!usage?.turns) return null;
  return (
    <div className="border-t border-cloud-line px-4 py-3 text-xs text-ink-mute">
      <p className="text-ink-soft">{t.thread.totalTitle(usage.turns)}</p>
      <p>{t.thread.totalTokens(formatTokens(usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens)!, formatTokens(usage.outputTokens)!)}</p>
      {usage.lastTurnTps != null && <p>{t.thread.averageTps}{t.common.colon}{formatTps(usage.lastTurnTps)}</p>}
      {usage.costUsd !== null && <p>{t.thread.totalCost(formatUsd(usage.costUsd))}</p>}
    </div>
  );
}

/** Above the composer while the agent compacts: writing stays possible, the message goes right after. */
export function CompactionStrip({ provider }: { provider: string }) {
  const t = useT();
  return (
    <div
      role="status"
      className="yume-enter yume-loading-bar relative mb-2 flex items-center gap-2.5 rounded-control bg-cloud-warm px-3.5 py-2 text-sm ring-1 ring-cloud-shade/60 after:top-auto after:h-0.5"
    >
      <IconCompact width={16} height={16} className="shrink-0 text-ink-mute" />
      <p className="min-w-0 flex-1 text-ink-soft">
        {t.context.strip(provider)} <span className="text-ink-mute">{t.context.stripHint}</span>
      </p>
      <button type="button" onClick={() => void interrupt().catch(() => {})} className="shrink-0 rounded-chip px-2 py-1 text-xs font-medium text-ink-soft hover:bg-cloud-line hover:text-ink">
        {t.common.cancel}
      </button>
    </div>
  );
}
