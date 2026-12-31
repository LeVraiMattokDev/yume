import React from "react";
import { AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame } from "remotion";

interface SkyBackdropProps {
  /** 0 = pure cobalt day sky, 1 = golden-hour cobalt + sunset horizon */
  warmth?: number;
}

/**
 * Living painted gouache cobalt sky using Yume's real painted skies (day.jpg + sunset.jpg).
 * Gently drifts across the 40s trailer so the canvas feels calm and handcrafted.
 */
export const SkyBackdrop: React.FC<SkyBackdropProps> = ({ warmth = 0 }) => {
  const frame = useCurrentFrame();

  // Gentle slow parallax drift across the entire 40s trailer
  const driftX = interpolate(frame, [0, 2400], [0, -48], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const driftY = interpolate(frame, [0, 2400], [0, -18], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const scale = interpolate(frame, [0, 2400], [1.06, 1.13], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <AbsoluteFill style={{ overflow: "hidden", backgroundColor: "#1d4a9f" }}>
      {/* Primary Yume painted day sky */}
      <Img
        src={staticFile("assets/day.jpg")}
        style={{
          position: "absolute",
          width: "100%",
          height: "100%",
          objectFit: "cover",
          transform: `translate3d(${driftX}px, ${driftY}px, 0) scale(${scale})`,
          transformOrigin: "50% 50%",
        }}
      />

      {/* End-of-day subtle warm golden-hour glaze from real sunset.jpg */}
      {warmth > 0.001 && (
        <AbsoluteFill
          style={{
            opacity: warmth * 0.62,
            maskImage:
              "linear-gradient(to top, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.58) 48%, rgba(0,0,0,0.16) 100%)",
            WebkitMaskImage:
              "linear-gradient(to top, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.58) 48%, rgba(0,0,0,0.16) 100%)",
          }}
        >
          <Img
            src={staticFile("assets/sunset.jpg")}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              transform: `translate3d(${driftX * 0.85}px, ${driftY * 0.85}px, 0) scale(${scale})`,
            }}
          />
        </AbsoluteFill>
      )}

      {/* Subtle zenith cobalt vignette for crisp headline contrast at top edge */}
      <AbsoluteFill
        style={{
          background:
            "linear-gradient(180deg, rgba(16, 40, 92, 0.38) 0%, rgba(16, 40, 92, 0.08) 22%, rgba(16, 40, 92, 0.0) 55%, rgba(13, 31, 71, 0.24) 100%)",
          pointerEvents: "none",
        }}
      />
    </AbsoluteFill>
  );
};
