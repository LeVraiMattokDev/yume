import type { CSSProperties } from "react";
import { Img, staticFile } from "remotion";
import { clamp, fade, spr } from "./motion";

const paint = (name: string) => staticFile(`v2/paint/${name}.png`);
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

/** A sheet of paper: four clean edges, a light bend, one shadow side. */
function Sheet({ x, y, w, turn, tilt, id }: { x: number; y: number; w: number; turn: number; tilt: number; id: string }) {
  return (
    <svg width={w} height={w * 1.3} viewBox="0 0 100 130" style={{ position: "absolute", left: x, top: y, overflow: "visible", transform: `perspective(900px) rotate(${turn}deg) rotateY(${tilt}deg) rotateX(${tilt * 0.6}deg)` }}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.55" stopColor="#f6f3ec" />
          <stop offset="1" stopColor="#cfd8ea" />
        </linearGradient>
      </defs>
      <path d="M4 8 Q50 -4 96 6 Q92 66 98 124 Q50 134 2 126 Q8 66 4 8 Z" fill={`url(#${id})`} />
    </svg>
  );
}

/** The painting: sky, clouds and the figure on the rock. The moon and the sheets are drawn over it. */
export function Hero({ t, push, dive = 0, evening = 0, moon }: { t: number; push: number; dive?: number; evening?: number; moon?: { x: number; y: number; size: number; rise: number } }) {
  const layer = (depth: number, origin = "62% 48%"): CSSProperties => ({ ...full, transformOrigin: origin, transform: `scale(${1 + push * depth + dive * depth})` });
  const drift = Math.sin(t * 0.7), sway = Math.sin(t * 0.55 + 1.3);
  const lamp = moon && <div style={{ ...layer(0.5), opacity: clamp(moon.rise * 1.6) }}><div style={{ position: "absolute", left: moon.x - moon.size / 2, top: moon.y - moon.size / 2 + (1 - moon.rise) * 150 }}><Moon size={moon.size} id={`hero${evening > 0 ? 2 : 1}`} glow={0.8 + evening * 0.4} /></div></div>;
  return (
    <div style={{ ...full, overflow: "hidden", background: "#0b48a4" }}>
      <div style={layer(0.4)}><Img src={paint("sky")} style={{ ...full }} /></div>
      {!evening && lamp}
      <div style={layer(0.75)}><Img src={paint("clouds")} style={{ ...full, width: 1944, left: -t * 2 }} /></div>
      <div style={layer(1.3)}>
        <Sheet id="s1" x={566 + t * 9} y={250 - t * 6 + drift * 6} w={74} turn={24 + drift * 5} tilt={24 + sway * 9} />
        <Sheet id="s2" x={690 + t * 6} y={520 - t * 4 + sway * 5} w={46} turn={-22 + sway * 6} tilt={-30 + drift * 8} />
      </div>
      <div style={layer(1.45, "60% 34%")}><Img src={paint("figure")} style={{ ...full }} /></div>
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

/** One painted cloud bank, at ten depths. The camera flies through them, so each one grows and leaves by the side it is on. */
const DECK: { x: number; y: number; z: number; w: number; flip?: boolean }[] = [
  { x: -330, y: 420, z: 3.1, w: 2700 },
  { x: 420, y: 330, z: 2.8, w: 2900, flip: true },
  { x: 560, y: -330, z: 2.4, w: 2700 },
  { x: -640, y: -260, z: 2.2, w: 2800, flip: true },
  { x: -420, y: 210, z: 1.86, w: 2800 },
  { x: 520, y: 60, z: 1.7, w: 2900, flip: true },
  { x: -160, y: -230, z: 1.5, w: 3000 },
  { x: 260, y: 330, z: 1.4, w: 2900, flip: true },
  { x: -560, y: 90, z: 1.2, w: 2900 },
  { x: 600, y: -90, z: 1.1, w: 2900, flip: true },
];
export function Dive({ t, open, warm = 0 }: { t: number; open: number; warm?: number }) {
  if (t < open - 1.55 || t > open + 0.95) return null;
  // Slow at first, then drawn in; past the opening beat the spring lets the speed go.
  const u = spr(t, open - 1.55, "slow") * 1.9 + spr(t, open - 0.42, "travel") * 2.35;
  const veil = fade(t, open - 0.62, open - 0.14) * (1 - fade(t, open - 0.04, open + 0.42));
  return (
    <div style={{ ...full, overflow: "hidden" }}>
      {/* On the way out the windows sink into the painted sky first, so the clouds never fight with white panels. */}
      {warm > 0 && t < open - 0.08 && <Img src={paint("sky")} style={{ ...full, opacity: fade(t, open - 1.4, open - 0.88) }} />}
      <div style={{ ...full, opacity: veil, background: warm ? "radial-gradient(ellipse at 50% 48%, #fff3e4 0%, #f6dfcf 55%, #d9cfe0 100%)" : "radial-gradient(ellipse at 50% 48%, #fbf6ec 0%, #e6ecf7 55%, #c4d5ef 100%)" }} />
      {DECK.map((c, i) => {
        const depth = c.z + 0.75 - u;
        if (depth < 0.12) return null;
        const s = 0.8 / depth;
        return <Img key={i} src={paint("bank")} style={{ position: "absolute", left: 960 - c.w / 2, top: 540 - c.w * 0.11, width: c.w, opacity: fade(s, 0.2, 0.34) * (1 - fade(s, 3.4, 6)), transform: `translate(${c.x * s * 1.5}px, ${c.y * s * 1.5}px) scale(${c.flip ? -s : s}, ${s})` }} />;
      })}
    </div>
  );
}

/** The app's own day sky, far behind the windows. */
export function DaySky({ x, y, t }: { x: number; y: number; t: number }) {
  return (
    <div style={{ ...full, overflow: "hidden", background: "#1d4a9f" }}>
      <Img src={staticFile("assets/day.jpg")} style={{ position: "absolute", width: 2480, height: 1395, left: -110 - x - t * 2, top: -150 - y }} />
      <div style={{ ...full, background: "linear-gradient(180deg, rgba(14,38,92,.42) 0%, rgba(14,38,92,.1) 24%, rgba(14,38,92,0) 55%)" }} />
    </div>
  );
}

/** A painted cloud close to the lens, crossed between two windows. */
export function NearCloud({ flip, x, y, w }: { flip?: boolean; x: number; y: number; w: number }) {
  if (Math.abs(x) > 960 + w / 2 || Math.abs(y) > 540 + w * 0.12) return null;
  return <Img src={paint("bank")} style={{ position: "absolute", left: 960 + x - w / 2, top: 540 + y - w * 0.11, width: w, transform: flip ? "scaleX(-1)" : undefined }} />;
}
