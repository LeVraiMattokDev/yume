import { useId, type CSSProperties } from "react";

/**
 * Textures « gouache » en SVG pur : aucun bitmap, net à toutes les tailles,
 * rendu une seule fois (pas d'animation continue → aucun coût en travail long).
 */

function BrushFilters({ id }: { id: string }) {
  return (
    <defs>
      {/* Bord sec du pinceau : déplacement par bruit étiré horizontalement */}
      <filter id={`${id}-stroke`} x="-10%" y="-40%" width="120%" height="180%">
        <feTurbulence type="fractalNoise" baseFrequency="0.004 0.09" numOctaves="3" seed="7" result="n" />
        <feDisplacementMap in="SourceGraphic" in2="n" scale="26" xChannelSelector="R" yChannelSelector="G" />
      </filter>
      {/* Contour irrégulier des nuages */}
      <filter id={`${id}-cloud`} x="-15%" y="-25%" width="130%" height="150%">
        <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="3" seed="3" result="n" />
        <feDisplacementMap in="SourceGraphic" in2="n" scale="14" xChannelSelector="R" yChannelSelector="G" />
      </filter>
      {/* Grain mat du papier peint */}
      <filter id={`${id}-grain`} x="0" y="0" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="11" stitchTiles="stitch" />
        <feColorMatrix values="0 0 0 0 0.05  0 0 0 0 0.12  0 0 0 0 0.28  0 0 0 0.9 -0.42" />
      </filter>
    </defs>
  );
}

/** Une famille de cumulus peints : masses blanches + ombres bleutées au pied. */
function Cumulus({ id, x, y, s = 1, flip = false }: { id: string; x: number; y: number; s?: number; flip?: boolean }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${flip ? -s : s} ${s})`} filter={`url(#${id}-cloud)`}>
      <ellipse cx="0" cy="28" rx="190" ry="34" fill="var(--color-cloud-shade)" />
      <circle cx="-110" cy="6" r="46" fill="var(--color-cloud)" />
      <circle cx="-48" cy="-30" r="68" fill="var(--color-cloud)" />
      <circle cx="34" cy="-52" r="78" fill="var(--color-cloud)" />
      <circle cx="112" cy="-8" r="54" fill="var(--color-cloud)" />
      <ellipse cx="0" cy="14" rx="180" ry="30" fill="var(--color-cloud)" />
      {/* touches d'ombre sous les bosses */}
      <path d="M-150 22 C-90 40, 40 44, 170 20 C 120 40, -60 52, -150 22Z" fill="var(--color-cloud-shade)" opacity="0.9" />
      <path d="M-70 -6 C-40 6, 0 4, 22 -10" stroke="var(--color-cloud-shade)" strokeWidth="9" fill="none" strokeLinecap="round" opacity="0.7" />
    </g>
  );
}

export interface PaintedSkyProps {
  className?: string;
  style?: CSSProperties;
  /** "full" : nuages visibles (écrans d'accueil). "calm" : quasi uni, pour travailler. */
  mood?: "full" | "calm";
}

/** Fond de ciel cobalt peint, à placer en position absolue derrière l'interface. */
export function PaintedSky({ className, style, mood = "calm" }: PaintedSkyProps) {
  const id = useId().replace(/:/g, "");
  return (
    <svg
      className={className}
      style={style}
      viewBox="0 0 1600 1000"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      <BrushFilters id={id} />
      <rect width="1600" height="1000" fill="var(--color-sky)" />
      {/* Coups de pinceau larges : zénith plus profond en haut, voile plus clair vers l'horizon */}
      <g filter={`url(#${id}-stroke)`}>
        <path d="M-60 40 C 400 10, 1100 70, 1660 20 L1660 210 C 1100 250, 500 190, -60 240Z" fill="var(--color-sky-zenith)" opacity="0.55" />
        <path d="M-60 230 C 500 200, 1000 280, 1660 230 L1660 330 C 1000 370, 400 310, -60 350Z" fill="var(--color-sky-zenith)" opacity="0.22" />
        <path d="M-60 560 C 420 520, 1200 600, 1660 560 L1660 640 C 1200 680, 380 610, -60 650Z" fill="var(--color-sky-soft)" opacity="0.35" />
        <path d="M-60 760 C 500 720, 1100 800, 1660 750 L1660 1060 L-60 1060Z" fill="var(--color-sky-soft)" opacity="0.45" />
        <path d="M-60 880 C 400 850, 1200 910, 1660 870 L1660 1060 L-60 1060Z" fill="var(--color-sky-haze)" opacity="0.28" />
      </g>
      {mood === "full" ? (
        <g>
          <Cumulus id={id} x={180} y={900} s={1.25} />
          <Cumulus id={id} x={1380} y={860} s={0.95} flip />
          <Cumulus id={id} x={1240} y={170} s={0.42} />
          {/* traînées de pinceau sec */}
        </g>
      ) : (
        <g>
          <Cumulus id={id} x={60} y={1040} s={0.8} />
          <Cumulus id={id} x={1560} y={60} s={0.38} flip />
        </g>
      )}
      <rect width="1600" height="1000" filter={`url(#${id}-grain)`} opacity="0.32" />
    </svg>
  );
}

/** Petit nuage isolé (états vides, illustrations). */
export function PaintedCloud({ className, style }: { className?: string; style?: CSSProperties }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg className={className} style={style} viewBox="-220 -150 440 220" aria-hidden="true" focusable="false">
      <BrushFilters id={id} />
      <Cumulus id={id} x={0} y={20} />
    </svg>
  );
}

/** Ombre encre portée au sol par un objet flottant (ellipse floue décalée). */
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
