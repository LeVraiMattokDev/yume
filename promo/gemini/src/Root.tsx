import React from "react";
import { Composition } from "remotion";
import { YumeTrailer, FPS, TOTAL_FRAMES } from "./YumeTrailer";

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="YumeTrailer"
      component={YumeTrailer}
      durationInFrames={TOTAL_FRAMES}
      fps={FPS}
      width={1920}
      height={1080}
    />
  );
};
