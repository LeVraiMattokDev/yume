import type { ReactNode } from "react";
import { AbsoluteFill, Audio, Img, staticFile, useCurrentFrame } from "remotion";
import { Hero, dive } from "../v3/art";
import { fade, spr } from "../v3/motion";
import { type Shot, Stage } from "./stage";
import { Line } from "../v3/Titles";
import { DROP, FPS, HIT, SHOT, beat } from "../v3/time";
import { Clouds, Glow } from "./dive";

const SWAP = 0.1;
const Layer = ({ opacity, children }: { opacity: number; children: ReactNode }) => <div style={{ position: "absolute", inset: 0, opacity }}>{children}</div>;
const TITLE = { left: 0, width: 1920, textAlign: "center", top: 54 } as const;
const TITLES: [string, number, number][] = [
  ["Pick your *agent*", DROP + 0.25, SHOT.compare],
  ["One task, *three* *agents*", SHOT.compare, SHOT.results],
  ["Compare the *results*", SHOT.results, SHOT.agents],
  ["Follow every *sub-agent*", SHOT.agents, SHOT.code],
  ["Read the *code*", SHOT.code, SHOT.page],
  ["Try the *page*", SHOT.page, SHOT.usage],
  ["See what you *spend*", SHOT.usage, SHOT.mcp],
  ["Add *MCP* *servers*", SHOT.mcp, SHOT.phone],
];

/** `Last` replaces the shot with the phone, `audio` the mix. */
export function TrailerV4({ Last, audio = "v4/audio/mix.wav" }: { Last?: Shot; audio?: string }) {
  const t = useCurrentFrame() / FPS, end = t - HIT;
  // The light also lifts towards the last chord, over 0.4 s, and falls back after it.
  const lift = t < HIT ? fade(t, HIT - 0.42, HIT) : 1 - spr(t, HIT, "travel");
  return (
    <AbsoluteFill style={{ background: "#0b48a4", overflow: "hidden" }}>
      <Audio src={staticFile(audio)} />
      {/* Both dives cross from one place to the next in 0.4 s, behind the clouds: there is a picture in every frame. */}
      {t < DROP + SWAP && <Hero t={t} push={spr(t, -1.5, "slow") * 0.06 + t * 0.006} dive={dive(t, DROP) * 1.9} moon={{ x: 1652, y: 236, size: 400, rise: 1 }} />}
      {t >= DROP - 0.36 && t < HIT - 0.8 && <Layer opacity={fade(t, DROP - 0.36, DROP + 0.04)}><Stage t={t} Last={Last} /></Layer>}
      {/* On the way out the windows sink into the painted sky first, so the clouds never fight with white panels. */}
      {t > HIT - 1.4 && t < HIT + SWAP && <Layer opacity={fade(t, HIT - 1.4, HIT - 0.88)}><Img src={staticFile("v3/paint/sky.webp")} style={{ width: 1920, height: 1080 }} /></Layer>}
      {t >= HIT - 0.36 && <Layer opacity={fade(t, HIT - 0.36, HIT + 0.04)}><Hero t={end + 1.2} push={0.2 * (1 - spr(t, HIT - 0.3, "slow")) + 0.012 + Math.max(0, end) * 0.004} evening={0.55 + 0.45 * spr(t, HIT, "slow")} moon={{ x: 1200, y: 246, size: 400, rise: spr(t, HIT - 0.06, "travel") }} /></Layer>}
      <Clouds t={t} open={DROP} />
      <Clouds t={t} open={HIT} />
      <Glow t={t} open={DROP} color="226, 236, 252" />
      <Glow t={t} open={HIT} color="250, 228, 212" />
      <div style={{ position: "absolute", inset: 0, background: "#fff4e2", mixBlendMode: "soft-light", opacity: lift * 0.75 }} />

      <Line t={t} from={beat(-8)} to={DROP - 1.58} text="Yume" size={168} style={{ left: 760, top: 372 }} />
      <Line t={t} from={beat(-5)} to={DROP - 1.62} text="All your coding agents in *one* *app*" size={56} style={{ left: 768, top: 588 }} />
      {TITLES.map(([text, from, to]) => <Line key={text} t={t} from={from + 0.04} to={to - 0.34} text={text} size={62} style={TITLE} />)}
      <Line t={t} from={SHOT.phone} to={SHOT.leave - 0.1} text="Approve from your *phone*" size={62} style={{ ...TITLE, top: 40 }} />
      <Line t={t} from={SHOT.phone + BEATS} to={SHOT.leave - 0.1} text="Over Tailscale" size={27} style={{ ...TITLE, top: 114, fontFamily: "var(--font-sans)", fontWeight: 500, letterSpacing: 0 }} />

      <Line t={t} from={beat(58.4)} to={99} text="Yume" size={176} style={{ left: 760, width: 880, textAlign: "center", top: 396 }} />
      <Line t={t} from={beat(60.6)} to={99} text="Free and open source" size={58} style={{ left: 760, width: 880, textAlign: "center", top: 606 }} />
      <Line t={t} from={beat(62.8)} to={99} text="github.com/LeVraiMattokDev/yume" size={33} style={{ left: 760, width: 880, textAlign: "center", top: 696, fontFamily: "var(--font-sans)", fontWeight: 500, letterSpacing: "-0.005em" }} />
    </AbsoluteFill>
  );
}
const BEATS = 0.55;
