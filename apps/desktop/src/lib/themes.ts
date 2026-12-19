/**
 * Les ciels de Yume. Chaque thème repeint le ciel et le papier ; le logo (lune sur son disque bleu) ne change jamais.
 * Les couleurs vivent dans `packages/ui/src/tokens.css` (`:root[data-theme=…]`) ; ici, seulement de quoi les présenter.
 */
export type Theme = "day" | "sunrise" | "sunset" | "dusk" | "mist";

export type ThemeInfo = {
  id: Theme;
  label: string;
  hint: string;
  dark: boolean;
  /** Aperçu peint : zénith, ciel, horizon, nuage. */
  swatch: [string, string, string, string];
};

export const THEMES: ThemeInfo[] = [
  { id: "day", label: "Ciel bleu", hint: "Le jour, cobalt et nuages blancs", dark: false, swatch: ["#1d4a9f", "#2b62c4", "#6f9be0", "#f7f9fd"] },
  { id: "sunrise", label: "Lever du soleil", hint: "Aube douce, mauve et pêche", dark: false, swatch: ["#4a4b8c", "#6f5896", "#e7a585", "#fbeee8"] },
  { id: "sunset", label: "Coucher de soleil", hint: "Corail et or, sans éclat", dark: false, swatch: ["#643a5f", "#a24f48", "#e8ad5f", "#fbe6d3"] },
  { id: "dusk", label: "Crépuscule", hint: "Nuit indigo, papier sombre", dark: true, swatch: ["#141f3f", "#1e2b52", "#6b5f86", "#3a4672"] },
  { id: "mist", label: "Brume", hint: "Ciel couvert, gris ardoise", dark: false, swatch: ["#4a5874", "#5f7090", "#b3bccb", "#f1f3f6"] },
];

export function isTheme(value: unknown): value is Theme {
  return THEMES.some((t) => t.id === value);
}

export function themeInfo(id: Theme): ThemeInfo {
  return THEMES.find((t) => t.id === id) ?? THEMES[0]!;
}

/** Couleur de fond de la fenêtre native (avant le premier rendu du ciel). */
export function themeBackground(id: Theme): string {
  return themeInfo(id).swatch[1];
}
