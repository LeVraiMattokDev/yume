// Takes to constant 60 fps clips. The takes were played on the film's own clock, so nothing is retimed.
import { readFileSync, writeFileSync } from "node:fs"; import { execFile } from "node:child_process"; import { promisify } from "node:util";
// The finger is drawn a little ahead of the recorded tap, so the button is seen under it before the app answers.
const TOUCH = 0.14;
const W = process.env.WORK, OUT = process.argv[2], META = process.argv[3], names = ["gd", "gp"], meta = {};
const jobs = names.map((name) => async () => {
  const T = JSON.parse(readFileSync(`${W}/cap/v5/takes/${name}/take.json`)), end = T.frames.at(-1)[1], lines = []; let i = 0;
  for (let n = 0; n < Math.floor(end * 60); n++) { while (i + 1 < T.frames.length && Math.abs(T.frames[i + 1][1] - n / 60) <= Math.abs(T.frames[i][1] - n / 60)) i++; lines.push(`file '${W}/cap/v5/takes/${name}/${T.frames[i][0]}'`, `duration ${1 / 60}`); }
  const r = (v) => (typeof v === "number" ? +v.toFixed(3) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, r(x)])) : v);
  meta[name] = { zero: T.zero, frames: lines.length / 2, events: T.events.map((e) => ({ ...r(e), t: r(e.t + T.zero - (e.type === "tap" ? TOUCH : 0)) })) };
  writeFileSync(`${W}/cap/v5/${name}.txt`, lines.join("\n"));
  await promisify(execFile)(process.env.FFMPEG ?? "ffmpeg", ["-v", "error", "-y", "-r", "60", "-f", "concat", "-safe", "0", "-i", `${W}/cap/v5/${name}.txt`, "-vf", `scale=${name === "gp" ? 780 : 1600}:-2:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuv420p,setpts=N/60/TB`, "-r", "60", "-c:v", "libx264", "-crf", "15", "-preset", "medium", "-g", "30", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-movflags", "+faststart", "-threads", "4", `${OUT}/${name}.mp4`]);
});
await Promise.all([0, 1].map(async () => { while (jobs.length) await jobs.shift()(); })); writeFileSync(META, JSON.stringify(Object.fromEntries(names.map((n) => [n, meta[n]])), null, 1));
for (const n of names) console.log(n, meta[n].zero, (meta[n].zero + meta[n].frames / 60).toFixed(2), JSON.stringify(meta[n].events.filter((e) => e.type !== "type").map((e) => [e.name ?? e.type, e.t])));
