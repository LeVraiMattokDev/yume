import { useLayoutEffect, useRef, useState } from "react";
import { StreamingMark, cx } from "@yume/ui";
import type { Baku } from "@yume/protocol";
import { useT } from "../../i18n/index.ts";
import { inOrder, slotsOf, type BakuMood } from "../../lib/baku.ts";
import { isUnheard, makeBaku, openBaku, useBakus } from "../../state/bakus.ts";
import { openDen, useApp } from "../../state/store.ts";
import { menuPoint, openContextMenu } from "../ContextMenu.tsx";
import { IconPlus } from "../icons.tsx";
import { Tooltip } from "../Tooltip.tsx";
import { BakuFace } from "./BakuFace.tsx";
import { useBakuMenu } from "./menu.tsx";
import { useBakuNow } from "./parts.tsx";

/** A face with its button. Six and "+" fit the sidebar as it comes. */
const SLOT_PX = 32;

/** The Bakus in the sidebar: what each one is up to, and its room one click away. */
export function BakuStrip() {
  const t = useT();
  const enabled = useApp((s) => Boolean(s.settings?.bakus));
  const bakus = useBakus((d) => d.bakus);
  const den = useApp((s) => s.den);
  if (!enabled) return null;
  if (bakus?.length === 0) {
    return (
      <div className="mt-3 px-3">
        <button
          type="button"
          onClick={openDen}
          aria-current={den ? "page" : undefined}
          className={cx("yume-item flex w-full items-center gap-2 rounded-chip py-1 px-2 text-left text-sm", den ? "bg-white/16 text-white" : "text-white/85 hover:bg-white/8 hover:text-white")}
        >
          <BakuFace look={{ coat: "indigo", mark: "moon" }} size={28} />
          <span className="truncate">{t.baku.strip.first}</span>
        </button>
      </div>
    );
  }
  return (
    <section aria-label={t.baku.title} className="mt-3 px-3">
      <Tooltip label={t.baku.strip.open} keys="Mod+Shift+D" side="bottom">
        <button
          type="button"
          onClick={openDen}
          aria-current={den ? "page" : undefined}
          className={cx("h-7 rounded-icon px-2 text-xs font-semibold tracking-wide hover:bg-white/10 hover:text-white", den ? "bg-white/16 text-white" : "text-white/75")}
        >
          {t.baku.title}
        </button>
      </Tooltip>
      <Faces bakus={inOrder(bakus ?? [])} />
    </section>
  );
}

function Faces({ bakus }: { bakus: Baku[] }) {
  const t = useT();
  const row = useRef<HTMLUListElement>(null);
  const [slots, setSlots] = useState(0);
  const open = useApp((s) => bakus.findIndex((b) => b.threadId === s.activeThreadId));
  useLayoutEffect(() => {
    const el = row.current!;
    const measure = () => setSlots(Math.floor(el.clientWidth / SLOT_PX));
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);

  const shown = slotsOf(bakus, slots, open);
  const rest = bakus.filter((b) => !shown.includes(b));
  return (
    <ul ref={row} style={{ height: SLOT_PX }} className="mx-1.5 mt-0.5 flex items-center">
      {shown.map((baku) => (
        <li key={baku.id}>
          <Face baku={baku} here={bakus[open] === baku} />
        </li>
      ))}
      {slots > 0 && rest.length > 0 && (
        <li>
          <Others bakus={rest} />
        </li>
      )}
      {slots > 0 && (
        <li>
          <Tooltip label={t.baku.create} side="bottom">
            <button type="button" onClick={() => makeBaku()} aria-label={t.baku.create} className={cx(BUTTON, "text-white/75 hover:bg-white/10 hover:text-white")}>
              <span className="grid size-[28px] place-items-center rounded-full border border-dashed border-white/45">
                <IconPlus width={16} height={16} />
              </span>
            </button>
          </Tooltip>
        </li>
      )}
    </ul>
  );
}

const BUTTON = "yume-press relative grid size-[32px] place-items-center rounded-chip";

function Face({ baku, here }: { baku: Baku; here: boolean }) {
  const t = useT();
  const { state, unheard, mood, status } = useBakuNow(baku);
  const menu = useBakuMenu();
  const unread = unheard && !here;
  const label = [baku.name, status, unread && t.baku.unread].filter(Boolean).join(", ");
  return (
    <Tooltip label={label} side="bottom">
      <button
        type="button"
        onClick={() => openBaku(baku)}
        onContextMenu={(e) => {
          e.preventDefault();
          openContextMenu(menuPoint(e), baku.name, menu(baku, state), e.currentTarget);
        }}
        aria-label={label}
        aria-current={here ? "page" : undefined}
        className={cx(BUTTON, here ? "bg-white/20 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.16)]" : "hover:bg-white/10")}
      >
        <BakuFace look={baku.look} mood={mood} size={28} className={cx("transition-opacity", mood === "asleep" && !here && !unread && "opacity-80")} />
        <Sign mood={mood} unread={unread} />
      </button>
    </Tooltip>
  );
}

/** What the face alone does not say, laid over its corner. Told apart by shape as much as by color. */
function Sign({ mood, unread }: { mood: BakuMood; unread: boolean }) {
  if (mood === "asking") {
    return (
      <span aria-hidden className="absolute -top-0.5 -right-0.5 grid size-4 place-items-center rounded-full bg-glow text-2xs leading-none font-bold text-night-deep">
        !
      </span>
    );
  }
  if (mood === "busy") {
    return (
      <span aria-hidden className="absolute bottom-0.5 left-1/2 flex h-3 -translate-x-1/2 items-center rounded-full bg-night-deep/80 px-0.5">
        <StreamingMark label="" className="scale-[0.65]" />
      </span>
    );
  }
  return unread && <span aria-hidden className="absolute top-0.5 right-0.5 size-2.5 rounded-full bg-white" />;
}

/** Those with no room left in the strip. */
function Others({ bakus }: { bakus: Baku[] }) {
  const t = useT();
  const asking = useApp((s) => bakus.filter((b) => s.approvals.some((a) => a.threadId === b.threadId)).length);
  const news = useBakus((d) => bakus.filter((b) => isUnheard(d, b.id)).length);
  const label = [t.baku.strip.more(bakus.length), asking ? t.baku.strip.asking(asking) : news ? t.baku.strip.news(news) : ""].filter(Boolean).join(", ");
  return (
    <Tooltip label={label} side="bottom">
      <button type="button" onClick={openDen} aria-label={label} className={cx(BUTTON, "text-sm font-medium text-white/85 hover:bg-white/10 hover:text-white")}>
        +{bakus.length}
        <Sign mood={asking ? "asking" : "awake"} unread={news > 0} />
      </button>
    </Tooltip>
  );
}
