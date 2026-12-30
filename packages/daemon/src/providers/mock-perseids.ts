import { readFileSync } from "node:fs";

// Keep the mock self-contained in the sandbox, including the desktop painting.
export function perseidsPoster() {
  const sky = readFileSync(new URL("../../../../apps/desktop/public/skies/dusk.jpg", import.meta.url), "base64");
  const rates = [12, 19, 28, 37, 49, 58, 64, 67, 68, 64, 54, 41, 29];
  const bars = rates.map((rate, i) => `<i style="height:${rate / 68 * 100}%" title="${(22 + Math.floor(i / 2)) % 24}:${i % 2 ? "30" : "00"} · ${rate}/h"></i>`).join("");
  return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Perseids · Demo data</title>
<style>
*{box-sizing:border-box}
body{margin:0;color:ivory;background:#091837;font:16px Arial,sans-serif}
main{position:relative;isolation:isolate;min-height:100svh;display:flex;flex-direction:column;justify-content:space-between;padding:clamp(20px,7vmin,60px);background:linear-gradient(#07133430,transparent 55%,#050f29db),url(data:image/jpeg;base64,${sky}) center/100% 100%}
header,footer,section,aside{display:flex;align-items:center;justify-content:space-between}
header,footer{font-size:clamp(11px,3.1vmin,18px);letter-spacing:.11em;text-transform:uppercase;font-weight:bold}
small{font:inherit;color:#ffdf9e;border:1px solid #ffdf9e99;border-radius:30px;padding:.5em .8em}
h1{font:normal 22vmin/.95 Georgia,serif;letter-spacing:-.06em;margin:0}
p{font-size:clamp(16px,5vmin,32px);margin:.65em 0}
article{text-align:center;text-shadow:0 2px 18px #091837;margin:8vmin 0 17vmin}
svg{position:absolute;inset:0;width:100%;height:100%;z-index:-1}
div{background:#091837cc;border:1px solid #ffffff55;border-radius:5vmin;padding:5vmin}
b{font-size:clamp(16px,4.5vmin,32px)}
strong{font:normal 9vmin Georgia;color:#ffdf9e}
aside{height:16vmin;align-items:end;margin:4vmin 0 2vmin}
i{width:5%;background:#a1c7ff;border-radius:2vmin}
footer{color:#cedfff}
@media(min-aspect-ratio:6/5){
main{flex-direction:row;align-items:center;padding:6vmin}
header{position:absolute;top:6vmin;left:6vmin;right:6vmin}
article{margin:8vmin 0 0} h1{font-size:min(13vw,24vmin)}
div{width:44%;margin-top:8vmin} aside{height:25vmin}
}
</style>
<main>
<header>✦ Sky journal <small>Demo data</small></header>
<svg viewBox="0 0 420 680" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
<defs>
<linearGradient id="tail"><stop stop-color="#fff5bb"/><stop offset="1" stop-color="white" stop-opacity="0"/></linearGradient>
<g id="star" fill="#ffefbe"><path d="M0 -11Q1 0 8 0Q0 1 0 11Q-1 0 -8 0Q0 -1 0 -11"/></g>
<g id="meteor"><path fill="url(#tail)" d="M0 -1.6L210 -100L0 1.6Z"/><use href="#star"/></g>
</defs>
<use href="#meteor" transform="translate(265 126) scale(.72)"/>
<use href="#meteor" transform="translate(133 395) scale(1.35)"/>
<use href="#meteor" transform="translate(265 383) scale(.45)"/>
<use href="#star" x="65" y="155"/><use href="#star" x="355" y="280"/>
<use href="#star" x="85" y="353"/>
</svg>
<article><h1>Perseids</h1><p>August 12 &ndash; 13 · Kyoto</p></article>
<div><section><b>Peak at 2 am</b><span><strong>68</strong> / hr</span></section>
<aside aria-label="Meteors per hour">${bars}</aside>
<footer><span>10 pm</span><span>12 am</span><span>2 am</span><span>4 am</span></footer></div>
</main></html>`;
}

export const PERSEIDS_EDITS = [
  { old: "68</strong> / hr", new: "68</strong> meteors/h" },
  { old: "</style>", new: "i:nth-child(9){background:#ffda87;box-shadow:0 0 18px #ffd78199}</style>" },
];
