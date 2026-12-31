import type { CSSProperties } from "react";
import { Img, staticFile } from "remotion";
import { clamp, dolly, fade } from "./motion";

const paint = (name: string) => staticFile(`v3/paint/${name}.webp`);
export const full: CSSProperties = { position: "absolute", left: 0, top: 0, width: 1920, height: 1080 };

/** A crescent drawn as two arcs: complete, with a sharp edge at any size. */
export function Moon({ size, id, glow = 1 }: { size: number; id: string; glow?: number }) {
  const d = "M 28 -96 A 100 100 0 1 0 96 28 A 81 81 0 1 1 28 -96 Z";
  return (
    <svg width={size} height={size} viewBox="-150 -150 300 300" style={{ overflow: "visible", display: "block" }}>
      <defs>
        <linearGradient id={`${id}-face`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.45" stopColor="#fbf6ea" />
          <stop offset="1" stopColor="#e6e3ea" />
        </linearGradient>
        <radialGradient id={`${id}-shade`} gradientUnits="userSpaceOnUse" cx="36" cy="-36" r="112">
          <stop offset="0.7" stopColor="#8ea6da" stopOpacity="0.55" />
          <stop offset="0.86" stopColor="#a9bbe4" stopOpacity="0.16" />
          <stop offset="1" stopColor="#a9bbe4" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${id}-glow`}>
          <stop offset="0.3" stopColor="#dfe9ff" stopOpacity="0.13" />
          <stop offset="0.62" stopColor="#bcd0fb" stopOpacity="0.045" />
          <stop offset="1" stopColor="#bcd0fb" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle r="230" fill={`url(#${id}-glow)`} opacity={glow} />
      <path d={d} fill={`url(#${id}-face)`} />
      <path d={d} fill={`url(#${id}-shade)`} />
    </svg>
  );
}

/** The painting: sky, clouds and the figure on the rock. The moon is drawn over it. */
export function Hero({ t, push, dive = 0, evening = 0, moon }: { t: number; push: number; dive?: number; evening?: number; moon?: { x: number; y: number; size: number; rise: number } }) {
  const layer = (depth: number, origin = "62% 48%"): CSSProperties => ({ ...full, transformOrigin: origin, transform: `scale(${1 + push * depth + dive * depth})` });
  const lamp = moon && <div style={{ ...layer(0.5), opacity: clamp(moon.rise * 1.6) }}><div style={{ position: "absolute", left: moon.x - moon.size / 2, top: moon.y - moon.size / 2 + (1 - moon.rise) * 150 }}><Moon size={moon.size} id={`hero${evening > 0 ? 2 : 1}`} glow={0.8 + evening * 0.4} /></div></div>;
  return (
    <div style={{ ...full, overflow: "hidden", background: "#0b48a4" }}>
      <div style={layer(0.4)}><Img src={paint("sky")} style={{ ...full }} /></div>
      {!evening && lamp}
      <div style={layer(0.75)}><Img src={paint("clouds")} style={{ ...full, width: 1944, left: -t * 2 }} /></div>
      <div style={layer(1.45, "60% 34%")}><Img src={paint("figure")} style={{ position: "absolute", left: 0, top: 330, width: 870 }} /></div>
      {evening > 0 && (
        <>
          <div style={{ ...full, opacity: evening * 0.6, mixBlendMode: "soft-light", background: "linear-gradient(to top, #ff9d57 0%, #ffbd8c 30%, #a9a0c4 58%, #4a5a9c 100%)" }} />
          <div style={{ ...full, opacity: evening * 0.5, mixBlendMode: "multiply", background: "linear-gradient(to top, #ffd2ab 0%, #fff1e4 38%, #c3cbe6 100%)" }} />
          {lamp}
        </>
      )}
    </div>
  );
}

/**
 * The clouds, cut from the painted day sky at four times its size. Three planes: `far` is hazy, `mid` is sharp,
 * `near` is out of focus. Each cloud has its own depth, so they grow and part at different speeds.
 */
type Plane = "far" | "mid" | "near";
export const DECK: { p: Plane; x: number; y: number; z: number; w: number; flip?: boolean }[] = [
  { p: "far", x: -900, y: 520, z: 5.2, w: 5200 },
  { p: "far", x: 1500, y: 260, z: 4.8, w: 5400, flip: true },
  { p: "far", x: -300, y: -900, z: 4.5, w: 5600, flip: true },
  { p: "mid", x: 1150, y: 420, z: 3.5, w: 4300 },
  { p: "mid", x: -1350, y: 300, z: 3.1, w: 4200, flip: true },
  { p: "mid", x: 500, y: -900, z: 2.9, w: 4300 },
  { p: "mid", x: -500, y: 900, z: 2.5, w: 4200 },
  { p: "near", x: 1500, y: 700, z: 2.1, w: 3600, flip: true },
  { p: "near", x: -2100, y: -1150, z: 2.9, w: 3400 },
  { p: "near", x: -1300, y: 900, z: 1.7, w: 3600 },
];
export const START = 1.62, PEAK = 0.16;
export const dive = (t: number, open: number) => dolly(t, open - START, open - PEAK);
export function Dive({ t, open, warm = 0 }: { t: number; open: number; warm?: number }) {
  if (t < open - START || t > open + 1.4) return null;
  const c = dive(t, open) * 4.7;
  // The lens tips down into the bank: the clouds come up from under the frame, the near ones faster.
  const tip = 1 - fade(t, open - START, open - 0.42);
  const veil = fade(t, open - 0.44, open - 0.12) * (1 - fade(t, open - 0.06, open + 0.34));
  const clouds = (plane: Plane) => plane === "far" && t > open - 0.08 ? null : DECK.map((d, i) => {
    if (d.p !== plane) return null;
    const depth = d.z - c;
    if (depth < 0.16) return null;
    const s = 1 / depth, x = d.x * s, y = d.y * s + tip * tip * (760 + 620 * s);
    const w = d.w * s, h = w * RATIO;
    if (Math.abs(x) > 960 + w / 2 || Math.abs(y) > 540 + h / 2) return null;
    return <Img key={i} src={paint(d.p)} style={{ position: "absolute", left: 960 - d.w / 2, top: 540 - (d.w * RATIO) / 2, width: d.w, opacity: fade(depth, 0.16, 0.5), transform: `translate(${x}px, ${y}px) scale(${d.flip ? -s : s}, ${s})` }} />;
  });
  return (
    <div style={{ ...full, overflow: "hidden" }}>
      {/* On the way out the windows sink into the painted sky first, so the clouds never fight with white panels. */}
      {warm > 0 && t < open - 0.08 && <Img src={paint("sky")} style={{ ...full, opacity: fade(t, open - 1.4, open - 0.88) }} />}
      {clouds("far")}
      <div style={{ ...full, opacity: veil, background: warm ? "radial-gradient(ellipse at 50% 48%, #fff3e4 0%, #f6dfcf 55%, #d9cfe0 100%)" : "radial-gradient(ellipse at 50% 48%, #fbf6ec 0%, #e6ecf7 55%, #c4d5ef 100%)" }} />
      {clouds("mid")}
      {clouds("near")}
    </div>
  );
}
/** Height over width of the cut cloud bank. */
export const RATIO = 0.2276;

/** The app's own day sky, far behind the windows. */
export function DaySky({ x, y, t }: { x: number; y: number; t: number }) {
  return (
    <div style={{ ...full, overflow: "hidden", background: "#1d4a9f" }}>
      <Img src={staticFile("v3/paint/day.jpg")} style={{ position: "absolute", width: 2480, height: 1395, left: -110 - x - t * 2, top: -150 - y }} />
      <div style={{ ...full, background: "linear-gradient(180deg, rgba(14,38,92,.42) 0%, rgba(14,38,92,.1) 24%, rgba(14,38,92,0) 55%)" }} />
    </div>
  );
}

/** One cloud crossed between two windows, on the plane it belongs to. */
export function PassingCloud({ plane, flip, x, y, w, opacity }: { plane: Plane; opacity: number; flip?: boolean; x: number; y: number; w: number }) {
  if (Math.abs(x) > 960 + w / 2 || Math.abs(y) > 540 + (w * RATIO) / 2) return null;
  return <Img src={paint(plane)} style={{ position: "absolute", left: 960 + x - w / 2, top: 540 + y - (w * RATIO) / 2, width: w, opacity, transform: flip ? "scaleX(-1)" : undefined }} />;
}
