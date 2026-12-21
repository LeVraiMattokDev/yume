import type { ReactNode } from "react";
import { StreamingMark, cx } from "@yume/ui";
import type { Baku, BakuCoat } from "@yume/protocol";
import { useT } from "../../i18n/index.ts";
import { moodOf, statusOf, type BakuMood } from "../../lib/baku.ts";
import { isLoopback } from "../../lib/browser-url.ts";
import { isUnheard, useBakus } from "../../state/bakus.ts";
import { useApp } from "../../state/store.ts";
import { COATS } from "./BakuFace.tsx";

/** What a Baku is doing, for its face and the words next to it. */
export function useBakuNow(baku: Baku) {
  const t = useT();
  const thread = useApp((s) => s.threads.find((x) => x.id === baku.threadId));
  const asking = useApp((s) => s.approvals.some((a) => a.threadId === baku.threadId));
  const state = useBakus((d) => d.states[baku.id]);
  const unheard = useBakus((d) => isUnheard(d, baku.id));
  const mood = moodOf(state, thread, asking);
  return { thread, state, unheard, mood, status: statusOf(mood, state, t) };
}

/** Whether Yume's service runs on this computer: only then can a Baku open a window the user sees. */
export const useHere = () => useApp((s) => s.daemon?.mode === "local" && isLoopback(s.target?.url ?? ""));

/** Its state in a few words: warm while it works or waits for the user. */
export function StatusText({ mood, children, className }: { mood: BakuMood; children: ReactNode; className?: string }) {
  return (
    <span className={cx("flex min-w-0 items-center gap-1.5", className)}>
      {mood === "busy" ? (
        <StreamingMark label="" className="scale-75" />
      ) : (
        <span
          aria-hidden
          className={cx("size-2 shrink-0 rounded-full", mood === "asking" || mood === "watching" ? "bg-glow" : mood === "awake" ? "bg-leaf" : "bg-current opacity-35")}
        />
      )}
      <span className="truncate">{children}</span>
    </span>
  );
}

const STARS = [
  [8, 12, 4],
  [21, 27, 3],
  [37, 8, 3],
  [58, 19, 4],
  [74, 7, 3],
  [91, 24, 4],
];

/** The land around its screen, in the same tones. Only the hills stretch with the window. */
export function DreamLand({ coat }: { coat: BakuCoat }) {
  const c = COATS[coat];
  return (
    <div aria-hidden className="absolute inset-0" style={{ backgroundColor: c.shade }}>
      {STARS.map(([x, y, size]) => (
        <span key={x} className="absolute rounded-full opacity-60" style={{ left: `${x}%`, top: `${y}%`, width: size, height: size, backgroundColor: c.light }} />
      ))}
      <svg viewBox="0 0 320 78" preserveAspectRatio="none" className="absolute inset-x-0 bottom-0 h-2/5 w-full">
        <path d="M0 36c40-26 82-30 124-10s86 16 122-4 56-16 74-6v62H0z" fill={c.base} opacity=".6" />
        <path d="M0 58c46-22 96-20 142-8s112 10 178-16v44H0z" fill={c.base} />
      </svg>
    </div>
  );
}

/** The night a Baku sleeps in, in the tones of its coat: stands for its screen while there is no picture of it. */
export function DreamScene({ coat, className }: { coat: BakuCoat; className?: string }) {
  const c = COATS[coat];
  return (
    <svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" aria-hidden="true" className={cx("block size-full", className)}>
      <rect width="320" height="180" fill={c.shade} />
      <circle cx="244" cy="54" r="25" fill={c.mark} opacity=".92" />
      <circle cx="233" cy="47" r="22" fill={c.shade} />
      <g fill={c.light} opacity=".75">
        <circle cx="42" cy="38" r="1.7" />
        <circle cx="88" cy="66" r="1.2" />
        <circle cx="128" cy="28" r="1.5" />
        <circle cx="176" cy="58" r="1.1" />
        <circle cx="288" cy="96" r="1.4" />
        <circle cx="66" cy="102" r="1.1" />
      </g>
      <path d="M0 138c40-26 82-30 124-10s86 16 122-4 56-16 74-6v62H0z" fill={c.base} opacity=".6" />
      <path d="M0 160c46-22 96-20 142-8s112 10 178-16v44H0z" fill={c.base} />
    </svg>
  );
}
