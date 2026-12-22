import type { ReactNode } from "react";
import { StreamingMark, cx } from "@yume/ui";
import type { Baku, BakuCoat } from "@yume/protocol";
import { useT } from "../../i18n/index.ts";
import { moodOf, statusOf, type BakuMood } from "../../lib/baku.ts";
import { isLoopback } from "../../lib/browser-url.ts";
import { skyImage } from "../../lib/themes.ts";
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

/** The painted night of the Dusk sky, its horizon lit in the tones of a coat: behind a Baku's screen, and in place of a picture of it. */
export function DreamSky({ coat }: { coat: BakuCoat }) {
  const { base } = COATS[coat];
  const glow = (percent: number) => `color-mix(in srgb, ${base} ${percent}%, transparent)`;
  return (
    <div
      aria-hidden
      className="absolute inset-0 bg-night bg-cover bg-bottom"
      style={{ backgroundImage: `linear-gradient(to top, ${glow(78)}, ${glow(12)} 90%), url("${skyImage("dusk")}")` }}
    />
  );
}
