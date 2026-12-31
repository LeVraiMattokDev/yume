import React from "react";
import { Composition } from "remotion";
import { TrailerV2 } from "./v2/TrailerV2";
import { END } from "./v2/time";
import { TrailerV3 } from "./v3/TrailerV3";
import { YumeTrailer, FPS, TOTAL_FRAMES } from "./YumeTrailer";

export const RemotionRoot: React.FC = () => {
  return (
    <>
    <Composition id="TrailerV3" component={TrailerV3} durationInFrames={Math.round(END * FPS)} fps={FPS} width={1920} height={1080} />
    <Composition id="TrailerV2" component={TrailerV2} durationInFrames={Math.round(END * FPS)} fps={FPS} width={1920} height={1080} />
    <Composition
      id="YumeTrailer"
      component={YumeTrailer}
      durationInFrames={TOTAL_FRAMES}
      fps={FPS}
      width={1920}
      height={1080}
    />
    </>
  );
};
