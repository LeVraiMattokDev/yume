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
export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const mix = (a: number, b: number, u: number) => a + (b - a) * u;
/** Zero slope at both ends, for fades only. */
export const fade = (t: number, a: number, b: number) => { const u = clamp((t - a) / (b - a)); return u * u * (3 - 2 * u); };

type P = { x: number; y: number };
/** The pointer: a cubic Bezier path, travelled with a slow start and a slow end. */
export function bezier(a: P, c1: P, c2: P, b: P, u: number): P {
  const e = u ** 3 * (10 - 15 * u + 6 * u * u), v = 1 - e;
  const q = (k: "x" | "y") => v ** 3 * a[k] + 3 * v * v * e * c1[k] + 3 * v * e * e * c2[k] + e ** 3 * b[k];
  return { x: q("x"), y: q("y") };
}
