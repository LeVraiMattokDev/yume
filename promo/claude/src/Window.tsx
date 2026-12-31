import { OffthreadVideo, Sequence, staticFile } from "remotion";
import takes from "./takes.json";
import { clamp, follow, ramp, smooth, spring, type Key } from "./motion";
import { CUT, FPS, T0 } from "./time";

type Event = { type: string; t: number; x?: number; y?: number; dur?: number; name?: string };
type Take = { at: number; dur: number; events: Event[] };
const TAKES = takes as unknown as Record<string, Take>;

type Box = { x: number; y: number; w: number; h: number; r: number };
const WIDE: Box = { x: 220, y: 206, w: 1480, h: 832, r: 26 };
export const MOON = { x: 1130, y: 318, d: 250 };

/** One window for the whole film: it changes shape between scenes instead of being replaced. */
const FRAME: Key<Box>[] = [
  { t: 0, x: 420, y: 330, w: 1080, h: 607, r: 26 },
  { t: T0 - 0.12, w: 7, ...rename(WIDE) },
  { t: 13.95, w: 7, ...rename({ x: 220, y: 226, w: 1480, h: 772, r: 26 }) },
  { t: CUT.agents - 0.12, w: 9, ...rename({ x: 1010, y: 185, w: 686, h: 710, r: 26 }) },
  { t: CUT.code - 0.12, w: 9, ...rename(WIDE) },
  { t: CUT.code + 0.62, w: 7, ...rename({ x: 446, y: 206, w: 1028, h: 832, r: 26 }) },
  { t: CUT.usage - 0.12, w: 9, ...rename(WIDE) },
  { t: CUT.phone - 0.1, w: 9, ...rename({ x: 120, y: 262, w: 1260, h: 730, r: 26 }) },
  { t: CUT.leave, w: 8.5, ...rename({ x: MOON.x - MOON.d / 2, y: MOON.y - MOON.d / 2, w: MOON.d, h: MOON.d, r: MOON.d / 2 }) },
] as never;
// `w` is both a width and a spring speed: widths travel under another name.
function rename({ w, ...rest }: Box) {
  return { ...rest, width: w };
}
const frameAt = (t: number): Box => {
  const keys = FRAME.map((k: any) => ({ width: k.width ?? 1080, ...k, w: k.width === undefined ? 9 : k.w }));
  const b = follow(t, keys as never, ["x", "y", "width", "h", "r"] as const);
  return { x: b.x, y: b.y, w: b.width, h: b.h, r: b.r };
};

type Cam = { cx: number; cy: number; z: number };
type Clip = { name: string; css: [number, number]; out: number; cam: Key<Cam>[] };
/** Where the camera looks inside each recording, in the app's own pixels. */
const CLIPS: Clip[] = [
  {
    name: "t1", css: [1440, 810], out: CUT.compare + 0.2,
    cam: [
      { t: 0, cx: 720, cy: 405, z: 1.028 },
      { t: T0 + 0.75, w: 5.5, cx: 385, cy: 226, z: 1.84 },
      { t: 6.15, w: 5.5, cx: 800, cy: 560, z: 1.72 },
      { t: 9.6, w: 5, cx: 790, cy: 620, z: 1.95 },
    ],
  },
  {
    name: "t2", css: [1440, 810], out: 14.2,
    cam: [
      { t: 0, cx: 852, cy: 405, z: 1.22 },
      { t: CUT.compare + 0.05, w: 4, cx: 845, cy: 322, z: 1.62 },
    ],
  },
  {
    name: "t3", css: [1440, 810], out: CUT.agents + 0.2,
    cam: [
      { t: 0, cx: 852, cy: 330, z: 1.4 },
      { t: 13.95, w: 6, cx: 852, cy: 393.5, z: 1.256 },
    ],
  },
  {
    name: "t4", css: [800, 450], out: CUT.code + 0.2,
    cam: [
      { t: 0, cx: 131, cy: 200, z: 2.62 },
      { t: CUT.agents + 0.25, w: 3, cx: 131, cy: 294, z: 2.62 },
    ],
  },
  {
    name: "t5", css: [1440, 810], out: CUT.usage + 0.2,
    cam: [
      { t: 0, cx: 852, cy: 332, z: 1.256 },
      { t: CUT.code + 0.55, w: 6.5, cx: 1153, cy: 466, z: 1.84 },
      { t: 23.05, w: 6, cx: 1153, cy: 232, z: 1.84 },
    ],
  },
  {
    name: "t6", css: [1440, 810], out: CUT.mcp + 0.2,
    cam: [
      { t: 0, cx: 720, cy: 405, z: 1.03 },
      { t: CUT.usage + 0.35, w: 3, cx: 720, cy: 405, z: 1.075 },
    ],
  },
  {
    name: "t7", css: [1440, 810], out: CUT.phone + 0.2,
    cam: [
      { t: 0, cx: 720, cy: 405, z: 1.12 },
      { t: CUT.mcp + 0.05, w: 4, cx: 720, cy: 405, z: 1.3 },
    ],
  },
  {
    name: "t8d", css: [1440, 810], out: 99,
    cam: [
      { t: 0, cx: 852, cy: 330, z: 1.2 },
      { t: CUT.phone, w: 5, cx: 852, cy: 352, z: 1.46 },
    ],
  },
];

