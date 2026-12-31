import React from "react";
import {
  AbsoluteFill,
  Audio,
  Composition,
  Img,
  registerRoot,
  spring,
  staticFile,
  useCurrentFrame,
} from "remotion";
import "@fontsource-variable/dm-sans";
import "@fontsource/fraunces/600.css";

const shots = {
  home: "01-home",
  picker: "05-agent-picker",
  setup: "35-compare-setup",
  compare: "36-compare",
  files: "28-files",
  preview: "29-browser",
  usage: "27-usage-models",
  tools: "04-mcp",
  edit: "06-approval",
  phone: "45-phone-approval",
};
const fps = 30;
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x));
const rise = (frame: number, start: number, duration = 0.7) =>
  spring({
    frame: frame - start * fps,
    fps,
    durationInFrames: Math.round(duration * fps),
    config: { mass: 1, stiffness: 150, damping: 22 },
  });
const pos = (left: number, top: number): React.CSSProperties => ({
  position: "absolute",
  left,
  top,
});
const cover: React.CSSProperties = {
  ...pos(0, 0),
  width: "100%",
  height: "100%",
};
const serif = { fontFamily: "Fraunces", fontWeight: 600 };
const glow = "0 24px 60px #031b5740, 0 4px 12px #031b5726";
const Hero = () => {
  const f = useCurrentFrame(),
    t = f / fps;
  const exit = smooth((t - 2.65) / 0.95);
  const src = staticFile("hero-character-cobalt-sky.png");
  return (
    <AbsoluteFill
      style={{
        transform: "scale(" + (1.106 + 0.015 * t + 0.09 * exit) + ")",
        transformOrigin: "79% 0%",
        opacity: 1 - exit,
      }}
    >
      <Img src={src} style={cover} />
      {/* A feathered patch from the adjacent unlettered paint. The lower credit is below the gate. */}
      <div
        style={{
          ...pos(752, 45),
          width: 416,
          height: 170,
          overflow: "hidden",
          maskImage: "radial-gradient(ellipse, black 62%,transparent 100%)",
        }}
      >
        <Img src={src} style={{ ...pos(-295, -45), width: 1920 }} />
      </div>
    </AbsoluteFill>
  );
};

function Words({
  lines,
  x,
  y,
  size,
  at,
  center = false,
}: {
  lines: string[];
  x: number;
  y: number;
  size: number;
  at: number;
  center?: boolean;
}) {
  const f = useCurrentFrame();
  return (
    <div
      style={{
        ...pos(x, y),
        fontSize: size,
        fontWeight: 610,
        letterSpacing: "-.058em",
        lineHeight: 1.04,
        whiteSpace: "nowrap",
        textAlign: center ? "center" : "left",
        transform: center ? "translateX(-50%)" : "",
        textShadow: "0 3px 20px #07246430",
      }}
    >
      {lines.map((line, i) => {
        const p = rise(f, at + i * 0.113, 0.56);
        return (
          <div
            key={line}
            style={{
              opacity: p,
              transform: "translateY(" + 45 * (1 - p) + "px)",
              color: i ? "#cce8ff" : "white",
            }}
          >
            {line}
          </div>
        );
      })}
    </div>
  );
}

type Region = [number, number, number, number];
// Coordinates in original capture pixels. Only the camera and crop move.
function Crop({
  shot,
  box,
  x,
  y,
  width,
  r = 30,
  children,
  shadow = true,
}: {
  shot: keyof typeof shots;
  box: Region;
  x: number;
  y: number;
  width: number;
  r?: number;
  children?: React.ReactNode;
  shadow?: boolean;
}) {
  const [l, t, w, h] = box,
    s = width / w;
  return (
    <div
      style={{
        ...pos(x, y),
        width,
        height: h * s,
        overflow: "hidden",
        borderRadius: r,
        boxShadow: shadow ? glow : "",
      }}
    >
      <Img
        src={staticFile(shots[shot] + ".webp")}
        style={{
          ...pos(-l * s, -t * s),
          width: (shot === "phone" ? 780 : 2880) * s,
        }}
      />
      {children}
    </div>
  );
}
function Tap({ x, y, at }: { x: number; y: number; at: number }) {
  const p = clamp((useCurrentFrame() / fps - at) / 0.55);
  return p > 0 && p < 1 ? (
    <div
      style={{
        ...pos(x - 60, y - 60),
        width: 112,
        height: 112,
        borderRadius: "50%",
        border: "4px solid #78caff",
        background: "#a9ddff60",
        opacity: 1 - p,
        transform: "scale(" + Math.sqrt(p) * 1.3 + ")",
      }}
    />
  ) : null;
}

