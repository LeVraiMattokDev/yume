/**
 * Yume's skies. Each theme repaints the sky and the paper; the logo (moon on its blue disc) never changes.
 * Colors live in `packages/ui/src/tokens.css` (`:root[data-theme=...]`); this file only describes them.
 */
export type Theme = "day" | "sunrise" | "sunset" | "dusk" | "mist";

export type ThemeInfo = {
  id: Theme;
  label: string;
  dark: boolean;
  /** Painted preview: zenith, sky, horizon, cloud. */
  swatch: [string, string, string, string];
};

export const THEMES: ThemeInfo[] = [
  { id: "day", label: "Blue Sky", dark: false, swatch: ["#1d4a9f", "#2b62c4", "#6f9be0", "#f7f9fd"] },
  { id: "sunrise", label: "Sunrise", dark: false, swatch: ["#4a4b8c", "#6f5896", "#e7a585", "#fbeee8"] },
  { id: "sunset", label: "Sunset", dark: false, swatch: ["#643a5f", "#a24f48", "#e8ad5f", "#fbe6d3"] },
  { id: "dusk", label: "Dusk", dark: true, swatch: ["#141f3f", "#1e2b52", "#6b5f86", "#3a4672"] },
  { id: "mist", label: "Mist", dark: false, swatch: ["#4a5874", "#5f7090", "#b3bccb", "#f1f3f6"] },
];

export function isTheme(value: unknown): value is Theme {
  return THEMES.some((t) => t.id === value);
}

export function themeInfo(id: Theme): ThemeInfo {
  return THEMES.find((t) => t.id === id) ?? THEMES[0]!;
}

/** Native window background (before the sky first renders). */
export function themeBackground(id: Theme): string {
  return themeInfo(id).swatch[1];
}