const ease = (u: number) => (u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2);
/** The pointer follows the very moves and clicks sent to the app while it was filmed. */
function pointer(take: Take, t: number) {
  let x = 0, y = 0, known = false;
  const moves = take.events.filter((e) => e.type === "move");
  for (const [i, m] of moves.entries()) {
    if (i === 0) { x = m.x! + 150; y = m.y! + 110; }
    if (t < m.t) break;
    known = true;
    const u = ease(clamp((t - m.t) / m.dur!));
    x += (m.x! - x) * u;
    y += (m.y! - y) * u;
  }
  const clicks = take.events.filter((e) => e.type === "click" || e.type === "tap");
  const last = clicks.filter((c) => t >= c.t - 0.09).at(-1);
  return { x, y, known: known || moves.length > 0, since: last ? t - last.t : 99, last };
}

function Pointer({ take, t, z, px }: { take: Take; t: number; z: number; px: (x: number, y: number) => [number, number] }) {
  if (!take.events.some((e) => e.type === "move")) return null;
  const p = pointer(take, t);
  const first = take.events.find((e) => e.type === "move")!.t;
  const typing = take.events.find((e) => e.type === "type");
  const typed = take.events.find((e) => e.name === "typed");
  const hide = typing && typed ? ramp(t, typing.t, typing.t + 0.12) * (1 - ramp(t, typed.t - 0.1, typed.t + 0.05)) : 0;
  const [x, y] = px(p.x, p.y);
  const press = p.since < 0 ? ramp(p.since, -0.09, 0) : 1 - spring(p.since, 22, 0.6);
  return (
    <>
      {p.last && p.since >= 0 && p.since < 0.5 && (() => { const [cx, cy] = px(p.last!.x!, p.last!.y!); const u = p.since / 0.5; const d = 26 + 54 * smooth(u); return <div style={{ position: "absolute", left: cx - d / 2, top: cy - d / 2, width: d, height: d, borderRadius: "50%", border: "3px solid #2b62c4", opacity: 0.55 * (1 - u) }} />; })()}
      <svg width={34} height={40} viewBox="0 0 34 40" style={{ position: "absolute", left: x - 5, top: y - 4, opacity: ramp(t, first - 0.25, first) * (1 - hide), transform: `scale(${1 - 0.16 * press})`, transformOrigin: "5px 4px", filter: "drop-shadow(0 3px 4px rgba(8,20,55,.38))" }}>
        <path d="M5 4v25.2l6.3-5.9 4.3 10 5-2.1-4.3-9.9h8.7z" fill="#0d1f47" stroke="#fff" strokeWidth={2.2} strokeLinejoin="round" />
      </svg>
    </>
  );
}

