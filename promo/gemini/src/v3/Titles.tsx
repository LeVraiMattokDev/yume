import type { CSSProperties } from "react";
import { spr } from "./motion";

/** One line. Its words come up one after the other as they appear, and leave together. A word between stars takes the accent color. */
export function Line({ t, from, to, text, size, style, step = 0.055 }: { t: number; from: number; to: number; text: string; size: number; style?: CSSProperties; step?: number }) {
  if (t < from || t > to + 0.6) return null;
  const out = spr(t, to);
  return (
    <div className="font-display" style={{ position: "absolute", whiteSpace: "nowrap", fontSize: size, fontWeight: 600, letterSpacing: "-0.022em", lineHeight: 1.12, color: "#fbfcfe", opacity: 1 - out, transform: `translateY(${-out * 18}px)`, textShadow: "0 3px 24px rgba(10,24,62,.4)", ...style }}>
      {text.split(" ").map((word, i) => {
        const u = spr(t, from + i * step, "travel");
        return (
          <span key={i} style={{ display: "inline-block", marginRight: "0.25em", opacity: Math.min(1, u * 1.25), transform: `translateY(${(1 - u) * Math.min(30, size * 0.4)}px)`, color: word.startsWith("*") ? "#f8c964" : undefined }}>{word.replaceAll("*", "")}</span>
        );
      })}
    </div>
  );
}
