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
 * Scene 7 (29.60s - 35.25s -> 339 frames at 60fps):
 * Desktop waiting for approval (06-approval.webp) + real phone screenshot of the EXACT SAME
 * approval prompt (45-phone-approval.webp) in a minimalist flat frame (no fake 3D phone mockup!).
 * At local frame 186 (global 32.70s tap SFX!), a crisp subtle tap ripple lands dead-center on
 * the phone's real cobalt "Allow" button (x: 83.0%, y: 54.4%), and desktop immediately resumes
 * active work (02-thread-git.webp) before gliding away to reveal the painted sky outro.
 */
export const Scene7PhoneApproval: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter = spring({
    frame,
    fps,
    config: { damping: 22, stiffness: 155, mass: 0.9 },
  });

  // Phone enters at local frame 72 (global 30.80s) as desktop shifts gently left
  const duet = spring({
    frame: Math.max(0, frame - 72),
    fps,
    config: { damping: 21, stiffness: 135, mass: 0.95 },
  });

  // Tap on Allow button right at local frame 186 (global 32.70s click SFX!)
  const tapAge = frame - 186;
  const tapActive = tapAge >= 0 && tapAge <= 42;
  const tapScale = tapActive
    ? interpolate(tapAge, [0, 42], [0.4, 2.8], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
        easing: Easing.out(Easing.cubic),
      })
    : 0;
  const tapOpacity = tapActive
    ? interpolate(tapAge, [0, 8, 42], [0, 0.95, 0], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      })
    : 0;
  const phonePress =
    tapAge >= 0 && tapAge <= 16
      ? 1 - Math.sin(interpolate(tapAge, [0, 16], [0, Math.PI])) * 0.016
      : 1;

  // Desktop resumes active coding right after approval (local frame 200 = global 32.93s)
  const resumed = spring({
    frame: Math.max(0, frame - 200),
    fps,
    config: { damping: 22, stiffness: 190, mass: 0.85 },
  });
  const resumedOpacity =
    frame >= 200
      ? interpolate(resumed, [0, 0.4], [0, 1], { extrapolateRight: "clamp" })
      : 0;

  // Smooth shrink & release back into the painted sky at local frames 302..339 (global 34.63s..35.25s)
  const exit = interpolate(frame, [300, 339], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.inOut(Easing.cubic),
  });

  // Desktop transforms
  const desktopX = interpolate(duet, [0, 1], [0, -228]);
  const desktopScale =
    interpolate(enter, [0, 1], [0.95, 1.0]) *
    interpolate(duet, [0, 1], [1.0, 0.84]) *
    (1 - exit * 0.14);
  const desktopY = interpolate(enter, [0, 1], [32, 0]) + exit * 48;
  const desktopInnerZoom = interpolate(duet, [0, 1], [1.14, 1.02]);

  // Phone transforms (flat clean frame: 390x844, exact 780:1688 aspect ratio!)
  const phoneX = interpolate(duet, [0, 1], [260, 0]);
  const phoneY = interpolate(duet, [0, 1], [140, 0]) + exit * 75;
  const phoneOpacity = interpolate(duet, [0, 0.35], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  }) * (1 - exit);
  const phoneScale = (0.94 + duet * 0.06) * phonePress * (1 - exit * 0.12);

  const stageOpacity = interpolate(enter, [0, 1], [0, 1]) * (1 - exit);

  return (
    <AbsoluteFill>
      <SceneHeadline
        lead="Away from your desk?"
        accent="Use your phone."
        badge="Over Tailscale"
        badgeMono
        exitAt={296}
      />

      {/* Desktop Yume window (left side of duet) */}
      <div
        style={{
          position: "absolute",
          top: 136,
          left: 0,
          right: 0,
          display: "flex",
          justifyContent: "center",
          opacity: stageOpacity,
          transform: `translate3d(${desktopX}px, ${desktopY}px, 0) scale(${desktopScale})`,
        }}
      >
        <div style={{ position: "relative" }}>
          <StageWindow>
            <div
              style={{
                position: "relative",
                width: "100%",
                height: "100%",
                transform: `scale(${desktopInnerZoom})`,
                transformOrigin: "54% 52%",
              }}
            >
              {/* Waiting approval on desktop */}
              <Img
                src={staticFile("assets/06-approval.webp")}
                style={{
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                }}
              />

              {/* Resumed active work after phone approval */}
              {resumedOpacity > 0.001 && (
                <Img
                  src={staticFile("assets/02-thread-git.webp")}
                  style={{
                    position: "absolute",
                    inset: 0,
                    width: "100%",
                    height: "100%",
                    objectFit: "cover",
                    opacity: resumedOpacity,
                  }}
                />
              )}
            </div>
          </StageWindow>

          {/* Crisp status pill perched cleanly above the desktop frame rim (never covers UI) */}
          {resumedOpacity > 0.01 && (
            <div
              className="font-sans"
              style={{
                position: "absolute",
                top: -22,
                right: 28,
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "10px 20px",
                borderRadius: 999,
                backgroundColor: "rgba(13, 31, 71, 0.92)",
                border: "1.5px solid rgba(63, 154, 107, 0.78)",
                color: "#fbfcfe",
                fontSize: 18,
                fontWeight: 500,
                boxShadow: "0 10px 28px rgba(6, 18, 48, 0.45)",
                opacity: resumedOpacity,
                transform: `translate3d(0, ${interpolate(resumed, [0, 1], [-10, 0])}px, 0)`,
                zIndex: 25,
              }}
            >
              <span
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: 999,
                  backgroundColor: "#3f9a6b",
                  display: "inline-block",
                }}
              />
              Approved from phone
            </div>
          )}
        </div>
      </div>

      {/* Real phone screenshot in a clean flat rounded frame (NO fake hardware bezel!) */}
      {phoneOpacity > 0.001 && (
        <div
          style={{
            position: "absolute",
            right: 118,
            top: 158,
            width: 392,
            height: 848,
            borderRadius: 38,
            overflow: "hidden",
            border: "2px solid rgba(247, 249, 253, 0.44)",
            boxShadow:
              "0 4px 0 rgba(13, 31, 71, 0.16), 0 42px 84px -20px rgba(6, 18, 48, 0.78)",
            opacity: phoneOpacity,
            transform: `translate3d(${phoneX}px, ${phoneY}px, 0) scale(${phoneScale})`,
            zIndex: 20,
          }}
        >
          <Img
            src={staticFile("assets/45-phone-approval.webp")}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
            }}
          />

          {/* Subtle tap ripple centered precisely on the real Allow button (x: 83.0%, y: 54.4%) */}
          {tapActive && (
            <div
              style={{
                position: "absolute",
                left: "83.0%",
                top: "54.4%",
                width: 48,
                height: 48,
                marginLeft: -24,
                marginTop: -24,
                borderRadius: 999,
                border: "3px solid #f5c25a",
                backgroundColor: "rgba(245, 194, 90, 0.28)",
                opacity: tapOpacity,
                transform: `scale(${tapScale})`,
                pointerEvents: "none",
              }}
            />
          )}
        </div>
      )}
    </AbsoluteFill>
  );
};