function View({ clip, t, box }: { clip: Clip; t: number; box: Box }) {
  const take = TAKES[clip.name];
  if (t < take.at || t > clip.out) return null;
  const c = follow(t, clip.cam, ["cx", "cy", "z"] as const);
  const [w, h] = clip.css;
  const z = Math.max(c.z, box.w / w, box.h / h);
  const cx = clamp(c.cx, box.w / 2 / z, w - box.w / 2 / z), cy = clamp(c.cy, box.h / 2 / z, h - box.h / 2 / z);
  const left = box.w / 2 - cx * z, top = box.h / 2 - cy * z;
  const start = Math.round(take.at * FPS);
  const shown = clip.name === "t1" ? 1 : smooth(ramp(t, take.at, take.at + 0.16));
  return (
    <div style={{ position: "absolute", inset: 0, opacity: shown }}>
      <Sequence from={start} durationInFrames={Math.round(take.dur * FPS) - 1} layout="none">
        <OffthreadVideo muted src={staticFile(`ui/${clip.name}.mp4`)} style={{ position: "absolute", left, top, width: w * z, height: h * z, maxWidth: "none" }} />
      </Sequence>
      <Pointer take={take} t={t - take.at} z={z} px={(x, y) => [left + x * z, top + y * z]} />
    </div>
  );
}

const shadow = "0 6px 0 rgba(9,24,66,.22), 0 34px 70px -18px rgba(5,16,50,.62)";

export function Window({ t }: { t: number }) {
  if (t < T0 - 0.4 || t > CUT.moon + 0.5) return null;
  const box = frameAt(t);
  const gone = smooth(ramp(t, CUT.leave + 0.45, CUT.leave + 0.85));
  return (
    <div style={{ position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h, borderRadius: box.r, boxShadow: shadow, opacity: smooth(ramp(t, T0 - 0.18, T0 - 0.08)) * (1 - gone) }}>
      <div style={{ position: "absolute", inset: 0, borderRadius: box.r, overflow: "hidden", background: "#1553b4", isolation: "isolate" }}>
        {CLIPS.map((c) => <View key={c.name} clip={c} t={t} box={box} />)}
        {/* Leaving: the window turns into the blue disc of the logo. */}
        <div style={{ position: "absolute", inset: 0, background: "#1553b4", opacity: smooth(ramp(t, CUT.leave + 0.02, CUT.leave + 0.3)) }} />
      </div>
      <div style={{ position: "absolute", inset: 0, borderRadius: box.r, boxShadow: "inset 0 0 0 1.5px rgba(255,255,255,.28)" }} />
    </div>
  );
}

/** The phone view of the same thread, filmed at the same moment as the window. */
export function Phone({ t }: { t: number }) {
  const take = TAKES.t8p;
  const a = CUT.phone + 0.05;
  if (t < a || t > CUT.moon + 0.4) return null;
  const up = spring(t - a, 8.5, 0.86), down = spring(t - (CUT.leave - 0.12), 7);
  const h = 836, w = (h * 390) / 844, k = h / 844;
  const local = t - take.at;
  const tap = take.events.filter((e) => e.type === "tap" && local >= e.t - 0.16).at(-1);
  const since = tap ? local - tap.t : 99;
  return (
    <div style={{ position: "absolute", left: 1424, top: 208 + (1 - up) * 950 + down * 1000, width: w, height: h, borderRadius: 46, boxShadow: shadow, transform: `rotate(${(1 - up) * 4}deg)` }}>
      <div style={{ position: "absolute", inset: 0, borderRadius: 46, overflow: "hidden", background: "#1553b4" }}>
        <Sequence from={Math.round(take.at * FPS)} durationInFrames={Math.round(take.dur * FPS) - 1} layout="none">
          <OffthreadVideo muted src={staticFile("ui/t8p.mp4")} style={{ position: "absolute", left: 0, top: 0, width: w, height: h }} />
        </Sequence>
        {tap && since < 0.55 && (() => {
          const on = since < 0 ? ramp(since, -0.16, 0) : 1 - smooth(ramp(since, 0.08, 0.5));
          const d = 58 + 40 * smooth(ramp(since, 0, 0.5));
          return <div style={{ position: "absolute", left: tap.x! * k - d / 2, top: tap.y! * k - d / 2, width: d, height: d, borderRadius: "50%", background: "rgba(43,98,196,.28)", border: "3px solid rgba(255,255,255,.85)", boxShadow: "0 4px 14px rgba(8,20,55,.35)", opacity: on }} />;
        })()}
      </div>
      <div style={{ position: "absolute", inset: 0, borderRadius: 46, boxShadow: "inset 0 0 0 1.5px rgba(255,255,255,.34)" }} />
    </div>
  );
}
