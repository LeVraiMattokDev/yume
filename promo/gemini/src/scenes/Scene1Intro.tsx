import React from "react";
import {
  AbsoluteFill,
  Easing,
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";

/**
 * Scene 1 (0.0s - 4.55s, frames 0..273):
 * Painted gouache cobalt sky hero (with "Mathys" and "matt0k" cleanly removed),
 * subtle push-in + gentle cloud haze parallax, crisp Fraunces headline,
 * and a painted cloud-drift veil transition (3.15s - 4.55s) using Yume's real day.jpg clouds.
 */
export const Scene1Intro: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // Slow cinematic push-in across the painted hero canvas
  const push = interpolate(frame, [0, 235], [1.02, 1.13], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.quad),
  });
  const panY = interpolate(frame, [0, 235], [6, -18], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const panX = interpolate(frame, [0, 235], [0, -10], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Subtle horizontal drift of real painted cloud texture (from day.jpg bottom clouds) for living atmosphere
  const hazeX = interpolate(frame, [0, 240], [-30, 55], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Title spring entrances
  const line1 = spring({
    frame: Math.max(0, frame - 8),
    fps,
    config: { damping: 24, stiffness: 130, mass: 1.0 },
  });
  const line2 = spring({
    frame: Math.max(0, frame - 26),
    fps,
    config: { damping: 24, stiffness: 130, mass: 1.0 },
  });

  // Title gently fades & lifts as camera pushes into the cloud transition (frames 175..210)
  const titleOut = interpolate(frame, [175, 210], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Hero fades out smoothly behind the billowing painted cloud veil (frames 205..238)
  const heroOpacity = interpolate(frame, [205, 238], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Cloud-push transition (3.15s = frame 189 -> peak at 3.85s = frame 231 -> clears at 4.55s = frame 273)
  const cloudIn = interpolate(frame, [189, 231], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.inOut(Easing.cubic),
  });
  const cloudOut = interpolate(frame, [231, 273], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });
  const cloudOpacity = cloudIn * (1 - cloudOut);
  const cloudScale = interpolate(frame, [189, 273], [1.05, 1.55], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      {/* Painted gouache hero */}
      {heroOpacity > 0.001 && (
        <AbsoluteFill style={{ opacity: heroOpacity, overflow: "hidden" }}>
          <Img
            src={staticFile("assets/hero-clean.png")}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              transform: `translate3d(${panX}px, ${panY}px, 0) scale(${push})`,
              transformOrigin: "50% 58%",
            }}
          />

          {/* Delicate drifting ambient cloud layer from Yume's real painted day sky */}
          <AbsoluteFill
            style={{
              opacity: 0.14,
              mixBlendMode: "screen",
              maskImage:
                "radial-gradient(ellipse 85% 45% at 50% 82%, black 15%, transparent 72%)",
              WebkitMaskImage:
                "radial-gradient(ellipse 85% 45% at 50% 82%, black 15%, transparent 72%)",
            }}
          >
            <Img
              src={staticFile("assets/day.jpg")}
              style={{
                width: "115%",
                height: "115%",
                objectFit: "cover",
                objectPosition: "50% 100%",
                transform: `translate3d(${hazeX}px, 16px, 0) scale(1.12)`,
              }}
            />
          </AbsoluteFill>

          {/* Subtle upper sky vignette so headline reads crisply */}
          <AbsoluteFill
            style={{
              background:
                "linear-gradient(180deg, rgba(16, 40, 92, 0.34) 0%, rgba(16, 40, 92, 0.06) 36%, rgba(16, 40, 92, 0) 60%)",
            }}
          />

          {/* Opening display headline over the wide-open cobalt sky */}
          <div
            style={{
              position: "absolute",
              top: 132,
              left: 0,
              right: 0,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              opacity: titleOut,
              transform: `translate3d(0, ${(1 - titleOut) * -22}px, 0)`,
            }}
          >
            <div
              className="font-display"
              style={{
                fontSize: 92,
                fontWeight: 600,
                letterSpacing: "-0.025em",
                lineHeight: 1.06,
                color: "#fbfcfe",
                textShadow:
                  "0 6px 32px rgba(10, 24, 62, 0.42), 0 2px 0 rgba(13, 31, 71, 0.30)",
                opacity: interpolate(line1, [0, 1], [0, 1]),
                transform: `translate3d(0, ${interpolate(line1, [0, 1], [28, 0])}px, 0)`,
              }}
            >
              Every agent.
            </div>
            <div
              className="font-display"
              style={{
                fontSize: 92,
                fontWeight: 600,
                letterSpacing: "-0.025em",
                lineHeight: 1.08,
                color: "#f5c25a",
                textShadow:
                  "0 6px 32px rgba(10, 24, 62, 0.46), 0 2px 0 rgba(13, 31, 71, 0.32)",
                opacity: interpolate(line2, [0, 1], [0, 1]),
                transform: `translate3d(0, ${interpolate(line2, [0, 1], [28, 0])}px, 0)`,
              }}
            >
              One place.
            </div>
          </div>
        </AbsoluteFill>
      )}

      {/* Painted gouache cloud push-through veil (real day.jpg cloud layer + soft ivory mist) */}
      {cloudOpacity > 0.002 && (
        <AbsoluteFill
          style={{
            opacity: cloudOpacity,
            overflow: "hidden",
            zIndex: 50,
          }}
        >
          <Img
            src={staticFile("assets/day.jpg")}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              objectPosition: "50% 95%",
              transform: `scale(${cloudScale}) translate3d(0, ${interpolate(
                frame,
                [189, 273],
                [80, -40],
                { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
              )}px, 0)`,
              filter: "blur(6px) brightness(1.12)",
            }}
          />
          <AbsoluteFill
            style={{
              background:
                "radial-gradient(ellipse 95% 85% at 50% 58%, rgba(247, 249, 253, 0.94) 0%, rgba(235, 242, 252, 0.88) 52%, rgba(214, 225, 242, 0.72) 100%)",
              opacity: cloudOpacity * 0.92,
            }}
          />
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};
