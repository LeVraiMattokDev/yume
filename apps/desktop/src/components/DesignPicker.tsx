import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { cx } from "@yume/ui";
import { DESIGN_KINDS, type DesignKind } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { IconBrush, IconClose } from "./icons.tsx";
import { Popover } from "./Popover.tsx";

const PAPER = "fill-cloud stroke-cloud-shade";

/** Sheets at the scale of each other, so that a poster is taller than a dashboard. */
const SHEETS: Record<DesignKind, { width: number; height: number; art: ReactNode }> = {
  any: {
    width: 50,
    height: 62,
    art: (
      <>
        <rect x="0.5" y="0.5" width="49" height="61" rx="2.5" className={PAPER} />
        <path d="M9 41c7-15 11-21 15-19s-6 17-1 18 8-14 17-20" fill="none" className="stroke-glow" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
      </>
    ),
  },
  page: {
    width: 62,
    height: 70,
    art: (
      <>
        <rect x="0.5" y="0.5" width="61" height="69" rx="2.5" className={PAPER} />
        <path d="M1 3a2 2 0 0 1 2-2h56a2 2 0 0 1 2 2v31c-13 5-23-5-35-2-10 3-17 6-25 2Z" className="fill-sky-haze" />
        <circle cx="45" cy="15" r="7" className="fill-glow" />
        <path d="M8 45h27M8 51h20" className="stroke-ink-mute" strokeWidth="2.5" strokeLinecap="round" />
        <path d="M43 44h11v18H43z" className="fill-ember" />
      </>
    ),
  },
  app: {
    width: 34,
    height: 66,
    art: (
      <>
        <rect x="0.5" y="0.5" width="33" height="65" rx="6" className={PAPER} />
        <path d="M1 34c7-7 12 4 19-1 5-4 9-3 13 0v26a6 6 0 0 1-6 6H7a6 6 0 0 1-6-6Z" className="fill-leaf" />
        <path d="M8 12h15M8 18h9" className="stroke-ink-mute" strokeWidth="2.5" strokeLinecap="round" />
        <circle cx="17" cy="54" r="5" className="fill-glow" />
      </>
    ),
  },
  dashboard: {
    width: 80,
    height: 52,
    art: (
      <>
        <rect x="0.5" y="0.5" width="79" height="51" rx="2.5" className={PAPER} />
        <path d="M9 43V29M18 43V22M27 43V26M36 43V13M45 43V19" className="stroke-sky-soft" strokeWidth="5" />
        <path d="M54 1h23a2 2 0 0 1 2 2v46a2 2 0 0 1-2 2H54Z" className="fill-glow/35" />
        <path d="m59 34 5-7 5 3 5-12" fill="none" className="stroke-ember" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      </>
    ),
  },
  poster: {
    width: 58,
    height: 82,
    art: (
      <>
        <rect x="0.5" y="0.5" width="57" height="81" rx="1.5" className="fill-glow stroke-cloud-shade" />
        <path d="M57 9v45a24 24 0 1 1 0-45Z" className="fill-ember" />
        <path d="M7 52h30M7 63h19" className="stroke-sky-zenith" strokeWidth="7" />
        <path d="M7 73h12" className="stroke-sky-zenith" strokeWidth="2" />
      </>
    ),
  },
};

function Sheet({ kind, scale = 1 }: { kind: DesignKind; scale?: number }) {
  const { width, height, art } = SHEETS[kind];
  return (
    <svg width={width * scale} height={height * scale} viewBox={`0 0 ${width} ${height}`} aria-hidden className="shrink-0 overflow-visible">
      {art}
    </svg>
  );
}

