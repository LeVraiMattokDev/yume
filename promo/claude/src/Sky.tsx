import { Img, staticFile } from "remotion";
import { clamp, ramp, smooth, spring } from "./motion";
import { CUT, T0 } from "./time";

/** Everything here is cut out of the painted hero: the layers only move, nothing is drawn or generated. */
const paint = (name: string) => staticFile(`paint/${name}.png`);
const S = 0.75; // hero pixels to screen pixels
const full = { position: "absolute", inset: 0 } as const;

function Sprite({ name, box, dx = 0, dy = 0, turn = 0, flip = 1, scale = 1 }: { name: string; box: [number, number, number, number]; dx?: number; dy?: number; turn?: number; flip?: number; scale?: number }) {
  const [x0, y0, x1, y1] = box;
  return <Img src={paint(name)} style={{ position: "absolute", left: x0 * S, top: y0 * S, width: (x1 - x0) * S, height: (y1 - y0) * S, transform: `translate(${dx}px, ${dy}px) rotate(${turn}deg) scale(${scale}, ${scale * flip})` }} />;
}
/** A wing beat: the painted bird is only squeezed a little, never redrawn. */
const wing = (t: number, p: number) => 1 - 0.13 * Math.max(0, Math.sin(t * 7.5 + p)) * smooth(clamp(Math.sin(t * 0.9 + p) + 0.6));

/** The hero scene. `t` runs from its first frame, `push` moves the camera in. */
export function Scene({ t, push, evening = 0, moon = true, dive = 0, clear = 0 }: { t: number; push: number; evening?: number; moon?: boolean; dive?: number; clear?: number }) {
  // Nearer layers grow faster around the same vanishing point, in the open sky.
  const at = (depth: number) => ({ ...full, transformOrigin: "62% 52%", transform: `scale(${1 + push * depth + dive * depth * 2.2})` });
  return (
    <div style={{ ...full, overflow: "hidden", background: "#0b48a4" }}>
      <div style={at(0.35)}>
        <Img src={paint("sky")} style={{ ...full, width: "100%", height: "100%" }} />
        {moon && <Sprite name="moon" box={[2050, 40, 2480, 510]} dy={Math.sin(t * 0.5) * 2} />}
      </div>
      <div style={{ ...at(0.6), marginLeft: 0 }}>
        <Img src={paint("clouds")} style={{ ...full, width: "101%", height: "100%", transform: `translateX(${-t * 2.2}px)` }} />
      </div>
      <div style={at(0.9)}>
        <Sprite name="bird1" box={[320, 355, 395, 455]} dx={t * 9} dy={-t * 4} turn={Math.sin(t) * 3} />
        <Sprite name="bird2" box={[610, 395, 745, 500]} dx={t * 15} dy={-t * 7 + Math.sin(t * 1.6) * 3} flip={wing(t, 0)} />
        <Sprite name="bird3" box={[755, 395, 895, 490]} dx={t * 17} dy={-t * 6 + Math.sin(t * 1.4 + 1) * 3} flip={wing(t, 1.3)} />
        <Sprite name="bird4" box={[1855, 805, 1990, 895]} dx={t * 13} dy={-t * 5 + Math.sin(t * 1.5 + 2) * 3} flip={wing(t, 2.4)} />
      </div>
      <div style={at(1.25)}>
        <Sprite name="page3" box={[785, 665, 870, 750]} dx={-20 + t * 16} dy={-10 - t * 10 + Math.sin(t * 1.3) * 5} turn={Math.sin(t * 1.1) * 7} />
        <Sprite name="page2" box={[925, 670, 1085, 790]} dx={-150 + t * 14} dy={210 - t * 13 + Math.sin(t * 1.1 + 1) * 7} turn={Math.sin(t * 0.9 + 1) * 8} />
        <Sprite name="page1" box={[1100, 500, 1275, 645]} dx={-150 - clear * 40 + t * 22} dy={-150 - t * 11 + Math.sin(t * 1.0 + 2) * 8} turn={Math.sin(t * 0.8 + 2) * 7} />
        <Sprite name="page4" box={[1325, 1055, 1505, 1190]} dx={clear * 470 + t * 26} dy={clear * 60 - t * 9 + Math.sin(t * 1.2 + 3) * 8} turn={Math.sin(t * 0.9) * 8} />
      </div>
      <div style={{ ...at(1.5), transformOrigin: "20% 100%" }}>
        <Img src={paint("figure")} style={{ ...full, width: "100%", height: "100%" }} />
      </div>
      {evening > 0 && (
        <>
          <div style={{ ...full, opacity: evening * 0.62, mixBlendMode: "soft-light", background: "linear-gradient(to top, #ff9d57 0%, #ffbd8c 30%, #a9a0c4 58%, #4a5a9c 100%)" }} />
          <div style={{ ...full, opacity: evening * 0.55, mixBlendMode: "multiply", background: "linear-gradient(to top, #ffd2ab 0%, #fff1e4 38%, #c3cbe6 100%)" }} />
        </>
      )}
    </div>
  );
}

