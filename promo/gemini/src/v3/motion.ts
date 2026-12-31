import { spring } from "remotion";
import { FPS } from "./time";

/** Every move of the film is one of these three springs. All of them are damped past any bounce. */
const CONFIG = {
  /** Text, taps, small things. */
  quick: { damping: 32, stiffness: 210, mass: 1 },
  /** The camera, from one window to the next. */
  travel: { damping: 24, stiffness: 118, mass: 1.15 },
  /** Slow pushes and the dive. */
  slow: { damping: 30, stiffness: 26, mass: 2.2 },
} as const;

export const spr = (t: number, at: number, kind: keyof typeof CONFIG = "quick") => (t <= at ? 0 : spring({ frame: (t - at) * FPS, fps: FPS, config: CONFIG[kind] }));
/**
 * The camera between two places: two springs in series, so the move starts from rest, is fastest at 3 / w seconds
 * and then takes three times as long to settle. A single spring would leave at once.
 */
export const GLIDE = 15;
export const glide = (t: number, at: number, w = GLIDE) => { const q = Math.max(0, t - at) * w; return 1 - Math.exp(-q) * (1 + q + (q * q) / 2 + q ** 3 / 6); };
/** The dolly through the clouds: gathers speed until `peak`, then lets it go. The speed is continuous at the join. */
export function dolly(t: number, from: number, peak: number, share = 0.62) {
  const T = peak - from, x = clamp((t - from) / T);
  if (t <= peak) return share * x ** 2.3;
  return 1 - (1 - share) * Math.exp((-(t - peak) * share * 2.3) / T / (1 - share));
}
export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const mix = (a: number, b: number, u: number) => a + (b - a) * u;
/** Zero slope at both ends, for fades only. */
export const fade = (t: number, a: number, b: number) => { const u = clamp((t - a) / (b - a)); return u * u * (3 - 2 * u); };

type P = { x: number; y: number };
/** The pointer: a cubic Bezier path. It speeds up over the first two fifths and slows down over the rest, like a hand. */
export function bezier(a: P, c1: P, c2: P, b: P, u: number): P {
  const w = 1 - (1 - u) ** 1.35, e = w ** 3 * (10 - 15 * w + 6 * w * w), v = 1 - e;
  const q = (k: "x" | "y") => v ** 3 * a[k] + 3 * v * v * e * c1[k] + 3 * v * e * e * c2[k] + e ** 3 * b[k];
  return { x: q("x"), y: q("y") };
}
