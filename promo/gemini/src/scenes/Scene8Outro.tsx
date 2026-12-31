import React from "react";
import {
  AbsoluteFill,
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";

/**
 * Scene 8 (35.10s - 40.00s -> 294 frames at 60fps):
 * Painted sky outro: cleanly alpha-extracted painted crescent moon floats over the cobalt sky
 * warmed by golden-hour end-of-day light, followed by Yume, Free and open source., and GitHub URL.
 */
export const Scene8Outro: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // Moon floats serenely into the center-upper sky starting at local frame 42 (global 35.80s)
  const moonSpring = spring({
    frame: Math.max(0, frame - 42),
    fps,
    config: { damping: 24, stiffness: 95, mass: 1.1 },
  });

  // Title "Yume" springs in right on "Yumé." VO at local frame 72 (global 36.30s)
  const titleSpring = spring({
    frame: Math.max(0, frame - 70),
    fps,
    config: { damping: 22, stiffness: 120, mass: 1.0 },
  });

  // Subtitle "Free and open source." springs in at local frame 104 (global 36.83s)
  const subSpring = spring({
    frame: Math.max(0, frame - 102),
    fps,
    config: { damping: 22, stiffness: 130, mass: 0.95 },
  });

  // GitHub URL pill enters at local frame 132 (global 37.30s)
  const urlSpring = spring({
    frame: Math.max(0, frame - 130),
    fps,
    config: { damping: 22, stiffness: 135, mass: 0.95 },
  });

  // Subtle calm breathing motion on the painted moon held cleanly to 40.0s
  const moonBreathe = interpolate(frame, [42, 294], [0.98, 1.045], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const moonFloatY = Math.sin(frame / 45) * 4;

  return (
    <AbsoluteFill
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        paddingBottom: 24,
      }}
    >
      {/* Cleanly alpha-extracted painted gouache crescent moon */}
      <div
        style={{
          width: 240,
          height: 240,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          marginBottom: 24,
          opacity: interpolate(moonSpring, [0, 1], [0, 1]),
          transform: `translate3d(0, ${interpolate(moonSpring, [0, 1], [34, 0]) + moonFloatY}px, 0) scale(${
            interpolate(moonSpring, [0, 1], [0.84, 1.0]) * moonBreathe
          })`,
          filter: "drop-shadow(0 16px 34px rgba(10, 24, 62, 0.34))",
        }}
      >
        <Img
          src={staticFile("assets/moon-alpha.png")}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "contain",
          }}
        />
      </div>

      {/* Wordmark: Yume */}
      <div
        className="font-display"
        style={{
          fontSize: 108,
          fontWeight: 600,
          letterSpacing: "-0.025em",
          lineHeight: 1.02,
          color: "#fbfcfe",
          textShadow:
            "0 8px 36px rgba(10, 24, 62, 0.45), 0 2px 0 rgba(13, 31, 71, 0.30)",
          opacity: interpolate(titleSpring, [0, 1], [0, 1]),
          transform: `translate3d(0, ${interpolate(titleSpring, [0, 1], [24, 0])}px, 0)`,
        }}
      >
        Yume
      </div>

      {/* Subtitle: Free and open source. */}
      <div
        className="font-sans"
        style={{
          marginTop: 18,
          fontSize: 36,
          fontWeight: 500,
          letterSpacing: "-0.01em",
          color: "#f5c25a",
          textShadow: "0 4px 20px rgba(10, 24, 62, 0.42)",
          opacity: interpolate(subSpring, [0, 1], [0, 1]),
          transform: `translate3d(0, ${interpolate(subSpring, [0, 1], [18, 0])}px, 0)`,
        }}
      >
        Free and open source.
      </div>

      {/* Repository URL pill */}
      <div
        className="font-mono"
        style={{
          marginTop: 34,
          fontSize: 23,
          fontWeight: 500,
          letterSpacing: "0.01em",
          color: "#fbfcfe",
          backgroundColor: "rgba(13, 31, 71, 0.56)",
          border: "1px solid rgba(247, 249, 253, 0.30)",
          borderRadius: 999,
          padding: "13px 30px",
          boxShadow: "0 10px 30px rgba(6, 18, 48, 0.34)",
          opacity: interpolate(urlSpring, [0, 1], [0, 1]),
          transform: `translate3d(0, ${interpolate(urlSpring, [0, 1], [16, 0])}px, 0)`,
        }}
      >
        github.com/LeVraiMattokDev/yume
      </div>
    </AbsoluteFill>
  );
};
