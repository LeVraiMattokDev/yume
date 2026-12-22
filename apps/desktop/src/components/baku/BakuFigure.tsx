import { useEffect, useRef, useState, type CSSProperties } from "react";
import { cx } from "@yume/ui";
import type { BakuLook } from "@yume/protocol";
import type { BakuMood } from "../../lib/baku.ts";
import { COATS, Eyes, Mark } from "./BakuFace.tsx";
import puppet from "./puppet.json";

type LayerName = keyof typeof puppet.layers;

const share = (value: number) => `${(value * 100).toFixed(3)}%`;

/** Where a layer sits on the stage, and which part of the picture it shows. Shares only: it follows the size of the figure. */
function placed(name: LayerName): CSSProperties {
  const { x, y, w, h, left, top } = puppet.layers[name];
  const { width, height } = puppet.sheet;
  return {
    left: share(left),
    top: share(top),
    width: share(w / puppet.stage),
    height: share(h / puppet.stage),
    backgroundSize: `${share(width / w)} ${share(height / h)}`,
    backgroundPosition: `${share(x / (width - w))} ${share(y / (height - h))}`,
  };
}

function Layer({ name, className }: { name: LayerName; className?: string }) {
  return <span className={cx("baku-layer", className)} style={placed(name)} />;
}

/** How long it is happy about a finished job, or a pat. */
const JOY_MS = 1500;

/** The painting is a square of this many pixels: every position below is in it. */
const STAGE = 1314;

/**
 * A Baku from head to paws, painted, alive: it breathes, looks around, reads while it works and feeds
 * on small dreams, raises a paw when it needs the user, sleeps curled up on its cloud.
 * `curious`: its eyes follow the pointer, and it likes to be patted.
 */
export function BakuFigure({ look, mood = "awake", size, curious = false, className }: { look: BakuLook; mood?: BakuMood; size: number; curious?: boolean; className?: string }) {
  const root = useRef<HTMLSpanElement>(null);
  // Several on one screen do not move as one.
  const [beat] = useState(() => `${(-Math.random() * 24).toFixed(2)}s`);
  const [joy, setJoy] = useState(false);
  const before = useRef(mood);
  const awake = mood !== "asleep";
  const shown = joy && mood === "awake" ? "joy" : mood;

  useEffect(() => {
    if (before.current === "busy" && mood === "awake") setJoy(true);
    before.current = mood;
  }, [mood]);
  useEffect(() => {
    if (!joy) return;
    const timer = setTimeout(() => setJoy(false), JOY_MS);
    return () => clearTimeout(timer);
  }, [joy]);
  useGaze(root, curious && mood === "awake");

  const picture = useDecoded(`/bakus/${look.coat}${awake ? "" : "-asleep"}.webp`);
  const style = { width: size, height: size, visibility: picture ? undefined : "hidden", "--beat": beat, "--sheet": picture ? `url("${picture}")` : "none" } as CSSProperties;
  const { mark } = COATS[look.coat];

  return (
    <span ref={root} aria-hidden="true" data-mood={shown} onPointerDown={curious ? () => setJoy(true) : undefined} style={style} className={cx("baku", className)}>
      {awake ? (
        <>
          <Layer name="tail" className="baku-tail" />
          <Layer name={mood === "asking" ? "bodyOnePaw" : "body"} className="baku-body" />
          <span className="baku-head">
            <Layer name="earLeft" className="baku-ear-left" />
            <Layer name="earRight" className="baku-ear-right" />
            <Layer name="head" />
            <svg viewBox={`0 0 ${STAGE} ${STAGE}`} className="absolute inset-0 size-full">
              <Mark mark={look.mark} color={mark} x={652} y={440} size={13} />
            </svg>
            <span className="baku-eyes">
              <svg viewBox="400 554 512 180" className="block size-full">
                <Eyes coat={look.coat} mood={shown === "joy" ? "happy" : mood} x={656} y={644} />
              </svg>
            </span>
            <Layer name="trunk" className="baku-trunk" />
          </span>
          {mood === "asking" && <Layer name="paw" className="baku-paw" />}
          {shown === "busy" && <Bits className="baku-crumb" count={3} x={820} y={1000} />}
          {shown === "joy" && <Bits className="baku-spark" count={5} x={652} y={40} />}
        </>
      ) : (
        <span className="baku-bed">
          <img src={`/bakus/${look.coat}-asleep.webp`} alt="" draggable={false} className="baku-sleeper" />
          <svg viewBox="0 0 1100 901" className="baku-sleeper absolute inset-0 size-full">
            <Mark mark={look.mark} color={mark} x={424} y={332} size={13} turn={-14} />
          </svg>
          {["z", "z", "z"].map((z, i) => (
            <span key={i} className="baku-z" style={{ "--n": i } as CSSProperties}>
              {z}
            </span>
          ))}
        </span>
      )}
    </span>
  );
}

const decoded = new Set<string>();

/**
 * `url` once its picture is decoded, and until then the one shown before it: a new coat never appears as
 * a pair of eyes waiting for their fur. Null while there is nothing to show yet.
 */
function useDecoded(url: string): string | null {
  const [last, setLast] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const image = new Image();
    image.src = url;
    const show = () => {
      decoded.add(url);
      if (live) setLast(url);
    };
    image.decode().then(show, show);
    return () => {
      live = false;
    };
  }, [url]);
  return decoded.has(url) ? url : last;
}

/** Small dreams, in the color of work under way: `--n` tells them apart. */
function Bits({ className, count, x, y }: { className: string; count: number; x: number; y: number }) {
  return Array.from({ length: count }, (_, n) => (
    <svg key={n} viewBox={`0 0 ${STAGE} ${STAGE}`} className={className} style={{ "--n": n } as CSSProperties}>
      <Mark mark={n % 2 ? "moon" : "star"} color="var(--color-glow)" x={x} y={y} size={12} />
    </svg>
  ));
}

/** Tells the eyes where the pointer is, as shares from -1 to 1 (`--gaze-x`, `--gaze-y`). */
function useGaze(root: React.RefObject<HTMLElement | null>, on: boolean) {
  useEffect(() => {
    const el = root.current;
    if (!on || !el) return;
    let frame = 0;
    const look = (e: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const box = el.getBoundingClientRect();
        const aim = (at: number, from: number) => Math.max(-1, Math.min(1, (at - from) / 320)).toFixed(3);
        el.style.setProperty("--gaze-x", aim(e.clientX, box.left + box.width / 2));
        el.style.setProperty("--gaze-y", aim(e.clientY, box.top + box.height / 2));
      });
    };
    window.addEventListener("pointermove", look, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", look);
      el.style.removeProperty("--gaze-x");
      el.style.removeProperty("--gaze-y");
    };
  }, [root, on]);
}
