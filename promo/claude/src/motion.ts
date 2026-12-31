/** A spring solved in closed form: 0 to 1 from t = 0 (seconds). `w` is how fast, `z` how damped (1: no overshoot). */
export function spring(t: number, w = 9, z = 1) {
  if (t <= 0) return 0;
  if (z >= 1) return 1 - (1 + w * t) * Math.exp(-w * t);
  const d = w * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-z * w * t) * (Math.cos(d * t) + ((z * w) / d) * Math.sin(d * t));
}
export type Key<T> = { t: number; w?: number; z?: number } & T;
/** Values that spring from one key to the next. A key that comes early bends the move under way instead of cutting it. */
export function follow<K extends string>(t: number, keys: Key<Record<K, number>>[], names: readonly K[]): Record<K, number> {
  const out = {} as Record<K, number>;
  for (const n of names) {
    let v: number = keys[0][n];
    for (let i = 1; i < keys.length; i++) v += (keys[i][n] - keys[i - 1][n]) * spring(t - keys[i].t, keys[i].w, keys[i].z);
    out[n] = v;
  }
  return out;
}
export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const ramp = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
export const smooth = (u: number) => u * u * (3 - 2 * u);
export const mix = (a: number, b: number, u: number) => a + (b - a) * u;
