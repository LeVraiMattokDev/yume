import { StreamingMark, cx } from "@yume/ui";
import type { BakuLook } from "@yume/protocol";
import { useT } from "../../i18n/index.ts";
import { isUnheard, useBakus } from "../../state/bakus.ts";
import { openDen, useApp } from "../../state/store.ts";
import { Tooltip } from "../Tooltip.tsx";
import { BakuFace } from "./BakuFace.tsx";

const FIRST_LOOK: BakuLook = { coat: "indigo", mark: "moon" };

/** Next to the logo: leads to the Bakus, and says when one of them works, waits or has news. */
export function BakuPill() {
  const t = useT();
  const enabled = useApp((s) => Boolean(s.settings?.bakus));
  const here = useApp((s) => s.den || Boolean(s.threads.find((x) => x.id === s.activeThreadId)?.bakuId));
  const working = useApp((s) => s.threads.some((x) => x.bakuId && x.status === "running"));
  const asking = useApp((s) => new Set(s.approvals.map((a) => a.threadId).filter((id) => s.threads.some((x) => x.id === id && x.bakuId))).size);
  const news = useBakus((d) => d.bakus?.filter((b) => isUnheard(d, b.id)).length ?? 0);
  const look = useBakus((d) => d.bakus?.[0]?.look) ?? FIRST_LOOK;
  if (!enabled) return null;
  const count = asking || news;
  const label = asking ? t.baku.pill.asking(asking) : news ? t.baku.pill.news(news) : working ? t.baku.pill.working : t.baku.pill.open;

  return (
    <Tooltip label={label} keys="Mod+Shift+D" side="bottom">
      <button
        type="button"
        onClick={openDen}
        aria-label={`${t.baku.title}. ${label}`}
        aria-current={here ? "page" : undefined}
        className={cx(
          "yume-press ml-auto flex h-7 shrink-0 items-center gap-1.5 rounded-full pr-2.5 pl-1 text-sm font-medium",
          here ? "bg-cloud text-ink shadow-[var(--shadow-ink-sm)]" : "bg-white/14 text-white hover:bg-white/22",
        )}
      >
        {/* On its own cloud: a blue coat would get lost in the sky. */}
        <span className="grid size-[22px] place-items-center rounded-full bg-cloud">
          <BakuFace look={look} mood={asking ? "asking" : working ? "busy" : "awake"} size={19} />
        </span>
        Baku
        {count > 0 ? (
          <span className={cx("grid h-4 min-w-4 place-items-center rounded-full px-1 text-[0.6875rem] font-semibold tabular-nums", asking ? "bg-glow text-night-deep" : here ? "bg-sky text-white" : "bg-white text-sky")}>
            {count}
          </span>
        ) : (
          working && <StreamingMark label="" className="-mr-1 scale-75" />
        )}
      </button>
    </Tooltip>
  );
}
