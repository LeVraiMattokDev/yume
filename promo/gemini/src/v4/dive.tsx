import { Img, staticFile } from "remotion";
import { DECK, RATIO, START, dive, full } from "../v3/art";
import { clamp, fade } from "../v3/motion";

/** The clouds of version 3, on the same path. They stay clouds from start to end: nothing white is laid over them. */
export function Clouds({ t, open }: { t: number; open: number }) {
  if (t < open - START || t > open + 1.4) return null;
  const c = dive(t, open) * 4.7;
  // The lens tips down into the bank: the clouds come up from under the frame, the near ones faster.
  const tip = 1 - fade(t, open - START, open - 0.42);
  // The far bank belongs to the place that is left behind, and goes with it.
  const left = 1 - fade(t, open - 0.36, open + 0.04);
  return (
    <div style={{ ...full, overflow: "hidden" }}>
      {(["far", "mid", "near"] as const).map((plane) => DECK.map((d, i) => {
        const depth = d.z - c, show = plane === "far" ? left : 1;
        if (d.p !== plane || depth < 0.16 || show === 0) return null;
        const s = 1 / depth, x = d.x * s, y = d.y * s + tip * tip * (760 + 620 * s), w = d.w * s, h = w * RATIO;
        if (Math.abs(x) > 960 + w / 2 || Math.abs(y) > 540 + h / 2) return null;
        return <Img key={i} src={staticFile(`v3/paint/${d.p}.webp`)} style={{ position: "absolute", left: 960 - d.w / 2, top: 540 - (d.w * RATIO) / 2, width: d.w, opacity: show * fade(depth, 0.16, 0.5), transform: `translate(${x}px, ${y}px) scale(${d.flip ? -s : s}, ${s})` }} />;
      }))}
    </div>
  );
}

/** A soft light over the picture: it swells for 0.4 s, dies away for 0.6 s and never hides what is under it. */
export function Glow({ t, open, color }: { t: number; open: number; color: string }) {
  const u = clamp(fade(t, open - 0.46, open - 0.06) * (1 - fade(t, open - 0.06, open + 0.54)));
  if (u === 0) return null;
  return <div style={{ ...full, opacity: u, background: `radial-gradient(ellipse 75% 85% at 50% 50%, rgba(${color}, 0.62) 0%, rgba(${color}, 0.44) 50%, rgba(${color}, 0.26) 100%)` }} />;
}
