/**
 * Yume's skies. Each theme repaints the sky and the paper; the logo (moon on its blue disc) never changes.
 * Labels live in i18n (`t.themes[id]`).
 * Colors live in `packages/ui/src/tokens.css` (`:root[data-theme=...]`); this file only describes them.
 */
export type Theme = "day" | "sunrise" | "sunset" | "dusk" | "mist";

export type ThemeInfo = {
  id: Theme;
  dark: boolean;
  /** The painting's mean color: fills the window until the painting is decoded. */
  background: string;
  /** The painting's zenith: deepens the clouds under the sidebar so its list stays readable. */
  shade: string;
};

export const THEMES: ThemeInfo[] = [
  { id: "day", dark: false, background: "#427fce", shade: "#124eb0" },
  { id: "sunrise", dark: false, background: "#a68aa7", shade: "#50599c" },
  { id: "sunset", dark: false, background: "#b15f51", shade: "#5a315f" },
  { id: "dusk", dark: true, background: "#28325e", shade: "#0c1633" },
  { id: "mist", dark: false, background: "#8899ae", shade: "#415673" },
];

export function isTheme(value: unknown): value is Theme {
  return THEMES.some((t) => t.id === value);
}

export function themeInfo(id: Theme): ThemeInfo {
  return THEMES.find((t) => t.id === id) ?? THEMES[0]!;
}

/** Color behind the sky while its painting loads. */
export function themeBackground(id: Theme): string {
  return themeInfo(id).background;
}

/**
 * The theme's sky, a matte gouache painting (1280x720 JPEG, kept as delivered) in `public/skies`.
 * Vite serves that folder at the root and copies it as is into the build Tauri bundles.
 */
export function skyImage(id: Theme): string {
  return `${import.meta.env.BASE_URL}skies/${id}.jpg`;
}
