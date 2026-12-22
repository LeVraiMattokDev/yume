import type { CSSProperties, ReactNode } from "react";
import { cx } from "@yume/ui";
import { BAKU_COATS, type BakuCoat, type BakuLook, type BakuMark } from "@yume/protocol";
import type { BakuMood } from "../../lib/baku.ts";
import coats from "./coats.json";

/** Gouache tones of each coat, the same under every sky. The paintings take theirs from the same file. */
export const COATS: Record<BakuCoat, { base: string; shade: string; mark: string }> = coats;

const INK = "#141a30";
/** On the darkest coat, where ink would not show. */
const PALE_INK = "#c3cde0";

/** Painted on the forehead, centered on 0,0. */
const MARKS: Record<BakuMark, ReactNode> = {
  moon: <path d="M2.4 -5.2a5.4 5.4 0 1 0 3.1 8.2A6 6 0 0 1 2.4 -5.2z" />,
  star: <path d="M0 -5.6c.7 2.9 1.9 4.2 5.2 5.1C1.9.6.7 1.9 0 5.2-.7 1.9-1.9.6-5.2-.5-1.9-1.4-.7-2.7 0-5.6z" />,
  wave: <path d="M-6.4 1.4c1.7-3.4 4-3.4 5.3-.7 1.3 2.6 3.7 2.6 5.8-1.6" fill="none" strokeWidth="2.3" strokeLinecap="round" />,
  leaf: <path d="M0 5.4C-4.6 2.6-4.4-2.6 0-5.8 4.4-2.6 4.6 2.6 0 5.4zM0 5.4V-1" strokeLinecap="round" strokeWidth=".5" />,
  spots: (
    <>
      <circle cx="-4" cy="1.4" r="1.7" />
      <circle cx=".3" cy="-2.6" r="2.1" />
      <circle cx="4.2" cy="1.6" r="1.5" />
    </>
  ),
  none: null,
};

/** A mark in an SVG, `size` times the drawing above. */
export function Mark({ mark, color, x = 0, y = 0, size = 1, turn = 0 }: { mark: BakuMark; color: string; x?: number; y?: number; size?: number; turn?: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn}) scale(${size})`} fill={color} stroke={color} strokeWidth="0">
      {MARKS[mark]}
    </g>
  );
}

/** A mark on its own, on a dot of the coat. */
export function MarkDot({ look }: { look: BakuLook }) {
  const c = COATS[look.coat];
  return (
    <svg viewBox="-10 -10 20 20" width={24} height={24} aria-hidden="true">
      <circle r="10" fill={c.base} />
      <Mark mark={look.mark} color={c.mark} />
    </svg>
  );
}

/** Both eyes, in pixels of the paintings, around `x`,`y`. `scale`: larger on a small face, where they carry the look. */
export function Eyes({ coat, mood, x, y, scale = 1 }: { coat: BakuCoat; mood: BakuMood | "happy"; x: number; y: number; scale?: number }) {
  const line = coat === "ink" ? PALE_INK : INK;
  if (mood === "asleep" || mood === "watching" || mood === "happy") {
    // Closed: a curve down in its sleep, up when it is glad.
    const bend = mood === "asleep" ? 56 : -76;
    return (
      <g fill="none" stroke={line} strokeWidth={21 * scale} strokeLinecap="round">
        {[-198, 198].map((side) => (
          <path key={side} d={`M${x + side - 48 * scale} ${y - bend / 4}q${48 * scale} ${bend * scale} ${96 * scale} 0`} />
        ))}
      </g>
    );
  }
  const wide = mood === "asking" ? 1.12 : 1;
  return [-198, 198].map((side) => (
    <g key={side} transform={`translate(${x + side} ${y}) scale(${scale * wide})`}>
      <ellipse rx="33" ry="62" fill={INK} stroke={line} strokeWidth={coat === "ink" ? 7 : 0} />
      <circle cx="11" cy="-30" r="11" fill="#fff" />
    </g>
  ));
}

/** The head of a Baku, for a row, a header or a button. `BakuFigure` shows it whole, where there is room. */
export function BakuFace({ look, mood = "awake", size = 40, className }: { look: BakuLook; mood?: BakuMood; size?: number; className?: string }) {
  const place = BAKU_COATS.indexOf(look.coat) / (BAKU_COATS.length - 1);
  const style: CSSProperties = {
    width: size,
    height: size,
    backgroundImage: "url(/bakus/portraits.webp)",
    backgroundSize: `${BAKU_COATS.length * 100}% 100%`,
    backgroundPosition: `${place * 100}% 0`,
  };
  return (
    <span aria-hidden="true" style={style} className={cx("relative block shrink-0", mood === "asking" && "baku-call", className)}>
      {/* The same frame as the portraits, in pixels of the paintings. */}
      <svg viewBox="92 -86 1120 1120" className="absolute inset-0 size-full">
        <Mark mark={look.mark} color={COATS[look.coat].mark} x={652} y={440} size={18} />
      </svg>
      <svg viewBox="92 -86 1120 1120" className={cx("absolute inset-0 size-full origin-[50%_65%]", mood === "busy" ? "baku-read" : mood === "awake" && "baku-blink")}>
        <Eyes coat={look.coat} mood={mood} x={656} y={644} scale={1.35} />
      </svg>
    </span>
  );
}