const Film = () => {
  const f = useCurrentFrame(),
    t = f / fps;
  const go = (a: number, d = 0.7) => rise(f, a, d);
  const ease = (a: number, d: number) => smooth((t - a) / d);
  const dusk = ease(27, 8.5);
  const zoom = go(4.41, 1.12);
  const wide = 1630 + zoom * 920;
  const end = go(35.38, 0.94);
  const pick = go(6.32);
  const choose = ease(15.27, 0.74);
  const slide = go(30.58, 0.85);
  const phone = go(32.26, 0.84);
  const wipe = ease(34.56, 0.92);
  return (
    <AbsoluteFill
      style={{
        background: "#104692",
        color: "white",
        fontFamily: "DM Sans Variable",
        overflow: "hidden",
      }}
    >
      <Audio src={staticFile("mix.flac")} />
      {["day", "dusk"].map((sky, i) => (
        <Img
          key={sky}
          src={staticFile(sky + ".jpg")}
          style={{
            ...cover,
            opacity: i ? dusk : 1,
            transform:
              "scale(" +
              (1.12 - 0.002 * t) +
              ") translateX(" +
              (0.1 * t - 2) +
              "%)",
          }}
        />
      ))}
      <AbsoluteFill
        style={{
          background:
            "linear-gradient(180deg,#00174c44, #08277547 70%,transparent)",
          opacity: 1 - dusk,
        }}
      />
      {t < 3.65 && (
        <>
          <Hero />
          <div
            style={{
              opacity: 1 - ease(2.57, 0.5),
              transform: "translateY(" + -36 * ease(2.57, 0.5) + "px)",
            }}
          >
            <Words
              lines={["Every agent.", "One place."]}
              x={1005}
              y={379}
              size={122}
              at={-0.32}
            />
          </div>
        </>
      )}
      {t >= 2.95 && t < 6.8 && (
        <AbsoluteFill
          style={{
            opacity: 1 - ease(6.25, 0.48),
            transform: "translateY(" + (1 - go(2.95, 0.95)) * 1060 + "px)",
          }}
        >
          <Crop
            shot="home"
            box={[0, 0, 2880, 1800]}
            x={145 - zoom * 68}
            y={42 - zoom * 238}
            width={wide}
            r={34}
          />
          {zoom > 0 && (
            <AbsoluteFill
              style={{
                opacity: zoom,
                background:
                  "linear-gradient(90deg, transparent 22%, #082865f5 42%,#082865f5)",
              }}
            >
              <Words
                lines={["All your threads.", "One desktop."]}
                x={822}
                y={412}
                size={100}
                at={4.6}
              />
            </AbsoluteFill>
          )}
        </AbsoluteFill>
      )}
      {t >= 6.28 && t < 10 && (
        <AbsoluteFill
          style={{
            opacity: 1 - ease(9.46, 0.47),
            transform: "translateY(" + -100 * ease(9.46, 0.47) + "px)",
          }}
        >
          <Words
            lines={["Keep your", "subscriptions."]}
            x={117}
            y={410}
            size={99}
            at={6.46}
          />
          <Crop
            shot="picker"
            box={[1127, 918, 958, 719]}
            x={913 + 130 * (1 - pick)}
            y={180 + 920 * (1 - pick) - 8 * (t - 6.3)}
            width={900}
            r={36}
          />
        </AbsoluteFill>
      )}
      {t >= 9.51 && t < 12.36 && (
        <AbsoluteFill style={{ opacity: 1 - ease(11.9, 0.45) }}>
          <Crop
            shot="setup"
            box={[880, 377, 1628, 754]}
            x={117}
            y={252 + (1 - go(9.51)) * 880 - 14 * (t - 10)}
            width={1686}
            r={38}
          >
            <Tap at={11.79} x={1547} y={605} />
          </Crop>
          <Words
            lines={["One prompt. Up to four agents."]}
            x={960}
            y={91}
            size={85}
            at={9.63}
            center
          />
        </AbsoluteFill>
      )}
      {t >= 11.94 && t < 17.3 && (
        <AbsoluteFill
          style={{
            opacity: 1 - ease(16.81, 0.46),
            transform: "translateY(" + -180 * ease(16.8, 0.46) + "px)",
          }}
        >
          <Words
            lines={[
              choose > 0.48
                ? "Keep your favorite."
                : "Same task. Different agents.",
            ]}
            x={960}
            y={62}
            size={78}
            at={choose > 0.48 ? 15.6 : 12.04}
            center
          />
          {[0, 1, 2].map((i) => {
            const p = go(11.94 + i * 0.145, 0.85);
            const w = 470 + choose * 19;
            return (
              <div key={i} style={{ opacity: p * (i ? 1 - 0.32 * choose : 1) }}>
                <Crop
                  shot="compare"
                  box={[528 + i * 784, 192, 760, 1368]}
                  x={960 + (i - 1) * 500 - w / 2}
                  y={184 + 950 * (1 - p) - choose * 25 + (i ? choose * 25 : 0)}
                  width={i ? 470 : w}
                  r={34}
                >
                  {i === 0 && <Tap at={16.12} x={107} y={838} />}
                </Crop>
              </div>
            );
          })}
        </AbsoluteFill>
      )}
      {t >= 16.88 && t < 21.12 && (
        <AbsoluteFill style={{ opacity: 1 - ease(20.64, 0.48) }}>
          <Words
            lines={["Which sub-agent", "needs you?"]}
            x={115}
            y={388}
            size={94}
            at={17.02}
          />
          <Crop
            shot="compare"
            box={[15, 458, 496, 334]}
            x={965}
            y={230 + 890 * (1 - go(16.9, 0.85)) - 10 * (t - 17)}
            width={820}
            r={33}
          >
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                style={{
                  ...pos(0, 217 + i * 109),
                  width: "100%",
                  height: 110,
                  background: "#1856af",
                  opacity: 1 - go(17.48 + i * 0.23, 0.37),
                }}
              />
            ))}
            <Tap at={19.57} x={749} y={497} />
          </Crop>
        </AbsoluteFill>
      )}
      {t >= 20.68 && t < 25.81 && (
        <AbsoluteFill style={{ opacity: 1 - ease(25.28, 0.5) }}>
          <div style={{ opacity: 1 - ease(22.64, 0.35) }}>
            <Words
              lines={["Open the file."]}
              x={122}
              y={465}
              size={105}
              at={20.78}
            />
          </div>
          <Words
            lines={["Preview it", "inside Yume."]}
            x={122}
            y={412}
            size={108}
            at={22.98}
          />
          {(["files", "preview"] as const).map((shot, i) => {
            const p = go(i ? 22.76 : 20.68, 0.7);
            return (
              <div
                key={shot}
                style={{ opacity: p * (i ? 1 : 1 - ease(22.85, 0.42)) }}
              >
                <Crop
                  shot={shot}
                  box={[2000, 24, 856, 1752]}
                  x={975 + 990 * (1 - p)}
                  y={58 - (i ? 50 * ease(23.37, 2) : 557 * ease(21.28, 1.47))}
                  width={792}
                  r={42}
                />
              </div>
            );
          })}
        </AbsoluteFill>
      )}
      {t >= 25.41 && t < 29.34 && (
        <AbsoluteFill style={{ opacity: 1 - ease(28.84, 0.5) }}>
          <div style={{ opacity: 1 - ease(26.99, 0.39) }}>
            <Words
              lines={["Track usage."]}
              x={960}
              y={75}
              size={83}
              at={25.44}
              center
            />
            <Crop
              shot="usage"
              box={[81, 106, 2718, 1369]}
              x={180}
              y={218 + 910 * (1 - go(25.41, 0.63))}
              width={1560}
              r={32}
            />
          </div>
          <Words
            lines={["Connect tools", "with MCP."]}
            x={102}
            y={404}
            size={100}
            at={27.09}
          />
          <Crop
            shot="tools"
            box={[561, 261, 1065, 1000]}
            x={938 + 1050 * (1 - go(27.02, 0.66))}
            y={120}
            width={875}
            r={38}
          />
        </AbsoluteFill>
      )}
      {t >= 28.94 && t < 35.51 && (
        <AbsoluteFill
          style={{
            opacity: 1 - wipe,
            transform: "scale(" + (1 - 0.42 * wipe) + ")",
          }}
        >
          <div style={{ opacity: 1 - ease(30.48, 0.46) }}>
            <Words
              lines={["Away from your desk?"]}
              x={960}
              y={142}
              size={95}
              at={29}
              center
            />
          </div>
          <div style={{ opacity: 1 - phone }}>
            <Crop
              shot="edit"
              box={[986, 474, 1410, 434]}
              x={164 - 117 * slide}
              y={361 + 800 * (1 - go(28.94))}
              width={1592 - 451 * slide}
              r={32}
            />
          </div>
          <div style={{ opacity: slide }}>
            <Crop
              shot="phone"
              box={[0, 0, 780, 1688]}
              x={1302 + 670 * (1 - slide) - 205 * phone}
              y={44 - 194 * phone}
              width={461 + 312 * phone}
              r={32}
            >
              <Tap at={33.43} x={642} y={910} />
            </Crop>
          </div>
          <div style={{ opacity: phone }}>
            <Words
              lines={["Approve edits", "from your phone."]}
              x={124}
              y={366}
              size={100}
              at={32.22}
            />
            <div
              style={{
                ...pos(130, 640),
                fontSize: 47,
                letterSpacing: "-.035em",
                color: "#cce8ff",
              }}
            >
              Over Tailscale
            </div>
          </div>
        </AbsoluteFill>
      )}
      {t >= 35.35 && (
        <AbsoluteFill style={{ textAlign: "center" }}>
          <Img
            src={staticFile("yume-logo-painted-moon.png")}
            style={{
              ...pos(842, 153),
              borderRadius: "50%",
              width: 236,
              boxShadow: glow,
              opacity: end,
              transform:
                "translateY(" +
                (74 * (1 - end) - 2 * (t - 36)) +
                "px) scale(" +
                (0.73 + 0.27 * end) +
                ")",
            }}
          />
          <div
            style={{
              ...pos(0, 383),
              width: "100%",
              ...serif,
              fontSize: 166,
              letterSpacing: "-.06em",
              opacity: go(35.58),
              transform: "translateY(" + 54 * (1 - go(35.58)) + "px)",
            }}
          >
            Yume
          </div>
          <Words
            lines={["Free and open source."]}
            x={960}
            y={626}
            size={70}
            at={35.93}
            center
          />
          <div
            style={{
              ...pos(0, 819),
              width: "100%",
              fontSize: 44,
              fontWeight: 510,
              letterSpacing: "-.02em",
              opacity: go(36.32),
            }}
          >
            github.com/LeVraiMattokDev/yume
          </div>
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};
registerRoot(() => (
  <Composition
    id="Yume"
    component={Film}
    durationInFrames={1200}
    fps={fps}
    width={1920}
    height={1080}
  />
));
