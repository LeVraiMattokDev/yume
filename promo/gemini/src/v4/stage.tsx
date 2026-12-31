import type { ReactNode } from "react";
import { OffthreadVideo, Sequence, spring, staticFile } from "remotion";
import { DaySky, PassingCloud, dive, full } from "../v3/art";
import { GLIDE, bezier, clamp, fade, glide, mix, spr } from "../v3/motion";
import takes from "../v3/takes.json";
import { DROP, FPS, SHOT } from "../v3/time";

export type Name = keyof typeof takes;
type Event = { type: string; name?: string; t: number; dur?: number; x?: number; y?: number; from?: P; c1?: P; c2?: P };
type P = { x: number; y: number };

export const clip = (name: Name) => {
  const from = Math.round(takes[name].zero * FPS);
  return <Sequence from={from} durationInFrames={takes[name].frames} layout="none"><OffthreadVideo muted src={staticFile(`v3/ui/${name}.mp4`)} style={{ width: "100%", height: "100%", display: "block" }} /></Sequence>;
};

/** Where every window hangs in the sky, and what the camera leans towards while it is there. */
export const W = 1344;
const H = 840;
const STOPS = [
  { at: DROP - 0.3, x: 0, y: 0, push: 0.05, lean: [30, -12] },
  { at: SHOT.results, x: 2050, y: 0, push: 0.045, lean: [-24, -14] },
  { at: SHOT.agents, x: 2050, y: 1330, push: 0.055, lean: [-46, -10] },
  { at: SHOT.code, x: 4100, y: 1330, push: 0.05, lean: [40, 0] },
  { at: SHOT.usage, x: 4100, y: 0, push: 0.04, lean: [22, -8] },
  { at: SHOT.mcp, x: 6150, y: 0, push: 0.05, lean: [-26, 6] },
  // The phone joins the window that is already there: the camera stays.
  { at: SHOT.phone, x: 6150, y: 0, push: 0.03, lean: [16, 0] },
] as const;
/** Moves start just before the beat, so that the fastest instant falls on it. */
const LEAD = 3 / GLIDE;

const far = (a: P, b: P) => a.x !== b.x || a.y !== b.y;

export function camera(t: number) {
  let x = 0, y = 0, z = 1;
  STOPS.forEach((s, i) => {
    const p = STOPS[i - 1], n = STOPS[i + 1];
    const here = i === 0 ? 1 : glide(t, s.at - LEAD), gone = n ? glide(t, n.at - LEAD) : 0;
    if (p && far(p, s)) { x += (s.x - p.x) * here; y += (s.y - p.y) * here; z -= 0.42 * here * (1 - here); }
    // A slow push for as long as the shot lasts, released by the next move.
    const lean = spr(t, s.at + 0.05, "slow") * here * (1 - gone), slow = 1 - Math.exp(-Math.max(0, t - s.at) / 2.6);
    z += s.push * slow * here * (1 - gone); x += s.lean[0] * lean; y += s.lean[1] * lean;
  });
  return { x, y, z };
}

export function Pointer({ name, t, k }: { name: Name; t: number; k: number }) {
  const events = takes[name].events as Event[], moves = events.filter((e) => e.type === "move"), clicks = events.filter((e) => e.type === "click");
  if (!moves.length) return null;
  let p: P = moves[0]!.from!;
  for (const m of moves) if (t >= m.t) p = bezier(m.from!, m.c1!, m.c2!, { x: m.x!, y: m.y! }, clamp((t - m.t) / m.dur!));
  const last = clicks.filter((c) => t >= c.t - 0.07).at(-1), typing = events.find((e) => e.type === "type"), typed = events.find((e) => e.name === "typed");
  const hide = typing && typed ? spr(t, typing.t) * (1 - spr(t, typed.t - 0.12)) : 0;
  const press = last ? spr(t, last.t - 0.07) * (1 - spr(t, last.t + 0.05)) : 0, ring = last ? spr(t, last.t, "travel") : 0;
  return (
    <>
      {last && ring < 0.995 && <div style={{ position: "absolute", left: last.x! * k - 34, top: last.y! * k - 34, width: 68, height: 68, borderRadius: "50%", border: "3px solid #2b62c4", opacity: 0.6 * (1 - ring), transform: `scale(${0.3 + 0.7 * ring})` }} />}
      <svg width={36} height={43} viewBox="0 0 34 40" style={{ position: "absolute", left: p.x * k - 5, top: p.y * k - 4, opacity: 1 - hide, transform: `scale(${1 - 0.17 * press})`, transformOrigin: "5px 4px", filter: "drop-shadow(0 3px 4px rgba(8,20,55,.4))" }}>
        <path d="M5 4v25.2l6.3-5.9 4.3 10 5-2.1-4.3-9.9h8.7z" fill="#0d1f47" stroke="#fff" strokeWidth={2.2} strokeLinejoin="round" />
      </svg>
    </>
  );
}

