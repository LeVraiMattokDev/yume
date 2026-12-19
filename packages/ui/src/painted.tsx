import { useId, type CSSProperties } from "react";

/**
 * "Gouache" textures in pure SVG: no bitmaps, crisp at every size,
 * rendered once (no continuous animation, so no cost during long work).
 * The sky itself is a painting per theme (`apps/desktop/public/skies`, drawn by the app's `Sky`).
 */

function BrushFilters({ id }: { id: string }) {
  return (
    <defs>
      {/* Irregular cloud outline */}
      <filter id={`${id}-cloud`} x="-15%" y="-25%" width="130%" height="150%">
        <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="3" seed="3" result="n" />
        <feDisplacementMap in="SourceGraphic" in2="n" scale="14" xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </defs>
  );
}

/** A family of painted cumulus clouds: white masses with bluish shadows at the base. */
function Cumulus({ id, x, y, s = 1, flip = false }: { id: string; x: number; y: number; s?: number; flip?: boolean }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${flip ? -s : s} ${s})`} filter={`url(#${id}-cloud)`}>
      <ellipse cx="0" cy="28" rx="190" ry="34" fill="var(--paint-cloud-shade)" />
      <circle cx="-110" cy="6" r="46" fill="var(--paint-cloud)" />
      <circle cx="-48" cy="-30" r="68" fill="var(--paint-cloud)" />
      <circle cx="34" cy="-52" r="78" fill="var(--paint-cloud)" />
      <circle cx="112" cy="-8" r="54" fill="var(--paint-cloud)" />
      <ellipse cx="0" cy="14" rx="180" ry="30" fill="var(--paint-cloud)" />
      {/* shadow dabs under the bumps */}
      <path d="M-150 22 C-90 40, 40 44, 170 20 C 120 40, -60 52, -150 22Z" fill="var(--paint-cloud-shade)" opacity="0.9" />
      <path d="M-70 -6 C-40 6, 0 4, 22 -10" stroke="var(--paint-cloud-shade)" strokeWidth="9" fill="none" strokeLinecap="round" opacity="0.7" />
    </g>
  );
}

/** Small standalone cloud (empty states, illustrations). */
export function PaintedCloud({ className, style }: { className?: string; style?: CSSProperties }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg className={className} style={style} viewBox="-220 -150 440 220" aria-hidden="true" focusable="false">
      <BrushFilters id={id} />
      <Cumulus id={id} x={0} y={20} />
    </svg>
  );
}

/** Ink shadow cast on the ground by a floating object (offset blurred ellipse). */
export function InkShadow({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <div
      aria-hidden="true"
      className={className}
      style={{
        background: "radial-gradient(closest-side, rgb(9 24 61 / 0.45), rgb(9 24 61 / 0))",
        filter: "blur(2px)",
        ...style,
      }}
    />
  );
}
