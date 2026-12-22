import { useEffect, useRef } from "react";
import { cx } from "@yume/ui";
import { MAX_CONTENDERS, MIN_CONTENDERS } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { nextContender, type Contender } from "../lib/compare.ts";
import { setLineup } from "../state/compare.ts";
import { selectedModel, useApp } from "../state/store.ts";
import { EffortPicker } from "./EffortPicker.tsx";
import { IconClose, IconPlus } from "./icons.tsx";
import { ModelPicker, modelLabel } from "./ModelPicker.tsx";
import { Phase } from "./Phase.tsx";

/** Home screen: the agents that will get the task, each on its own small cloud. */
export function CompareSetup({ lineup }: { lineup: Contender[] }) {
  const t = useT();
  const providers = useApp((s) => s.providers);
  const add = useRef<HTMLButtonElement>(null);
  const count = useRef(lineup.length);
  // The button that removed an agent may have gone with it: the focus stays in the list.
  useEffect(() => {
    if (lineup.length < count.current && document.activeElement === document.body) add.current?.focus();
    count.current = lineup.length;
  }, [lineup.length]);
  const change = (place: number, patch: Partial<Contender>) => setLineup(lineup.map((c, i) => (i === place ? { ...c, ...patch } : c)));

  return (
    // The pickers follow the width of a composer: here, the width of the whole lineup.
    <div className="@container/composer mt-5 w-full max-w-[680px]">
      <ul aria-label={t.compare.lineup} className="grid gap-2 @lg/composer:grid-cols-2">
        {lineup.map((contender, i) => {
          const name = modelLabel(providers, contender, t);
          return (
            <li key={i} className="yume-enter flex h-11 min-w-0 items-center gap-1 rounded-control bg-cloud pr-1.5 pl-3 shadow-[var(--shadow-ink-sm)]">
              <Phase place={i} className="mr-1 text-sky-ink" />
              <ModelPicker providers={providers} value={contender} onChange={(selection) => change(i, selection)} prefer="down" />
              {/* The agent's own setting needs no name: the room goes to the model. */}
              <EffortPicker
                value={contender.effort}
                efforts={selectedModel(providers, contender)?.efforts}
                onChange={(effort) => change(i, { effort })}
                prefer="down"
                compact={contender.effort === null}
              />
              {lineup.length > MIN_CONTENDERS && (
                <button
                  type="button"
                  onClick={() => setLineup(lineup.filter((_, at) => at !== i))}
                  aria-label={t.compare.remove(`${name.provider}, ${name.model}`)}
                  title={t.sidebar.remove}
                  className="yume-press ml-auto grid size-7 shrink-0 place-items-center rounded-icon text-ink-mute hover:bg-cloud-line hover:text-ink"
                >
                  <IconClose width={14} height={14} />
                </button>
              )}
            </li>
          );
        })}
        {lineup.length < MAX_CONTENDERS && (
          <li className={cx("flex", lineup.length % 2 === 0 && "justify-center @lg/composer:col-span-2")}>
            <button
              ref={add}
              type="button"
              onClick={() => setLineup([...lineup, nextContender(providers, lineup)])}
              className={cx(
                "yume-press flex items-center justify-center gap-1.5 text-sm font-medium text-white/90 hover:bg-white/20 hover:text-white",
                lineup.length % 2 === 0 ? "h-8 rounded-full px-3" : "h-11 w-full rounded-control bg-white/12",
              )}
            >
              <IconPlus width={15} height={15} />
              {t.compare.add}
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}
