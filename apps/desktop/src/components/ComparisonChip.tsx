import { useT } from "../i18n/index.ts";
import { selectComparison, useApp } from "../state/store.ts";
import { IconCompare } from "./icons.tsx";

/** In the header of a thread that is one of several contenders: the way back to all of them. */
export function ComparisonChip({ threadId }: { threadId: string }) {
  const t = useT();
  const comparison = useApp((s) => s.comparisons.find((c) => c.threadIds.includes(threadId)));
  if (!comparison) return null;
  return (
    <button
      type="button"
      onClick={() => void selectComparison(comparison.id)}
      className="flex shrink-0 items-center gap-1 rounded-full bg-cloud-line px-2 py-px text-ink-soft hover:bg-cloud-shade hover:text-ink"
      title={t.compare.open}
    >
      <IconCompare width={12} height={12} />
      {t.compare.name}
    </button>
  );
}
