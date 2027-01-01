import { cx } from "@yume/ui";
import type { AgentState } from "../lib/sidebar.ts";
import { IconArchive, IconCheck, IconClose, IconHand } from "./icons.tsx";

const DISC = {
  waiting: { Icon: IconHand, look: "bg-glow text-night-deep" },
  failed: { Icon: IconClose, look: "bg-ember text-white" },
  done: { Icon: IconCheck, look: "bg-white/16 text-white/90" },
  archived: { Icon: IconArchive, look: "text-white/70" },
};

/** Live state of a sub-agent. Each one has its own shape, not only its color. The row says it in words. */
export function SubagentMark({ state }: { state: AgentState }) {
  if (state === "running") {
    return (
      <span aria-hidden className="relative grid size-4 shrink-0 place-items-center">
        <span className="absolute inset-0 animate-pulse rounded-full bg-glow/40" />
        <span className="relative size-2 rounded-full bg-glow" />
      </span>
    );
  }
  const { Icon, look } = DISC[state];
  return (
    <span aria-hidden className={cx("grid size-4 shrink-0 place-items-center rounded-full", look)}>
      <Icon width={12} height={12} strokeWidth={state === "waiting" ? 1.6 : 2.2} />
    </span>
  );
}