/** Light falls from above: a thin contact line, then a soft pool, then a wide and very light halo on every side. */
const shadow = "0 2px 6px rgba(6,20,58,.16), 0 22px 48px rgba(6,20,58,.24), 0 56px 150px 6px rgba(6,20,58,.42)";
export function Frame({ x, y, children }: { x: number; y: number; children: ReactNode }) {
  return (
    <div style={{ position: "absolute", left: x - W / 2, top: y - H / 2, width: W, height: H }}>
      <div style={{ position: "absolute", inset: 0, borderRadius: 24, boxShadow: shadow }} />
      <div style={{ position: "absolute", inset: 0, borderRadius: 24, overflow: "hidden", background: "#2457b8" }}>{children}</div>
      <div style={{ position: "absolute", inset: -1, borderRadius: 25, border: "2px solid rgba(247,249,253,.42)" }} />
    </div>
  );
}

/** The phone lands like an object: a spring with a hair of overshoot (2%). Everything else in the film is damped past any bounce. */
const land = (t: number, at: number) => (t <= at ? 0 : spring({ frame: (t - at) * FPS, fps: FPS, config: { damping: 13, stiffness: 70, mass: 1 } }));

/** How far the last window has moved aside for the phone. */
export const aside = (t: number) => glide(t, SHOT.phone - 0.3, 10);

/** The last window: it slides to the left and shrinks to make room, opens the thread, and the phone springs in from the right. */
export type Shot = (p: { x: number; y: number; t: number }) => ReactNode;
function Desk({ x, y, t }: Parameters<Shot>[0]) {
  const u = aside(t), open = fade(t, SHOT.phone - 0.06, SHOT.phone + 0.14);
  return (
    <>
      <div style={{ position: "absolute", left: 0, top: 0, transformOrigin: "0 0", transform: `translate(${x - 236 * u}px, ${y}px) scale(${mix(1, 1120 / W, u)})` }}>
        <Frame x={0} y={0}>
          {open < 1 && <div style={{ position: "absolute", inset: 0 }}>{clip("f")}<Pointer name="f" t={t} k={W / 1040} /></div>}
          {open > 0 && <div style={{ position: "absolute", inset: 0, opacity: open }}>{clip("gd")}</div>}
        </Frame>
      </div>
      {t > SHOT.phone - 0.1 && <Phone x={x + 592} y={y} t={t} />}
    </>
  );
}

/** A plain phone body around the real mobile interface, which leaves room for the status bar by itself. */
export function PhoneBody({ x, y, t, children }: { x: number; y: number; t: number; children: ReactNode }) {
  const w = 390, h = 844, b = 13, k = 0.985, come = 1 - land(t, SHOT.phone - 0.1);
  return (
    <div style={{ position: "absolute", left: x - w / 2 - b, top: y - h / 2 - b, width: w + b * 2, height: h + b * 2, transform: `translateX(${come * 760}px) rotate(${come * 5}deg) scale(${k})` }}>
      {[[-3, 176, 34], [-3, 236, 62], [-3, 312, 62], [w + b * 2 - 1, 256, 96]].map(([l, top, height]) => <div key={`${l}-${top}`} style={{ position: "absolute", left: l, top, width: 4, height, borderRadius: 2, background: "#1a1f2b" }} />)}
      <div style={{ position: "absolute", inset: 0, borderRadius: 66, background: "linear-gradient(145deg, #59617a 0%, #232938 18%, #151925 60%, #3b4359 100%)", boxShadow: shadow }} />
      <div style={{ position: "absolute", inset: 3, borderRadius: 63, background: "#05070c" }} />
      <div style={{ position: "absolute", left: b, top: b, width: w, height: h, borderRadius: 53, overflow: "hidden", background: "#1450b4" }}>
        {children}
        <div className="font-sans" style={{ position: "absolute", left: 38, top: 15, fontSize: 16, fontWeight: 600, color: "#fff" }}>9:41</div>
        <svg width={50} height={14} viewBox="0 0 50 14" style={{ position: "absolute", right: 30, top: 19 }} fill="#fff">
          {[0, 1, 2, 3].map((i) => <rect key={i} x={i * 4.6} y={9 - i * 2.6} width={3} height={4 + i * 2.6} rx={1} />)}
          <rect x={24.6} y={1.6} width={20} height={10.8} rx={3.4} fill="none" stroke="#fff" strokeOpacity={0.6} strokeWidth={1.2} />
          <rect x={26.4} y={3.4} width={14.4} height={7.2} rx={1.9} /><rect x={46} y={5} width={1.8} height={4} rx={0.9} fillOpacity={0.6} />
        </svg>
        <div style={{ position: "absolute", left: w / 2 - 50, top: 12, width: 100, height: 28, borderRadius: 14, background: "#05070c" }} />
        <div style={{ position: "absolute", left: w / 2 - 62, bottom: 7, width: 124, height: 4.5, borderRadius: 3, background: "rgba(13,31,71,.55)" }} />
      </div>
    </div>
  );
}