/** The open sky behind the window: the same painting, without the figure. */
export function OpenSky({ t }: { t: number }) {
  const bank = (flip: boolean, x: number, y: number, w: number) => (
    <Img src={paint("right")} style={{ position: "absolute", left: x, top: y, width: w, transform: flip ? "scaleX(-1)" : undefined }} />
  );
  return (
    <div style={{ ...full, overflow: "hidden", background: "#0b48a4" }}>
      <Img src={paint("sky")} style={{ ...full, width: "100%", height: "100%", transform: `scale(${1.06 + t * 0.002})` }} />
      {bank(true, -330 - t * 3, 430, 1000)}
      {bank(false, 1130 + t * 3, 400, 1040)}
    </div>
  );
}

/** The camera flies through the painted clouds: they rush past, fill the frame, then open. */
export function Passage({ t }: { t: number }) {
  const a = T0 - 1.35, b = T0 + 0.75;
  if (t < a || t > b) return null;
  const u = (t - a) / (b - a);
  const veil = smooth(ramp(t, T0 - 0.62, T0 - 0.16)) * (1 - smooth(ramp(t, T0 - 0.06, T0 + 0.55)));
  // Painted clouds cut from the hero, each with its own start: far ones first, then the ones that fill the frame.
  const puffs = [
    { n: 1, x: 1560, y: 1010, w: 900, d: 0.0, g: 2.1 },
    { n: 2, x: 330, y: 1000, w: 760, d: 0.05, g: 2.2 },
    { n: 3, x: 1820, y: 420, w: 620, d: 0.12, g: 2.3 },
    { n: 1, x: 760, y: 1060, w: 980, d: 0.17, g: 2.2 },
    { n: 2, x: 1330, y: 640, w: 640, d: 0.24, g: 2.4 },
    { n: 3, x: 180, y: 330, w: 560, d: 0.28, g: 2.4 },
    { n: 1, x: 980, y: 430, w: 700, d: 0.33, g: 2.4 },
  ];
  const open = 1 - smooth(ramp(t, T0 - 0.08, T0 + 0.5));
  return (
    <div style={{ ...full, overflow: "hidden" }}>
      {puffs.map((p, i) => {
        const v = clamp((u - p.d) / (1 - p.d));
        const scale = 0.55 * Math.exp(v * p.g);
        return (
          <Img key={i} src={paint(`puff${p.n}`)} style={{ position: "absolute", width: p.w, left: p.x, top: p.y, opacity: smooth(ramp(v, 0, 0.14)) * open, transform: `translate(-50%, -50%) translate(${(p.x - 960) * v * 0.8}px, ${(p.y - 560) * v * 0.6}px) scale(${scale})`, filter: `blur(${(v * 3.2).toFixed(2)}px)` }} />
        );
      })}
      <div style={{ ...full, opacity: veil, background: "radial-gradient(ellipse at 50% 45%, #f1f3f8 0%, #d9e2f1 60%, #b9cbe8 100%)" }} />
    </div>
  );
}

export const evening = (t: number) => smooth(ramp(t, CUT.leave, CUT.moon + 1.6));
export const pop = (t: number) => spring(t, 11, 0.72);
