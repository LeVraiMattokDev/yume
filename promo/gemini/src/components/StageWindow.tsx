import React from "react";

interface StageWindowProps {
  children: React.ReactNode;
  /** Container width (default 1472px = exact 16:10 at 920px height) */
  width?: number;
  height?: number;
  style?: React.CSSProperties;
}

/**
 * Clean flat frame for real Yume desktop screenshots (2880x1800, 16:10).
 * No fake laptop bezel or generated mockup: just Yume's authentic rounded-panel geometry
 * and midnight-blue downward ink shadow floating over the cobalt sky.
 */
export const StageWindow: React.FC<StageWindowProps> = ({
  children,
  width = 1464,
  height = 915,
  style,
}) => {
  return (
    <div
      style={{
        position: "relative",
        width,
        height,
        borderRadius: 24,
        overflow: "hidden",
        backgroundColor: "#2457b8",
        border: "1.5px solid rgba(247, 249, 253, 0.34)",
        boxShadow:
          "0 4px 0 rgba(13, 31, 71, 0.14), 0 38px 78px -22px rgba(6, 18, 48, 0.72)",
        ...style,
      }}
    >
      {children}
    </div>
  );
};
