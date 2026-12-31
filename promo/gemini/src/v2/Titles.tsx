import type { CSSProperties } from "react";
import { spr } from "./motion";

/** One line. Its words rise one after the other out of an invisible edge, and leave together. A word between stars takes the accent color. */
export function Line({ t, from, to, text, size, style, step = 0.055 }: { t: number; from: number; to: number; text: string; size: number; style?: CSSProperties; step?: number }) {
  if (t < from || t > to + 0.6) return null;
  const out = spr(t, to);
  return (
    <div className="font-display" style={{ position: "absolute", whiteSpace: "nowrap", fontSize: size, fontWeight: 600, letterSpacing: "-0.022em", lineHeight: 1.12, color: "#fbfcfe", opacity: 1 - out, transform: `translateY(${-out * size * 0.35}px)`, textShadow: "0 3px 24px rgba(10,24,62,.4)", ...style }}>
      {text.split(" ").map((word, i) => {
        const u = spr(t, from + i * step, "travel");
        return (
          <span key={i} style={{ display: "inline-block", overflow: "hidden", padding: "0.1em 0.06em 0.2em", margin: "-0.1em -0.06em -0.2em", marginRight: "0.19em", verticalAlign: "top" }}>
            <span style={{ display: "inline-block", transform: `translateY(${(1 - u) * 115}%)`, color: word.startsWith("*") ? "#f8c964" : undefined }}>{word.replaceAll("*", "")}</span>
          </span>
        );
      })}
    </div>
  );
}
