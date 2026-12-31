import type { ReactNode } from "react";
import { OffthreadVideo, Sequence, staticFile } from "remotion";
import { clamp, fade, mix } from "../v3/motion";
import { FPS, SHOT } from "../v3/time";
import { Frame, PhoneBody, Pointer, W, aside, clip } from "../v4/stage";
import takes from "./takes.json";

/** Both screens were filmed together. The desktop plays this much later, so the eye sees the phone first and its mirror after. */
const MIRROR = 0.32;
const screen = (name: "gd" | "gp", late = 0) => (
  <Sequence from={Math.round((takes[name].zero + late) * FPS)} durationInFrames={takes[name].frames} layout="none"><OffthreadVideo muted src={staticFile(`v5/ui/${name}.mp4`)} style={{ width: "100%", height: "100%", display: "block" }} /></Sequence>
);

const taps = (takes.gp.events as { type: string; t: number; x?: number; y?: number }[]).filter((e) => e.type === "tap");
const Disc = ({ x, y, size, scale, opacity, style }: { x: number; y: number; size: number; scale: number; opacity: number; style: object }): ReactNode => <div style={{ position: "absolute", left: x - size / 2, top: y - size / 2, width: size, height: size, boxSizing: "border-box", borderRadius: "50%", opacity, transform: `scale(${scale})`, ...style }} />;

/** A finger on the glass: it comes down, presses, and a circle spreads from the point of contact. */
function Tap({ t, at, x, y }: { t: number; at: number; x: number; y: number }) {
  if (t < at - 0.3 || t > at + 0.75) return null;
  const down = fade(t, at - 0.3, at - 0.04), up = fade(t, at + 0.14, at + 0.36), wave = 1 - (1 - clamp((t - at) / 0.7)) ** 3;
  return (
    <>
      {t >= at && <Disc x={x} y={y} size={176} scale={0.26 + 0.74 * wave} opacity={(1 - wave) ** 0.8} style={{ background: "rgba(43,98,196,.3)", border: "4px solid #2b62c4", boxShadow: "0 0 0 3px #fff, inset 0 0 0 2px rgba(255,255,255,.8)" }} />}
      <Disc x={x} y={y} size={50} scale={1.45 - 0.55 * down + 0.2 * up} opacity={down * (1 - up)} style={{ background: "rgba(13,31,71,.34)", border: "3px solid #fff", boxShadow: "0 3px 14px rgba(8,20,55,.45)" }} />
    </>
  );
}

/** Approve from the phone: the tap is on the phone, the desktop follows. Nothing touches the desktop. */
export function Approve({ x, y, t }: { x: number; y: number; t: number }) {
  const u = aside(t), open = fade(t, SHOT.phone - 0.06, SHOT.phone + 0.14);
  return (
    <>
      <div style={{ position: "absolute", left: 0, top: 0, transformOrigin: "0 0", transform: `translate(${x - 236 * u}px, ${y}px) scale(${mix(1, 1120 / W, u)})` }}>
        <Frame x={0} y={0}>
          {open < 1 && <div style={{ position: "absolute", inset: 0 }}>{clip("f")}<Pointer name="f" t={t} k={W / 1040} /></div>}
          {open > 0 && <div style={{ position: "absolute", inset: 0, opacity: open }}>{screen("gd", MIRROR)}</div>}
        </Frame>
      </div>
      {t > SHOT.phone - 0.1 && (
        <PhoneBody x={x + 592} y={y} t={t}>
          {screen("gp")}
          {taps.map((e) => <Tap key={e.t} t={t} at={e.t} x={e.x!} y={e.y!} />)}
        </PhoneBody>
      )}
    </>
  );
}
