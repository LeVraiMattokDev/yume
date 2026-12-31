import { Composition } from "remotion";
import { Trailer } from "./Trailer";
import { END, FPS } from "./time";
export const Root = () => <Composition id="Trailer" component={Trailer} fps={FPS} width={1920} height={1080} durationInFrames={Math.round(END * FPS)} />;
