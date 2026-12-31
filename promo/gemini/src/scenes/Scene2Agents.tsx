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
 * Scene 2 (4.40s - 10.25s -> 351 frames at 60fps):
 * Real Yume home workspace (01-home.webp) springs in right on the musical beat drop,
 * zooms smoothly onto the real agent picker (05-agent-picker.webp at local 2.0s = global 6.40s),
 * then pulls back into an active coding thread with git diff (02-thread-git.webp at local 4.25s).
 */
export const Scene2Agents: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // Window arrival spring (synced to 4.40s beat drop!)
  const enter = spring({
    frame,
    fps,
    config: { damping: 21, stiffness: 135, mass: 0.95 },
  });

  // Smooth exit right before Compare scene (frames 335..351)
  const exit = interpolate(frame, [333, 351], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.in(Easing.cubic),
  });

  // Camera zoom onto the agent picker menu (local 1.75s..2.35s = frames 105..141),
  // hold clearly readable until 4.05s (frame 243), then ease smoothly back out (frames 243..285)
  const zoomIn = interpolate(frame, [102, 144], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.inOut(Easing.cubic),
  });
  const zoomOut = interpolate(frame, [242, 286], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.inOut(Easing.cubic),
  });
  const camFocus = zoomIn * (1 - zoomOut);
  const camScale = 1.0 + camFocus * 0.42 + (1 - camFocus) * interpolate(frame, [0, 351], [0.0, 0.04]);

  // Cross-snap from 01-home -> 05-agent-picker right on click SFX at local 2.00s (frame 120)
  const pickerOpacity = interpolate(frame, [118, 126], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Smooth transition to active thread 02-thread-git at local 4.25s (frame 255)
  const threadOpacity = interpolate(frame, [252, 266], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const frameScale = interpolate(enter, [0, 1], [0.92, 1.0]) - exit * 0.03;
  const frameY = interpolate(enter, [0, 1], [48, 0]) - exit * 14;
  const frameOpacity = interpolate(enter, [0, 1], [0, 1]) * (1 - exit);

  return (
    <AbsoluteFill>
      <SceneHeadline
        lead="Use the agents"
        accent="you already have."
        exitAt={333}
      />

      <div
        style={{
          position: "absolute",
          top: 132,
          left: 0,
          right: 0,
          display: "flex",
          justifyContent: "center",
          opacity: frameOpacity,
          transform: `translate3d(0, ${frameY}px, 0) scale(${frameScale})`,
        }}
      >
        <StageWindow>
          <div
            style={{
              position: "relative",
              width: "100%",
              height: "100%",
              transform: `scale(${camScale})`,
              // Anchor zoom right onto the real agent picker popover in 05-agent-picker.webp!
              transformOrigin: "60% 84%",
            }}
          >
            {/* Base real screenshot: Yume home workspace */}
            <Img
              src={staticFile("assets/01-home.webp")}
              style={{
                position: "absolute",
                inset: 0,
                width: "100%",
                height: "100%",
                objectFit: "cover",
              }}
            />

            {/* Real screenshot: Agent picker dropdown open */}
            {pickerOpacity > 0.001 && (
              <Img
                src={staticFile("assets/05-agent-picker.webp")}
                style={{
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  opacity: pickerOpacity,
                }}
              />
            )}

            {/* Real screenshot: Active coding thread with git changes */}
            {threadOpacity > 0.001 && (
              <Img
                src={staticFile("assets/02-thread-git.webp")}
                style={{
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  opacity: threadOpacity,
                }}
              />
            )}
          </div>
        </StageWindow>
      </div>
    </AbsoluteFill>
  );
};
