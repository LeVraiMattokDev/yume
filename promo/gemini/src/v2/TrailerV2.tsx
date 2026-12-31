import { AbsoluteFill, Audio, staticFile, useCurrentFrame } from "remotion";
import { Dive, Hero } from "./art";
import { fade, spr } from "./motion";
import { Stage } from "./stage";
import { Line } from "./Titles";
import { DROP, FPS, HIT, SHOT, beat } from "./time";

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

export function TrailerV2() {
  const t = useCurrentFrame() / FPS, end = t - HIT;
  // The last chord also lifts the light for an instant.
  const flash = t < HIT ? 0 : 1 - spr(t, HIT, "travel");
  return (
    <AbsoluteFill style={{ background: "#0b48a4", overflow: "hidden" }}>
      <Audio src={staticFile("v2/audio/mix.wav")} />
      {t < DROP + 0.1 && <Hero t={t} push={spr(t, -1.5, "slow") * 0.06 + t * 0.006} dive={spr(t, DROP - 1.5, "slow") * 1.5} moon={{ x: 1652, y: 236, size: 400, rise: 1 }} />}
      {t >= DROP - 0.32 && t < HIT + 0.1 && <div style={{ position: "absolute", inset: 0, opacity: fade(t, DROP - 0.32, DROP - 0.16) * (1 - fade(t, HIT - 0.26, HIT - 0.1)) }}><Stage t={t} /></div>}
      {t >= HIT - 0.28 && <div style={{ position: "absolute", inset: 0, opacity: fade(t, HIT - 0.28, HIT - 0.12) }}><Hero t={end + 1.2} push={0.2 * (1 - spr(t, HIT - 0.3, "slow")) + 0.012 + Math.max(0, end) * 0.004} evening={0.55 + 0.45 * spr(t, HIT, "slow")} moon={{ x: 1200, y: 246, size: 400, rise: spr(t, HIT - 0.06, "travel") }} /></div>}
      <Dive t={t} open={DROP} />
      <Dive t={t} open={HIT} warm={1} />
      <div style={{ position: "absolute", inset: 0, background: "#fff4e2", mixBlendMode: "soft-light", opacity: flash * 0.75 }} />

      <Line t={t} from={beat(-8)} to={DROP - 1.42} text="Yume" size={168} style={{ left: 760, top: 372 }} />
      <Line t={t} from={beat(-5.5)} to={DROP - 1.42} text="All your coding agents in *one* *app*" size={56} style={{ left: 768, top: 578 }} />
      {TITLES.map(([text, from, to]) => <Line key={text} t={t} from={from + 0.04} to={to - 0.34} text={text} size={62} style={TITLE} />)}
      <Line t={t} from={SHOT.phone} to={SHOT.leave - 0.1} text="Approve from your *phone*" size={62} style={{ ...TITLE, top: 40 }} />
      <Line t={t} from={SHOT.phone + BEATS} to={SHOT.leave - 0.1} text="Over Tailscale" size={27} style={{ ...TITLE, top: 114, fontFamily: "var(--font-sans)", fontWeight: 500, letterSpacing: 0 }} />

      <Line t={t} from={HIT + 0.42} to={99} text="Yume" size={176} style={{ left: 760, width: 880, textAlign: "center", top: 396 }} />
      <Line t={t} from={HIT + 1.85} to={99} text="Free and open source" size={58} style={{ left: 760, width: 880, textAlign: "center", top: 606 }} />
      <Line t={t} from={HIT + 2.75} to={99} text="github.com/LeVraiMattokDev/yume" size={33} style={{ left: 760, width: 880, textAlign: "center", top: 696, fontFamily: "var(--font-sans)", fontWeight: 500, letterSpacing: "-0.005em" }} />
    </AbsoluteFill>
  );
}
const BEATS = 0.55;
