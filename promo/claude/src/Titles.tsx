import type { CSSProperties } from "react";
import { clamp, ramp, smooth, spring } from "./motion";

const base: CSSProperties = { position: "absolute", margin: 0, color: "#fff", fontFamily: "Onest", fontWeight: 600, letterSpacing: "-0.028em", whiteSpace: "nowrap" };

/** Words rise one after the other on a tight spring; the line leaves in one piece, faster than it came. */
export function Line({ t, from, to, text, style, step = 0.05, w = 13 }: { t: number; from: number; to: number; text: string; style?: CSSProperties; step?: number; w?: number }) {
  if (t < from - 0.02 || t > to + 0.3) return null;
  const out = smooth(ramp(t, to, to + 0.24));
  return (
    <p style={{ ...base, ...style, opacity: 1 - out, translate: `0 ${-18 * out}px` }}>
      {text.split(" ").map((word, i) => {
        const u = spring(t - from - i * step, w);
        return (
          <span key={i} style={{ display: "inline-block", marginRight: "0.24em", opacity: clamp(u * 1.35), transform: `translateY(${(1 - u) * 34}px)`, filter: u < 0.985 ? `blur(${(1 - u) * 7}px)` : undefined }}>
            {word}
          </span>
        );
      })}
    </p>
  );
}
