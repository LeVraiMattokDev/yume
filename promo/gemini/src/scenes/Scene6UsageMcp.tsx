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
import { SceneHeadline } from "../components/SceneHeadline";
import { StageWindow } from "../components/StageWindow";

/**
 * Scene 6 (25.90s - 29.60s -> 222 frames at 60fps):
 * Crisp two-beat rhythmic showcase:
 * - 0.00s - 1.85s (frames 0..111): 27-usage-models.webp (real Usage by model chart)
 * - 1.85s - 3.70s (frames 111..222): 04-mcp.webp (real MCP tools connections) sliding cleanly in on 27.75s click SFX!
 */
export const Scene6UsageMcp: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter = spring({
    frame,
    fps,
    config: { damping: 22, stiffness: 165, mass: 0.85 },
  });

  const exit = interpolate(frame, [205, 222], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.in(Easing.cubic),
  });

  // Crisp horizontal spring slide at local frame 111 (global 27.75s)
  const mcpSlide = spring({
    frame: Math.max(0, frame - 111),
    fps,
    config: { damping: 22, stiffness: 180, mass: 0.85 },
  });

  const usageScale = interpolate(frame, [0, 125], [1.02, 1.1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const mcpScale = interpolate(frame, [111, 222], [1.02, 1.09], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const usageTranslateX = interpolate(mcpSlide, [0, 1], [0, -180]);
  const usageDim = interpolate(mcpSlide, [0, 1], [1, 0.35]);
  const mcpTranslateX = interpolate(mcpSlide, [0, 1], [1480, 0]);

  const stageOpacity = interpolate(enter, [0, 1], [0, 1]) * (1 - exit);
  const stageY = interpolate(enter, [0, 1], [28, 0]) - exit * 12;
  const stageScale = interpolate(enter, [0, 1], [0.96, 1.0]) - exit * 0.025;

  return (
    <AbsoluteFill>
      <SceneHeadline
        lead="Track usage."
        accent="Connect your tools."
        exitAt={205}
      />

      <div
        style={{
          position: "absolute",
          top: 132,
          left: 0,
          right: 0,
          display: "flex",
          justifyContent: "center",
          opacity: stageOpacity,
          transform: `translate3d(0, ${stageY}px, 0) scale(${stageScale})`,
        }}
      >
        <StageWindow>
          {/* Beat 1: Real Usage screen (tokens per model) */}
          <div
            style={{
              position: "absolute",
              inset: 0,
              transform: `translate3d(${usageTranslateX}px, 0, 0)`,
              opacity: usageDim,
            }}
          >
            <Img
              src={staticFile("assets/27-usage-models.webp")}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                transform: `scale(${usageScale})`,
                transformOrigin: "54% 48%",
              }}
            />
          </div>

          {/* Beat 2: Real MCP servers screen sliding smoothly across */}
          {frame >= 108 && (
            <div
              style={{
                position: "absolute",
                inset: 0,
                transform: `translate3d(${mcpTranslateX}px, 0, 0)`,
                boxShadow: "-24px 0 60px rgba(9, 24, 61, 0.45)",
              }}
            >
              <Img
                src={staticFile("assets/04-mcp.webp")}
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  transform: `scale(${mcpScale})`,
                  transformOrigin: "52% 45%",
                }}
              />
            </div>
          )}
        </StageWindow>
      </div>
    </AbsoluteFill>
  );
};
