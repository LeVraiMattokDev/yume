import { useRef, useState } from "react";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { THEMES, themeInfo, type Theme } from "../lib/themes.ts";
import { setTheme, useApp } from "../state/store.ts";
import { IconCheck } from "./icons.tsx";
import { Popover } from "./Popover.tsx";

/** Sky picker: one painted swatch per theme. The logo stays blue whatever the sky. */
export function ThemePicker() {
  const theme = useApp((s) => s.theme);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const t = useT();
  const label = t.themes[theme];

  return (
    <>
      <button
        ref={anchor}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t.themes.skyLabel(label)}
        title={label}
        className="grid size-8 shrink-0 place-items-center rounded-full hover:bg-white/12"
      >
        <SkySwatch theme={theme} size={18} />
      </button>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={208} align="end" label={t.themes.sky}>
        <div className="p-1.5" role="listbox" aria-label={t.themes.sky}>
          {THEMES.map((th) => (
            <button
              key={th.id}
              type="button"
              role="option"
              aria-selected={th.id === theme}
              onClick={() => {
                setTheme(th.id);
                setOpen(false);
              }}
              className={cx(
                "flex w-full items-center gap-3 rounded-[var(--radius-chip)] px-2.5 py-2 text-left outline-none",
                th.id === theme ? "bg-cloud-line" : "hover:bg-cloud-line/60 focus-visible:bg-cloud-line/60",
              )}
            >
              <SkySwatch theme={th.id} size={26} />
              <span className="min-w-0 flex-1 text-sm font-medium text-ink">{t.themes[th.id]}</span>
              {th.id === theme && <IconCheck width={16} height={16} className="shrink-0 text-sky-ink" />}
            </button>
          ))}
        </div>
      </Popover>
    </>
  );
}

/** Small painted sky disc: zenith on top, horizon below, one cloud. */
function SkySwatch({ theme, size }: { theme: Theme; size: number }) {
  const [zenith, sky, horizon, cloud] = themeInfo(theme).swatch;
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="shrink-0 rounded-full shadow-[0_0_0_1px_rgb(255_255_255_/_0.35)]">
      <clipPath id={`sky-${theme}-${size}`}>
        <circle cx="16" cy="16" r="16" />
      </clipPath>
      <g clipPath={`url(#sky-${theme}-${size})`}>
        <rect width="32" height="32" fill={sky} />
        <path d="M0 0h32v9C22 11 10 7 0 10Z" fill={zenith} />
        <path d="M0 24c10-3 20 2 32-1v9H0Z" fill={horizon} />
        <ellipse cx="13" cy="19" rx="8" ry="3.2" fill={cloud} />
        <circle cx="12" cy="16.5" r="3.4" fill={cloud} />
        <circle cx="16.5" cy="16" r="4" fill={cloud} />
      </g>
    </svg>
  );
}
