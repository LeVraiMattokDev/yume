import { AbsoluteFill, Audio, Img, continueRender, delayRender, staticFile, useCurrentFrame } from "remotion";
import { clamp, ramp, smooth, spring } from "./motion";
import { evening, OpenSky, Passage, Scene } from "./Sky";
import { Line } from "./Titles";
import { CUT, FPS, T0 } from "./time";
import { MOON, Phone, Window } from "./Window";

const fonts = delayRender("fonts");
Promise.all([
  new FontFace("Onest", `url(${staticFile("onest.woff2")})`, { weight: "100 900" }).load(),
  new FontFace("Fraunces", `url(${staticFile("fraunces.woff2")})`, { weight: "100 900" }).load(),
]).then((all) => { for (const f of all) (document.fonts as unknown as Set<FontFace>).add(f); continueRender(fonts); });

const wordmark = { fontFamily: "Fraunces", fontWeight: 600, fontVariationSettings: '"SOFT" 100, "WONK" 0', letterSpacing: "-0.015em" } as const;
const center = (y: number, size: number) => ({ left: 0, width: 1920, textAlign: "center" as const, top: y, fontSize: size, lineHeight: 1.1 });
const TITLE = center(94, 66);

function Intro({ t }: { t: number }) {
  // The first line is there on frame 0: it is also the thumbnail.
  const out = smooth(ramp(t, 3.25, 3.6));
  return (
    <>
      <div style={{ position: "absolute", left: 72, top: 58, display: "flex", alignItems: "center", gap: 16, opacity: 1 - out }}>
        <Img src={staticFile("paint/logo.png")} style={{ height: 50 }} />
        <span style={{ ...wordmark, color: "#fff", fontSize: 42, lineHeight: 1 }}>Yume</span>
      </div>
      <Line t={t} from={-1} to={3.25} text="Every agent." style={{ left: 762, top: 400, fontSize: 118, lineHeight: 1.08 }} />
      <Line t={t} from={1.55} to={3.31} text="One place." step={0.09} w={10} style={{ left: 762, top: 532, fontSize: 118, lineHeight: 1.08 }} />
    </>
  );
}

function Outro({ t }: { t: number }) {
  const u = t - CUT.moon;
  if (u < -0.4) return null;
  const moon = spring(u + 0.38, 9, 0.8);
  const box = { left: MOON.x - 600, width: 1200, textAlign: "center" as const };
  return (
    <div style={{ position: "absolute", inset: 0 }}>
      <Img src={staticFile("paint/logo.png")} style={{ position: "absolute", left: MOON.x - 122, top: MOON.y - 140 + Math.sin(u * 0.9) * 3, height: 280, opacity: clamp(moon * 1.4), transform: `scale(${0.62 + 0.38 * moon}) rotate(${(1 - moon) * -16}deg)` }} />
      <Line t={t} from={CUT.moon + 0.42} to={99} text="Yume" style={{ ...box, ...wordmark, top: 486, fontSize: 150, lineHeight: 1.05 }} w={9} />
      <Line t={t} from={CUT.moon + 1.15} to={99} text="Free and open source." style={{ ...box, top: 668, fontSize: 56, lineHeight: 1.1 }} />
      <Line t={t} from={CUT.moon + 1.75} to={99} text="github.com/LeVraiMattokDev/yume" style={{ ...box, top: 754, fontSize: 36, lineHeight: 1.2, fontWeight: 500, letterSpacing: "-0.01em" }} />
    </div>
  );
}

export function Trailer() {
  const t = useCurrentFrame() / FPS;
  const dive = Math.max(0, t - (T0 - 1.55)) ** 2.4 * 0.42;
  const back = t > CUT.leave - 0.1;
  // The return to the painting starts close and settles back, the mirror of the way in.
  const settle = 0.2 * (1 - spring(t - (CUT.leave - 0.1), 2.6)) + 0.004 * Math.max(0, t - CUT.leave);
  return (
    <AbsoluteFill style={{ background: "#0b48a4", overflow: "hidden" }}>
      {t < T0 && <Scene t={t} push={t * 0.013} dive={dive} />}
      {t >= T0 - 0.2 && t < CUT.leave + 0.8 && <div style={{ position: "absolute", inset: 0, opacity: smooth(ramp(t, T0 - 0.2, T0 - 0.05)) }}><OpenSky t={t - T0} /></div>}
      {back && <div style={{ position: "absolute", inset: 0, opacity: smooth(ramp(t, CUT.leave - 0.1, CUT.leave + 0.6)) }}><Scene t={t - CUT.leave + 1} push={settle} evening={evening(t)} moon={false} clear={1} /></div>}
      {t < 3.8 && <Intro t={t} />}
      <Audio src={staticFile("audio/mix.wav")} />
      <Window t={t} />
      <Phone t={t} />
      <Line t={t} from={T0 + 0.4} to={CUT.compare - 0.2} text="Use the agents you already have." style={TITLE} />
      <Line t={t} from={CUT.compare + 0.05} to={CUT.agents - 0.2} text="Same task. Different agents." style={TITLE} />
      {["See what", "every sub-agent", "is doing."].map((l, i) => <Line key={l} t={t} from={CUT.agents + 0.05 + i * 0.1} to={CUT.code - 0.2} text={l} style={{ left: 214, top: 408 + i * 92, fontSize: 84, lineHeight: 1.1 }} />)}
      <Line t={t} from={CUT.code + 0.05} to={23.02} text="Read the code." style={TITLE} />
      <Line t={t} from={23.2} to={CUT.usage - 0.18} text="Check the result." style={TITLE} />
      <Line t={t} from={CUT.usage + 0.05} to={CUT.mcp - 0.16} text="Track usage." style={TITLE} />
      <Line t={t} from={CUT.mcp + 0.05} to={CUT.phone - 0.18} text="Connect your tools." style={TITLE} />
      <Line t={t} from={CUT.phone + 0.05} to={CUT.leave - 0.1} text="Away from your desk? Use your phone." style={{ ...TITLE, top: 82 }} />
      <Line t={t} from={CUT.phone + 0.75} to={CUT.leave - 0.1} text="Over Tailscale" style={{ ...center(168, 32), fontWeight: 500, letterSpacing: "-0.01em" }} />
      <Outro t={t} />
      <Passage t={t} />
    </AbsoluteFill>
  );
}
