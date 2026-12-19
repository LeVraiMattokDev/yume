import { cx } from "@yume/ui";
import type { Thread } from "@yume/protocol";
import { useT } from "../i18n/index.ts";

type SubagentState = "running" | "failed" | "done" | "archived";
export const subagentState = (x: Thread): SubagentState =>
  x.status === "running" ? "running" : x.status === "error" ? "failed" : x.archivedAt ? "archived" : "done";

/** Live state of a sub-agent: a dot, warm while it works. */
export function SubagentDot({ thread, className }: { thread: Thread; className?: string }) {
  const t = useT();
  const state = subagentState(thread);
  return (
    <span
      role="img"
      aria-label={t.subagents.state[state]}
      title={t.subagents.state[state]}
      className={cx(
        "block size-2 shrink-0 rounded-full",
        state === "running" ? "animate-pulse bg-glow" : state === "failed" ? "bg-ember" : state === "done" ? "bg-leaf" : "bg-current opacity-40",
        className,
      )}
    />
  );
}
