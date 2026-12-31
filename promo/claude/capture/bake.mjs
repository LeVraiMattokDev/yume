// Turns the takes (frames with their film times) into constant 60 fps clips, retimed for the edit.
// Each segment is [film start, film end, speed]; `hold` repeats the last frame.
import { readFileSync, writeFileSync } from "node:fs"; import { execFile } from "node:child_process"; import { promisify } from "node:util";
const W = process.env.WORK, OUT = process.argv[2];
export const EDIT = {
  t1: { at: 4.3, map: [[0, 0.45, 0.3], [0.45, 6, 1.02]], hold: 0.2 },
  t2: { at: 10.5, map: [[0.1, 3.42, 0.95]], hold: 0.5, extra: [{ type: "click", t: 3.35, x: 1188, y: 444 }] },
  t3: { at: 13.97, map: [[0, 3, 1.45], [3, 5.65, 1]], hold: 0.3 },
  t4: { at: 18.2, map: [[0.3, 4.8, 1.2]], hold: 0.3 },
  t5: { at: 21.62, map: [[0.4, 1.75, 1.2], [1.75, 2.7, 1.7], [2.7, 3.5, 1.2], [3.5, 4.2, 1.15], [4.2, 5.85, 1]], hold: 0.4 },
  t6: { at: 25.9, map: [[0.3, 1.3, 1.25], [1.3, 2.4, 2], [2.4, 3.6, 1]], hold: 0.2 },
  t7: { at: 28.02, map: [[0.15, 0.85, 1.2], [0.85, 2.3, 1]], hold: 0.4 },
  t8d: { at: 29.3, map: [[0, 0.3, 0.4], [0.3, 1.83, 0.85], [1.83, 5, 1.1]], hold: 1.2 },
  t8p: { at: 29.3, map: [[0, 0.3, 0.4], [0.3, 1.83, 0.85], [1.83, 5, 1.1]], hold: 1.2, scale: 780 },
};
const only = process.argv[3]?.split(",");
const meta = {};
const jobs = Object.entries(EDIT).map(([name, e]) => async () => {
  const T = JSON.parse(readFileSync(`${W}/cap/takes/${name}/take.json`));
  let at = 0; const segs = e.map.map(([a, b, v]) => { const s = { a, b, v, at, end: at + (b - a) / v }; at = s.end; return s; });
  const film = (t) => { const s = segs.find((s) => t < s.end) ?? segs.at(-1); return Math.min(s.b, s.a + (t - s.at) * s.v); };
  const cut = (f) => { const s = segs.find((s) => f <= s.b) ?? segs.at(-1); return s.at + (Math.max(f, s.a) - s.a) / s.v; };
  const total = at + e.hold, lines = [];
  for (let n = 0; n < Math.round(total * 60); n++) { const f = film(n / 60); let best = 0; for (let i = 1; i < T.frames.length; i++) if (Math.abs(T.frames[i][1] - f) < Math.abs(T.frames[best][1] - f)) best = i; lines.push(`file '${W}/cap/takes/${name}/${T.frames[best][0]}'`, `duration ${1 / 60}`); }
  meta[name] = { at: e.at, dur: Math.round(total * 60) / 60, events: [...T.events, ...(e.extra ?? [])].filter((v) => v.t <= e.map.at(-1)[1]).map((v) => ({ ...v, t: +cut(v.t).toFixed(3), ...(v.dur ? { dur: +(cut(v.t + v.dur) - cut(v.t)).toFixed(3) } : {}) })).sort((a, b) => a.t - b.t) };
  if (only && !only.includes(name)) return;
  writeFileSync(`${W}/cap/${name}.txt`, lines.join("\n"));
  await promisify(execFile)(`${W}/tools/node_modules/ffmpeg-static/ffmpeg`, ["-v", "error", "-y", "-r", "60", "-f", "concat", "-safe", "0", "-i", `${W}/cap/${name}.txt`, "-vf", `${e.scale ? `scale=${e.scale}:-2:flags=lanczos,` : ""}scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setpts=N/60/TB`, "-r", "60", "-c:v", "libx264", "-crf", "15", "-preset", "medium", "-g", "30", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-movflags", "+faststart", "-threads", "5", `${OUT}/${name}.mp4`]);
});
await Promise.all([0, 1, 2].map(async () => { while (jobs.length) await jobs.shift()(); }));
writeFileSync(`${OUT}/../../src/takes.json`, JSON.stringify(meta, null, 1));
for (const [n, m] of Object.entries(meta).sort()) console.log(n, m.at, m.dur, JSON.stringify(m.events.filter((e) => e.type !== "type").map((e) => [e.name ?? e.type, +(m.at + e.t).toFixed(2)])));
