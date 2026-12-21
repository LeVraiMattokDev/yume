import type { ReactNode } from "react";
import { cx } from "@yume/ui";
import type { BakuCoat, BakuLook, BakuMark } from "@yume/protocol";
import type { BakuMood } from "../../lib/baku.ts";

/** Gouache tones of each coat, the same under every sky. */
export const COATS: Record<BakuCoat, { base: string; shade: string; light: string; mark: string }> = {
  indigo: { base: "#4353a8", shade: "#303d85", light: "#a5b3ee", mark: "#f5c25a" },
  rose: { base: "#c65f84", shade: "#a04668", light: "#f6c0d0", mark: "#fff0d2" },
  amber: { base: "#d48f33", shade: "#ac6d1c", light: "#f9d99c", mark: "#fff8e6" },
  moss: { base: "#55834f", shade: "#3e663a", light: "#b5d8a8", mark: "#f4df8b" },
  sky: { base: "#4590cc", shade: "#2f6fa3", light: "#b4dcf7", mark: "#ffffff" },
  plum: { base: "#7a4da1", shade: "#5b377d", light: "#cfadea", mark: "#f7cde5" },
  coral: { base: "#de6d53", shade: "#b75139", light: "#fbc6b3", mark: "#ffeab8" },
  ink: { base: "#343b52", shade: "#222839", light: "#dbe2ef", mark: "#dbe2ef" },
};

const INK = "#151a2c";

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

/** A mark on its own, on a dot of the coat. */
export function MarkDot({ look, size = 24 }: { look: BakuLook; size?: number }) {
  const c = COATS[look.coat];
  return (
    <svg viewBox="-10 -10 20 20" width={size} height={size} aria-hidden="true">
      <circle r="10" fill={c.base} />
      <g fill={c.mark} stroke={c.mark} strokeWidth="0">
        {MARKS[look.mark]}
      </g>
    </svg>
  );
}

/** `line`: closed eyes, light on the darkest coat. */
function Eyes({ mood, line }: { mood: BakuMood; line: string }) {
  if (mood === "asleep")
    return (
      <g fill="none" stroke={line} strokeWidth="2" strokeLinecap="round">
        <path d="M16.4 33.6c1.6 2.2 5 2.2 6.6 0" />
        <path d="M41 33.6c1.6 2.2 5 2.2 6.6 0" />
      </g>
    );
  if (mood === "watching")
    return (
      <g fill="none" stroke={line} strokeWidth="2.1" strokeLinecap="round">
        <path d="M16.4 34.6c1.6-2.6 5-2.6 6.6 0" />
        <path d="M41 34.6c1.6-2.6 5-2.6 6.6 0" />
      </g>
    );
  return (
    <g className={mood === "busy" ? "baku-reading" : "baku-blink"}>
      {[19.7, 44.3].map((x) => (
        <g key={x}>
          <ellipse cx={x} cy="33.6" rx={mood === "asking" ? 3.5 : 3.1} ry={mood === "asking" ? 3.9 : 3.4} fill={INK} stroke={line} strokeWidth={line === INK ? 0 : 0.9} />
          <circle cx={x + 1.1} cy="32.3" r="1.1" fill="#fff" />
        </g>
      ))}
    </g>
  );
}

/** A Baku from the front: round ears, a soft trunk, its coat and the mark on its forehead. */
export function BakuFace({ look, mood = "awake", size = 40, className }: { look: BakuLook; mood?: BakuMood; size?: number; className?: string }) {
  const c = COATS[look.coat];
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true" className={cx("block shrink-0 overflow-visible", className)}>
      <g className={mood === "asking" ? "baku-perk" : undefined}>
        <g transform="rotate(-24 15 17)">
          <ellipse cx="15" cy="17" rx="7.6" ry="9.4" fill={c.shade} />
          <ellipse cx="15" cy="14.6" rx="4.4" ry="5.2" fill={c.light} />
        </g>
        <g transform="rotate(24 49 17)">
          <ellipse cx="49" cy="17" rx="7.6" ry="9.4" fill={c.shade} />
          <ellipse cx="49" cy="14.6" rx="4.4" ry="5.2" fill={c.light} />
        </g>
      </g>
      <path d="M32 10.5c13.6 0 23 8.6 23 21.7 0 13.4-9.8 22.6-23 22.6S9 45.6 9 32.2C9 19.1 18.4 10.5 32 10.5z" fill={c.base} />
      <path d="M9.2 29.5C8.3 44.4 18.2 54.8 32 54.8c9 0 16.3-4.2 20.2-11-5 4.6-11.6 6.2-19 5.4C20.8 47.9 12.3 41.3 9.2 29.5z" fill={c.shade} opacity=".55" />
      <ellipse cx="14.8" cy="41" rx="3.4" ry="2.2" fill={c.light} opacity=".5" />
      <ellipse cx="49.2" cy="41" rx="3.4" ry="2.2" fill={c.light} opacity=".5" />
      <g className={mood === "asleep" ? undefined : "baku-trunk"}>
        <path d="M32 31.5c4.7 0 7.3 2.5 7.5 6.6.2 4 .4 6.3 1.6 9.3 2.3 5.8-1.9 11.3-8.3 11.3-6.7 0-9.9-5.1-9.2-10.9.5-3.9.7-6.2.9-9.7.2-4.1 2.8-6.6 7.5-6.6z" fill={c.light} />
        <path d="M27.3 41.6c2.8 1.2 6.6 1.2 9.4 0M27 45.7c3 1.3 7.3 1.3 10.3 0" fill="none" stroke={c.shade} strokeWidth="1.1" strokeLinecap="round" opacity=".45" />
        <ellipse cx="29.5" cy="52.8" rx="1.5" ry="1.9" fill={c.shade} />
        <ellipse cx="35.9" cy="52.8" rx="1.5" ry="1.9" fill={c.shade} />
      </g>
      <Eyes mood={mood} line={look.coat === "ink" ? c.light : INK} />
      <g transform="translate(32 21.5)" fill={c.mark} stroke={c.mark} strokeWidth="0">
        {MARKS[look.mark]}
      </g>
    </svg>
  );
}
