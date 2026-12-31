import React from "react";
import {
  AbsoluteFill,
  Audio,
  Easing,
  Sequence,
  interpolate,
  staticFile,
  useCurrentFrame,
} from "remotion";
import { SkyBackdrop } from "./components/SkyBackdrop";
import { Scene1Intro } from "./scenes/Scene1Intro";
import { Scene2Agents } from "./scenes/Scene2Agents";
import { Scene3Compare } from "./scenes/Scene3Compare";
import { Scene4Subagents } from "./scenes/Scene4Subagents";
import { Scene5FilesBrowser } from "./scenes/Scene5FilesBrowser";
import { Scene6UsageMcp } from "./scenes/Scene6UsageMcp";
import { Scene7PhoneApproval } from "./scenes/Scene7PhoneApproval";
import { Scene8Outro } from "./scenes/Scene8Outro";

export const FPS = 60;
export const TOTAL_FRAMES = 40 * FPS; // 2400 frames = exact 40.00 seconds

export const YumeTrailer: React.FC = () => {
  const frame = useCurrentFrame();

  // Warm end-of-day golden-hour glow washes smoothly into the painted cobalt sky from 34.8s -> 36.8s
  const outroWarmth = interpolate(frame, [2088, 2210], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.inOut(Easing.cubic),
  });

  return (
    <AbsoluteFill style={{ backgroundColor: "#1d4a9f" }}>
      {/* Mastered 40s stereo soundtrack (Serene View by Arulo + Kokoro am_onyx VO + subtle UI clicks) */}
      <Audio src={staticFile("audio/soundtrack.mp3")} volume={1} />

      {/* Living painted gouache sky canvas behind all real UI scenes and outro */}
      <SkyBackdrop warmth={outroWarmth} />

      {/* Scene 2: Real Yume home, agent picker, and active thread (4.40s - 10.25s) */}
      <Sequence from={264} durationInFrames={351}>
        <Scene2Agents />
      </Sequence>

      {/* Scene 3: Compare three agents in isolated worktrees + code diff (10.25s - 17.20s) */}
      <Sequence from={615} durationInFrames={417}>
        <Scene3Compare />
      </Sequence>

      {/* Scene 4: Live nested sub-agents in sidebar (17.20s - 21.25s) */}
      <Sequence from={1032} durationInFrames={243}>
        <Scene4Subagents />
      </Sequence>

      {/* Scene 5: Files code viewer -> Built-in Browser live preview (21.25s - 25.90s) */}
      <Sequence from={1275} durationInFrames={279}>
        <Scene5FilesBrowser />
      </Sequence>

      {/* Scene 6: Usage by model -> MCP tools (25.90s - 29.60s) */}
      <Sequence from={1554} durationInFrames={222}>
        <Scene6UsageMcp />
      </Sequence>

      {/* Scene 7: Desktop + Phone approval duet over Tailscale (29.60s - 35.25s) */}
      <Sequence from={1776} durationInFrames={339}>
        <Scene7PhoneApproval />
      </Sequence>

      {/* Scene 8: Painted moon logo outro on golden-hour cobalt sky (35.10s - 40.00s) */}
      <Sequence from={2106} durationInFrames={294}>
        <Scene8Outro />
      </Sequence>

      {/* Scene 1: Painted cobalt hero + cloud-drift reveal veil on top (0.00s - 4.55s) */}
      <Sequence from={0} durationInFrames={273}>
        <Scene1Intro />
      </Sequence>
    </AbsoluteFill>
  );
};
