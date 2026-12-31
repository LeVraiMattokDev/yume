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
 * Scene 3 (10.25s - 17.20s -> 417 frames at 60fps):
 * Hero feature: Compare multiple agents on the exact same task, each in its own worktree.
 * - 0.00s - 1.70s (frames 0..102): 35-compare-setup.webp zoomed onto the prompt & 3 agent chips
 * - 1.70s - 5.30s (frames 102..318): 36-compare.webp full 3-column comparison held cleanly >3.5s!
 * - 5.30s - 6.95s (frames 318..417): 37-compare-files.webp side-by-side code diffs
 */
export const Scene3Compare: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter = spring({
    frame,
    fps,
    config: { damping: 22, stiffness: 155, mass: 0.9 },
  });

  const exit = interpolate(frame, [400, 417], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.in(Easing.cubic),
  });

  // Beat 1: Compare setup (frames 0..102) gently zooms in on prompt + 3 selected agents
  const setupScale = interpolate(frame, [0, 102], [1.16, 1.24], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Beat 2: Hero 3-column Compare view springs in right on 11.95s click SFX (local frame 102)
  const compareSpring = spring({
    frame: Math.max(0, frame - 102),
    fps,
    config: { damping: 22, stiffness: 180, mass: 0.85 },
  });
  const compareOpacity = frame >= 102 ? interpolate(compareSpring, [0, 0.35], [0, 1], { extrapolateRight: "clamp" }) : 0;
  // Gentle cinematic camera float across the 3 columns (Moon / Star / Cloud), keeping all 3 visible!
  const compareScale =
    interpolate(compareSpring, [0, 1], [0.96, 1.0]) +
    interpolate(frame, [102, 318], [0.0, 0.055], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    });

  // Beat 3: Compare code diffs (37-compare-files.webp) crisp snap at local frame 318 (global 15.55s)
  const filesSpring = spring({
    frame: Math.max(0, frame - 318),
    fps,
    config: { damping: 24, stiffness: 200, mass: 0.8 },
  });
  const filesOpacity = frame >= 318 ? interpolate(filesSpring, [0, 0.3], [0, 1], { extrapolateRight: "clamp" }) : 0;
  const filesScale = interpolate(frame, [318, 417], [1.04, 1.11], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const stageOpacity = interpolate(enter, [0, 1], [0, 1]) * (1 - exit);
  const stageY = interpolate(enter, [0, 1], [32, 0]) - exit * 12;
  const stageScale = interpolate(enter, [0, 1], [0.96, 1.0]) - exit * 0.025;

  return (
    <AbsoluteFill>
      <SceneHeadline
        lead="Same task."
        accent="Different agents."
        badge="Up to 4 agents  ·  Isolated worktrees"
        exitAt={400}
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
          {/* Beat 1: Compare setup */}
          <Img
            src={staticFile("assets/35-compare-setup.webp")}
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              objectFit: "cover",
              transform: `scale(${setupScale})`,
              transformOrigin: "54% 58%",
            }}
          />

          {/* Beat 2: Hero 3-column Compare view (Moon / Star / Cloud) */}
          {compareOpacity > 0.001 && (
            <Img
              src={staticFile("assets/36-compare.webp")}
              style={{
                position: "absolute",
                inset: 0,
                width: "100%",
                height: "100%",
                objectFit: "cover",
                opacity: compareOpacity,
                transform: `scale(${compareScale})`,
                transformOrigin: "55% 46%",
              }}
            />
          )}

          {/* Beat 3: Side-by-side code diff comparison */}
          {filesOpacity > 0.001 && (
            <Img
              src={staticFile("assets/37-compare-files.webp")}
              style={{
                position: "absolute",
                inset: 0,
                width: "100%",
                height: "100%",
                objectFit: "cover",
                opacity: filesOpacity,
                transform: `scale(${filesScale})`,
                transformOrigin: "58% 44%",
              }}
            />
          )}
        </StageWindow>
      </div>
    </AbsoluteFill>
  );
};
