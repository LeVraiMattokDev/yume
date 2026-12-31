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
 * Scene 5 (21.25s - 25.90s -> 279 frames at 60fps):
 * Real 28-files.webp (Files panel showing format.ts code) ->
 * crisp tab-switch snap at local frame 129 (global 23.40s click SFX!) into
 * real 29-browser.webp (exact same thread, right pane flips to built-in Browser previewing localhost:5183!).
 */
export const Scene5FilesBrowser: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter = spring({
    frame,
    fps,
    config: { damping: 22, stiffness: 155, mass: 0.9 },
  });

  const exit = interpolate(frame, [262, 279], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.in(Easing.cubic),
  });

  // Gentle camera push onto right-hand Files code panel, then smooth glide back on Browser tab
  const pushIn = interpolate(frame, [0, 118], [1.03, 1.2], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });
  const pullBack = interpolate(frame, [135, 250], [0, 0.14], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.inOut(Easing.cubic),
  });

  // Crisp tab switch at local frame 129 (global 23.40s click!)
  const browserSwitch = spring({
    frame: Math.max(0, frame - 129),
    fps,
    config: { damping: 24, stiffness: 240, mass: 0.75 },
  });
  const browserOpacity =
    frame >= 129
      ? interpolate(browserSwitch, [0, 0.28], [0, 1], { extrapolateRight: "clamp" })
      : 0;

  // Tactile micro-pulse on tab switch
  const clickPulse =
    frame >= 129 && frame < 152
      ? 1 + Math.sin(interpolate(frame, [129, 152], [0, Math.PI])) * 0.012
      : 1;

  const camScale = (pushIn - pullBack) * clickPulse;

  const stageOpacity = interpolate(enter, [0, 1], [0, 1]) * (1 - exit);
  const stageY = interpolate(enter, [0, 1], [32, 0]) - exit * 12;
  const stageScale = interpolate(enter, [0, 1], [0.96, 1.0]) - exit * 0.025;

  return (
    <AbsoluteFill>
      <SceneHeadline
        lead="Read the code."
        accent="Check the result."
        exitAt={262}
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
              transformOrigin: "100% 34%",
            }}
          >
            {/* Real screenshot: Files code panel */}
            <Img
              src={staticFile("assets/28-files.webp")}
              style={{
                position: "absolute",
                inset: 0,
                width: "100%",
                height: "100%",
                objectFit: "cover",
              }}
            />

            {/* Real screenshot: Built-in Browser panel on exact same thread */}
            {browserOpacity > 0.001 && (
              <Img
                src={staticFile("assets/29-browser.webp")}
                style={{
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  opacity: browserOpacity,
                }}
              />
            )}
          </div>
        </StageWindow>
      </div>
    </AbsoluteFill>
  );
};
