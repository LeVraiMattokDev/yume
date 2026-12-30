/**
 * The skies of `packages/ui/src/tokens.css`, for React Native. A test compares both, so that a color
 * changed there is changed here.
 */
export const SKIES = ["day", "sunrise", "sunset", "dusk", "mist"] as const;
export type Sky = (typeof SKIES)[number];
/** `auto`: Blue Sky, and Dusk while the phone is in dark mode. */
export type Theme = Sky | "auto";

const day = {
  skyZenith: "#1d4a9f",
  sky: "#2b62c4",
  skyInk: "#2b62c4",
  cloud: "#f7f9fd",
  cloudWarm: "#fbfcfe",
  cloudShade: "#d6e1f2",
  cloudLine: "#e3eaf6",
  ink: "#0d1f47",
  inkSoft: "#3d4f78",
  inkMute: "#5c6989",
  glow: "#f5c25a",
  ember: "#d9543f",
  leaf: "#3f9a6b",
  emberInk: "#b33d2a",
  leafInk: "#25724c",
  night: "#10285c",
  nightDeep: "#0b1d45",
  nightInk: "#e6eefc",
  nightMute: "#9fb3dc",
};

export type Colors = typeof day;

export const PALETTES: Record<Sky, Colors> = {
  day,
  sunrise: {
    ...day,
    skyZenith: "#4d4f8f",
    sky: "#74599a",
    skyInk: "#6a4d92",
    cloud: "#fcf8f6",
    cloudWarm: "#fffcfa",
    cloudShade: "#ecdcdc",
    cloudLine: "#f3e8e6",
    ink: "#2a1d40",
    inkSoft: "#57476f",
    inkMute: "#716484",
    night: "#2d2550",
    nightDeep: "#211b3d",
    nightInk: "#f1eafa",
    nightMute: "#b7a9d3",
  },
  sunset: {
    ...day,
    skyZenith: "#6a3a5e",
    sky: "#a64d43",
    skyInk: "#9c4434",
    cloud: "#fdf8f2",
    cloudWarm: "#fffcf8",
    cloudShade: "#efdccb",
    cloudLine: "#f5eadf",
    ink: "#36201b",
    inkSoft: "#66463c",
    inkMute: "#816558",
    glow: "#f0b84f",
    ember: "#b3302b",
    leaf: "#4f8f5a",
    emberInk: "#b3302b",
    leafInk: "#3a7044",
    night: "#3a2030",
    nightDeep: "#2b1623",
    nightInk: "#fbece2",
    nightMute: "#d7b3a6",
  },
  dusk: {
    ...day,
    skyZenith: "#24386c",
    sky: "#3a5596",
    skyInk: "#a9c1f0",
    cloud: "#131d35",
    cloudWarm: "#17223d",
    cloudShade: "#2b3a60",
    cloudLine: "#222f50",
    ink: "#e8edf8",
    inkSoft: "#b9c4dd",
    inkMute: "#8a97b8",
    glow: "#e8b14a",
    ember: "#e8705a",
    leaf: "#6aae80",
    emberInk: "#e8705a",
    leafInk: "#6aae80",
    night: "#0c1630",
    nightDeep: "#070d1c",
  },
  mist: {
    ...day,
    skyZenith: "#4b5a75",
    sky: "#586989",
    skyInk: "#4a5f86",
    cloud: "#f6f7f9",
    cloudWarm: "#fbfbfc",
    cloudShade: "#dde1e8",
    cloudLine: "#e8ebf0",
    ink: "#1c2536",
    inkSoft: "#46516a",
    inkMute: "#616a7d",
    night: "#263246",
    nightDeep: "#1b2435",
    nightInk: "#e9edf3",
    nightMute: "#a7b1c3",
  },
};

/** The agents in charts (`--agent-<id>`), checked together for color blind eyes on light paper and at dusk. */
const AGENTS = {
  light: { "claude-code": "#c04a20", codex: "#259077", gemini: "#3e75d1", cursor: "#85407f", antigravity: "#ac8c13", "mistral-vibe": "#df63a4" },
  dark: { "claude-code": "#d45730", codex: "#44a88d", gemini: "#5d8be1", cursor: "#a8609e", antigravity: "#bd990b", "mistral-vibe": "#ec88c2" },
};

export const agentColors = (sky: Sky): Record<string, string | undefined> => (sky === "dusk" ? AGENTS.dark : AGENTS.light);

/** Text and icons on the sky, in every theme. */
export const WHITE = "#ffffff";

/** The eyes of a Baku, and what outlines them on its darkest coat. */
export const BAKU_EYES = { ink: "#141a30", outline: "#c3cde0" } as const;

/** The same radii as the desktop app. */
export const RADIUS = { icon: 6, chip: 8, control: 14, bubble: 20, panel: 28, full: 999 } as const;

/** A color of the palette, let through. */
export function alpha(color: string, share: number): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  return `rgba(${r}, ${g}, ${b}, ${share})`;
}
