import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { skyImage, THEMES, themeBackground, type Theme } from "../lib/themes.ts";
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

/** Small disc cut from the theme's own painting: its sky on top, the clouds of its left edge below. */
export function SkySwatch({ theme, size }: { theme: Theme; size: number }) {
  return (
    <span
      aria-hidden
      className="block shrink-0 rounded-full bg-cover bg-no-repeat shadow-[0_0_0_1px_rgb(255_255_255_/_0.35)]"
      style={{ width: size, height: size, backgroundColor: themeBackground(theme), backgroundImage: `url("${skyImage(theme)}")`, backgroundPosition: "12% bottom" }}
    />
  );
}
