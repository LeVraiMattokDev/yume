import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";

interface SceneHeadlineProps {
  lead: string;
  accent: string;
  tail?: string;
  badge?: string;
  badgeMono?: boolean;
  /** Scene-local frame when exit begins (optional) */
  exitAt?: number;
}

/**
 * Clean, zero-clutter top-band editorial title floating over Yume's painted cobalt sky.
 * Uses Fraunces Variable (Yume's display face) + warm sunlight accent (#f5c25a).
 */
export const SceneHeadline: React.FC<SceneHeadlineProps> = ({
  lead,
  accent,
  tail,
  badge,
  badgeMono = false,
  exitAt,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter = spring({
    frame,
    fps,
    config: { damping: 22, stiffness: 170, mass: 0.85 },
  });

  const exitProgress =
    exitAt !== undefined
      ? interpolate(frame, [exitAt, exitAt + 16], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        })
      : 0;

  const opacity = interpolate(enter, [0, 1], [0, 1]) * (1 - exitProgress);
  const translateY = interpolate(enter, [0, 1], [18, 0]) - exitProgress * 12;

  const badgeEnter = spring({
    frame: Math.max(0, frame - 8),
    fps,
    config: { damping: 20, stiffness: 180, mass: 0.8 },
  });

  return (
    <div
      style={{
        position: "absolute",
        top: 34,
        left: 96,
        right: 96,
        height: 82,
        display: "flex",
        alignItems: "center",
        justifyContent: badge ? "space-between" : "center",
        opacity,
        transform: `translate3d(0, ${translateY}px, 0)`,
        zIndex: 30,
        pointerEvents: "none",
      }}
    >
      <div
        className="font-display"
        style={{
          fontSize: 48,
          fontWeight: 600,
          letterSpacing: "-0.02em",
          lineHeight: 1.1,
          color: "#fbfcfe",
          textShadow: "0 3px 22px rgba(10, 24, 62, 0.45), 0 1px 0 rgba(13, 31, 71, 0.35)",
          whiteSpace: "nowrap",
        }}
      >
        <span>{lead} </span>
        <span style={{ color: "#f5c25a" }}>{accent}</span>
        {tail ? <span> {tail}</span> : null}
      </div>

      {badge ? (
        <div
          className={badgeMono ? "font-mono" : "font-sans"}
          style={{
            fontSize: badgeMono ? 19 : 18,
            fontWeight: 500,
            letterSpacing: badgeMono ? "0.01em" : "-0.01em",
            color: "#f7f9fd",
            backgroundColor: "rgba(13, 31, 71, 0.44)",
            border: "1px solid rgba(247, 249, 253, 0.26)",
            borderRadius: 999,
            padding: "10px 22px",
            boxShadow: "0 4px 18px rgba(9, 24, 61, 0.28)",
            opacity: interpolate(badgeEnter, [0, 1], [0, 1]) * (1 - exitProgress),
            transform: `translate3d(0, ${interpolate(badgeEnter, [0, 1], [10, 0])}px, 0)`,
            whiteSpace: "nowrap",
          }}
        >
          {badge}
        </div>
      ) : null}
    </div>
  );
};