function Phone({ x, y, t }: { x: number; y: number; t: number }) {
  const events = takes.gp.events as Event[], tap = events.filter((e) => e.type === "tap" && t >= e.t - 0.14).at(-1);
  const press = tap ? spr(t, tap.t - 0.14) * (1 - spr(t, tap.t + 0.06)) : 0, ring = tap ? spr(t, tap.t, "travel") : 0;
  return (
    <PhoneBody x={x} y={y} t={t}>
      {clip("gp")}
      {tap && <div style={{ position: "absolute", left: tap.x! - 27, top: tap.y! - 27, width: 54, height: 54, borderRadius: "50%", background: "rgba(19,45,105,.26)", border: "2px solid rgba(255,255,255,.85)", boxShadow: "0 2px 10px rgba(8,20,55,.3)", opacity: Math.max(press, 0.7 * (1 - ring)) * (t < tap.t + 0.6 ? 1 : 0), transform: `scale(${1.15 - 0.25 * press + 0.35 * ring})` }} />}
    </PhoneBody>
  );
}

/**
 * Clouds that hang between two stops, on three planes: one behind the windows, two in front. `k` is how fast a plane
 * goes by compared with the windows, and also how much it answers when the camera pulls back.
 */
const PLANES = [{ plane: "far", k: 0.45, w: 2300, dx: 260, dy: 150 }, { plane: "mid", k: 1.45, w: 2500, dx: -420, dy: 330 }, { plane: "near", k: 2.5, w: 3000, dx: 520, dy: 430 }] as const;
function Passing({ t, c, planes }: { t: number; c: { x: number; y: number; z: number }; planes: readonly (typeof PLANES)[number][] }) {
  return planes.flatMap((l) => STOPS.slice(1).map((s, i) => {
    const p = STOPS[i]!; if (!far(p, s)) return null;
    const across = p.x !== s.x, flip = (i + (l.plane === "mid" ? 1 : 0)) % 2 === 1, z = 1 + (c.z - 1) * l.k, side = flip ? -1 : 1;
    // The far plane is slow and would come to rest behind the titles: it is only there during its own flight.
    const on = glide(t, s.at - LEAD), show = l.plane === "far" ? clamp(on * (1 - on) * 7) : 1;
    if (show === 0) return null;
    return <PassingCloud key={`${l.plane}${i}`} opacity={show} plane={l.plane} flip={flip} w={l.w * z} x={(((p.x + s.x) / 2 - c.x) * l.k + (across ? 0 : l.dx * side)) * z} y={(((p.y + s.y) / 2 - c.y) * l.k * 0.9 + (across ? l.dy : 0)) * z} />;
  }));
}

export function Stage({ t, Last = Desk }: { t: number; Last?: Shot }) {
  const c = camera(t), b = camera(t - 1 / FPS), vx = c.x - b.x, vy = c.y - b.y;
  // The shutter: at full speed the picture smears along its path, at rest it is untouched.
  const sx = Math.max(0, Math.abs(vx) - 6) * 0.17, sy = Math.max(0, Math.abs(vy) - 6) * 0.17, moving = sx + sy > 0.4;
  const near = (x: number, y: number) => Math.abs(x - c.x) < 1900 && Math.abs(y - c.y) < 1250;
  const arrive = dive(t, DROP), away = spr(t, SHOT.leave + 0.1, "slow");
  const windows: { name: Name; stop: number; css: number }[] = [{ name: "a", stop: 0, css: 1000 }, { name: "b", stop: 1, css: 1200 }, { name: "c", stop: 2, css: 1000 }, { name: "d", stop: 3, css: 1120 }, { name: "e", stop: 4, css: 1200 }];
  return (
    <div style={{ ...full, overflow: "hidden" }}>
      <DaySky x={c.x * 0.042} y={c.y * 0.075} t={t} />
      {moving && <svg width={0} height={0} style={{ position: "absolute" }}><filter id="shutter" x="0" y="0" width="1920" height="1080" filterUnits="userSpaceOnUse"><feGaussianBlur stdDeviation={`${sx.toFixed(2)} ${sy.toFixed(2)}`} /></filter></svg>}
      <div style={{ ...full, filter: moving ? "url(#shutter)" : undefined }}>
        <Passing t={t} c={c} planes={PLANES.slice(0, 1)} />
        <div style={{ position: "absolute", left: 960, top: 598, transformOrigin: "0 0", transform: `scale(${c.z * (0.4 + 0.6 * arrive) * (1 + away * 0.5)}) translate(${-c.x}px, ${-c.y}px)` }}>
          {windows.map((w) => near(STOPS[w.stop]!.x, STOPS[w.stop]!.y) && <Frame key={w.name} x={STOPS[w.stop]!.x} y={STOPS[w.stop]!.y}>{clip(w.name)}<Pointer name={w.name} t={t} k={W / w.css} /></Frame>)}
          {near(STOPS[6].x, STOPS[6].y) && <Last x={STOPS[6].x} y={STOPS[6].y} t={t} />}
        </div>
        {/* The clouds in front move aside with the last window, so they do not cover its corner. */}
        <Passing t={t} c={{ ...c, x: c.x + 330 * aside(t) }} planes={PLANES.slice(1)} />
      </div>
    </div>
  );
}
