/**
 * The five skies, as in the app (apps/desktop/src/lib/themes.ts): ids, names and the painting's
 * mean color, which fills the window until the painting is decoded. Colors of the paper and the
 * ink live in @yume/ui tokens (`:root[data-theme=...]`). The logo never changes with the sky.
 */
export type Sky = "day" | "sunrise" | "sunset" | "dusk" | "mist";

export type SkyInfo = {
  id: Sky;
  label: string;
  /** The painting's mean color. */
  fill: string;
  /** Browser chrome color on mobile: the sky's zenith. */
  chrome: string;
};

export const SKIES: readonly SkyInfo[] = [
  { id: "day", label: "Day", fill: "#427fce", chrome: "#2b62c4" },
  { id: "sunrise", label: "Sunrise", fill: "#a68aa7", chrome: "#4d4f8f" },
  { id: "sunset", label: "Sunset", fill: "#b15f51", chrome: "#6a3a5e" },
  { id: "dusk", label: "Dusk", fill: "#28325e", chrome: "#24386c" },
  { id: "mist", label: "Mist", fill: "#8899ae", chrome: "#4b5a75" },
];

export const DEFAULT_SKY: Sky = "day";

/** Key of the remembered choice. The inline script in index.html reads the same key. */
export const STORAGE_KEY = "yume.sky";

export function isSky(value: unknown): value is Sky {
  return SKIES.some((s) => s.id === value);
}

export function skyInfo(id: Sky): SkyInfo {
  return SKIES.find((s) => s.id === id) ?? SKIES[0]!;
}

/** The remembered sky, or the default when there is none, it is unknown, or storage is blocked. */
export function readSky(storage: Pick<Storage, "getItem"> | undefined): Sky {
  try {
    const stored = storage?.getItem(STORAGE_KEY);
    return isSky(stored) ? stored : DEFAULT_SKY;
  } catch {
    return DEFAULT_SKY;
  }
}

/** Remembers the sky. Private modes that refuse storage keep the choice for this visit only. */
export function writeSky(storage: Pick<Storage, "setItem"> | undefined, sky: Sky): void {
  try {
    storage?.setItem(STORAGE_KEY, sky);
  } catch {
    // Nothing to do: the page still shows the chosen sky.
  }
}

/** Arrow key navigation in a radio group or a tab list: wraps around both ends. */
export function step<T>(items: readonly T[], current: T, key: string): T | undefined {
  const at = items.indexOf(current);
  if (at < 0 || items.length === 0) return undefined;
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return items[(at + 1) % items.length];
    case "ArrowLeft":
    case "ArrowUp":
      return items[(at - 1 + items.length) % items.length];
    case "Home":
      return items[0];
    case "End":
      return items[items.length - 1];
    default:
      return undefined;
  }
}
