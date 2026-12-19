import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { THEMES, themeInfo, type Theme } from "../lib/themes.ts";
import { setTheme, useApp } from "../state/store.ts";

/** Sky choice: one painted swatch per theme. The logo stays blue whatever the sky. */
export function SkyChoices() {
  const theme = useApp((s) => s.theme);
  const t = useT();
  return (
    <div role="radiogroup" aria-label={t.themes.sky} className="flex items-center gap-1.5">
      {THEMES.map((info) => {
        const label = t.themes[info.id];
        const checked = info.id === theme;
        return (
          <button
            key={info.id}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={t.themes.skyLabel(label)}
            title={label}
            onClick={() => setTheme(info.id)}
            className={cx("rounded-full p-0.5 outline-none transition-shadow", checked ? "shadow-[0_0_0_2px_var(--color-sky)]" : "hover:shadow-[0_0_0_2px_var(--color-cloud-shade)] focus-visible:shadow-[0_0_0_2px_var(--color-cloud-shade)]")}
          >
            <SkySwatch theme={info.id} size={28} />
          </button>
        );
      })}
    </div>
  );
}

/** Small painted sky disc: zenith on top, horizon below, one cloud. */
export function SkySwatch({ theme, size }: { theme: Theme; size: number }) {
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
