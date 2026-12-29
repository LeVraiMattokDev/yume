import { useEffect, useId, useMemo, useRef, useState } from "react";
import { cx } from "@yume/ui";
import { useLocale, useT } from "../i18n/index.ts";
import { calendarDays, litPath, moonPhase, principalFraction } from "../lib/moon.ts";
import { Popover } from "./Popover.tsx";
import { Tooltip } from "./Tooltip.tsx";

/** Painted in fixed colors, like the logo: the Moon keeps its own light in every sky. */
const LIGHT = "#f8e9bd";
const DARK = "#16294f";
const CRATER = "#ead8a2";

const CRATERS: readonly { x: number; y: number; r: number }[] = [
  { x: -18, y: -16, r: 11 },
  { x: 16, y: 10, r: 14 },
  { x: -10, y: 22, r: 7 },
  { x: 22, y: -22, r: 6 },
  { x: -28, y: 6, r: 5 },
  { x: 2, y: -34, r: 4 },
];

/** The Moon as it really looks at `fraction` of its lunation, painted in gouache. */
export function MoonDisc({ fraction, size = 24, className }: { fraction: number; size?: number; className?: string }) {
  const clip = useId();
  return (
    <svg viewBox="-54 -54 108 108" width={size} height={size} aria-hidden="true" className={className}>
      <defs>
        <clipPath id={clip}>
          <path d={litPath(fraction, 50)} />
        </clipPath>
      </defs>
      <circle r="50" fill={DARK} />
      <g clipPath={`url(#${clip})`}>
        <circle r="50" fill={LIGHT} />
        {CRATERS.map((c) => (
          <circle key={`${c.x},${c.y}`} cx={c.x} cy={c.y} r={c.r} fill={CRATER} />
        ))}
      </g>
      <circle r="50" fill="none" stroke="rgb(255 255 255 / 0.16)" strokeWidth="2" />
    </svg>
  );
}

/** Today's Moon in the sidebar footer: its true phase, and the nights to come on click. */
export function MoonPhaseButton() {
  const t = useT();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const anchor = useRef<HTMLButtonElement>(null);
  const phase = useMemo(() => moonPhase(now), [now]);

  // The Moon ticks while the widget is mounted, so the footer icon follows the nights even when
  // the card stays closed, and once a minute while it is open.
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const format = useMemo(
    () => ({
      date: new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long" }),
      event: new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }),
      weekday: new Intl.DateTimeFormat(locale, { weekday: "narrow" }),
      relative: new Intl.RelativeTimeFormat(locale, { numeric: "auto" }),
      percent: new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }),
    }),
    [locale],
  );

  const nights = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) => {
        const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i, 12);
        return { at: day, label: format.weekday.format(day), fraction: moonPhase(day).fraction };
      }),
    [now, format],
  );

  const lit = format.percent.format(phase.illumination);
  const name = t.moon.phases[phase.name];
  const label = `${t.moon.label}: ${name}, ${lit}`;

  return (
    <>
      <Tooltip label={name}>
        <button
          ref={anchor}
          type="button"
          onClick={() => {
            setNow(new Date());
            setOpen((v) => !v);
          }}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={label}
          className={cx(
            "yume-press relative grid size-8 shrink-0 place-items-center rounded-full phone:size-10 transition-colors hover:bg-cloud-line active:bg-cloud-shade",
            open && "bg-cloud-line",
          )}
        >
          <MoonDisc fraction={phase.fraction} size={20} />
        </button>
      </Tooltip>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={328} prefer="up" align="start" label={t.moon.label}>
        <div className="min-h-0 overflow-y-auto">
          <div className="flex items-center gap-4 p-4 pb-3">
            <MoonDisc fraction={phase.fraction} size={88} className="shrink-0 drop-shadow-[0_6px_10px_rgb(9_24_61_/_0.28)]" />
            <div className="min-w-0">
              <p className="text-xs font-medium text-ink-mute">{format.date.format(now)}</p>
              <p className="mt-0.5 font-display text-xl leading-tight text-ink">{name}</p>
              <p className="mt-1 text-xs text-ink-soft">{t.moon.stats(lit, String(Math.floor(phase.age)))}</p>
            </div>
          </div>

          <div className="px-4 pb-4">
            <div className="flex items-end justify-between gap-1 rounded-control bg-cloud px-2.5 pt-2.5 pb-2 ring-1 ring-cloud-line" role="img" aria-label={t.moon.week}>
              {nights.map((night, i) => (
                <span key={night.at.getTime()} className="flex flex-col items-center gap-1">
                  <MoonDisc fraction={night.fraction} size={24} />
                  <span className={cx("text-2xs leading-none", i === 0 ? "font-semibold text-ink" : "text-ink-mute")}>{night.label}</span>
                </span>
              ))}
            </div>
          </div>

          <div className="border-t border-cloud-line p-4 pt-3">
            <p className="text-xs font-semibold text-ink-mute">{t.moon.upcoming}</p>
            <ul className="mt-2 space-y-2">
              {phase.upcoming.map((event) => (
                <li key={event.at.getTime()} className="flex items-center gap-2.5 text-xs">
                  <MoonDisc fraction={principalFraction(event.phase)} size={18} className="shrink-0" />
                  <span className="flex-1 font-medium text-ink">{t.moon.phases[event.phase]}</span>
                  <span className="text-ink-mute">{format.relative.format(calendarDays(now, event.at), "day")}</span>
                  <span className="w-14 text-right tabular-nums text-ink-soft">{format.event.format(event.at)}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Popover>
    </>
  );
}
