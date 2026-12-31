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
 * Scene 4 (17.20s - 21.25s -> 243 frames at 60fps):
 * Real 07-streaming.webp showing live nested sub-agents in the left sidebar
 * AND the top Sub-agents status strip ("Dusk contrast", "Icon stroke audit", "Night tokens").
 */
export const Scene4Subagents: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter = spring({
    frame,
    fps,
    config: { damping: 22, stiffness: 155, mass: 0.9 },
  });

  const exit = interpolate(frame, [226, 243], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.in(Easing.cubic),
  });

  // Smooth zoom-in toward top-left sidebar + Sub-agents live cards, then gentle ease-back
  const zoomIn = interpolate(frame, [16, 84], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.inOut(Easing.cubic),
  });
  const easeOut = interpolate(frame, [168, 224], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.inOut(Easing.cubic),
  });

  const camScale = 1.02 + zoomIn * 0.34 - easeOut * 0.12;

  const stageOpacity = interpolate(enter, [0, 1], [0, 1]) * (1 - exit);
  const stageY = interpolate(enter, [0, 1], [32, 0]) - exit * 12;
  const stageScale = interpolate(enter, [0, 1], [0.96, 1.0]) - exit * 0.025;

  return (
    <AbsoluteFill>
      <SceneHeadline
        lead="See what every"
        accent="sub-agent"
        tail="is doing."
        exitAt={226}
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
          <div
            style={{
              position: "relative",
              width: "100%",
              height: "100%",
              transform: `scale(${camScale})`,
              transformOrigin: "0% 0%",
            }}
          >
            <Img
              src={staticFile("assets/07-streaming.webp")}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
              }}
            />
          </div>
        </StageWindow>
      </div>
    </AbsoluteFill>
  );
};