/** Says that the message asks for a design, and of what kind: the agent then works with Yume's guide. */
export function DesignPicker({
  value,
  onChange,
  disabled,
  prefer = "up",
  openRequest = 0,
  field,
}: {
  value?: DesignKind;
  onChange: (kind?: DesignKind) => void;
  disabled?: boolean;
  prefer?: "up" | "down";
  /** Opens the menu each time it changes (the /design command). */
  openRequest?: number;
  /** The field of the message: a narrow composer has no room for the button, and the command still opens the menu. */
  field: RefObject<HTMLElement | null>;
}) {
  const t = useT();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const handled = useRef(openRequest);
  useEffect(() => {
    if (openRequest === handled.current) return;
    handled.current = openRequest;
    if (!disabled) setOpen(true);
  }, [openRequest, disabled]);

  /** The sheets stand side by side: the popover itself only moves up and down a list. */
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="option"]')];
    all[(all.indexOf(document.activeElement as HTMLElement) + step + all.length) % all.length]!.focus();
  };

  return (
    <>
      <button
        ref={anchor}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t.design.title}
        title={t.design.title}
        className={cx(
          "yume-press flex h-8 min-w-8 shrink-0 items-center justify-center gap-1.5 rounded-chip px-1.5 text-sm whitespace-nowrap transition-colors group-data-[tight~=brush]/bar:hidden hover:bg-cloud-line hover:text-ink disabled:opacity-60",
          open ? "bg-cloud-line text-ink" : value ? "text-sky-ink" : "text-ink-mute",
        )}
      >
        <IconBrush width={18} height={18} className="shrink-0" />
        <span className="design-label pr-0.5 group-data-[tight~=design]/bar:hidden">{t.design.label}</span>
      </button>
      <Popover anchor={anchor} fallback={field} open={open} onClose={() => setOpen(false)} width={468} prefer={prefer} label={t.design.title}>
        <div role="listbox" aria-label={t.design.title} aria-orientation="horizontal" onKeyDown={onKeyDown} className="yume-scroll flex shrink-0 justify-between overflow-x-auto px-3 pt-5 pb-1">
          {DESIGN_KINDS.map((kind) => {
            const checked = kind === value;
            return (
              <button
                key={kind}
                type="button"
                role="option"
                aria-selected={checked}
                onClick={() => {
                  onChange(checked ? undefined : kind);
                  setOpen(false);
                }}
                className="group/sheet flex min-w-[84px] flex-1 flex-col items-center rounded-item yume-item text-xs"
              >
                <span className="flex h-[86px] w-full items-end justify-center">
                  <span className="drop-shadow-[0_2px_0_rgb(13_31_71/0.12)] transition-transform duration-200 ease-drift group-hover/sheet:-translate-y-1 group-focus-visible/sheet:-translate-y-1 motion-reduce:transition-none">
                    <Sheet kind={kind} />
                  </span>
                </span>
                {/* The ledge they stand on. */}
                <span className={cx("h-[3px] w-full transition-colors", checked ? "bg-sky" : "bg-cloud-shade")} />
                <span className={cx("px-1 pt-2 pb-3 text-center leading-tight", checked ? "font-medium text-ink" : "text-ink-soft group-hover/sheet:text-ink")}>
                  {t.design.kinds[kind]}
                </span>
              </button>
            );
          })}
        </div>
        <p className="border-t border-cloud-line px-4 py-3 text-xs text-balance text-ink-mute">{t.design.hint}</p>
      </Popover>
    </>
  );
}

/** Above the text, where the files are: what the message will ask for. */
export function DesignTag({ kind, onRemove, disabled }: { kind: DesignKind; onRemove: () => void; disabled: boolean }) {
  const t = useT();
  return (
    <div className="flex px-3 pt-3">
      <p className="yume-unfold flex items-center gap-2 rounded-chip bg-cloud-line/80 py-1 pr-1 pl-2 text-xs font-medium text-ink">
        <span className="grid h-7 place-items-center">
          <Sheet kind={kind} scale={0.34} />
        </span>
        {t.design.kinds[kind]}
        <button
          type="button"
          disabled={disabled}
          onClick={onRemove}
          aria-label={t.design.remove}
          title={t.design.remove}
          className="yume-press grid size-6 place-items-center rounded-icon text-ink-mute hover:bg-cloud-shade hover:text-ink"
        >
          <IconClose width={14} height={14} />
        </button>
      </p>
    </div>
  );
}
