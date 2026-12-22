/** What the demo agent makes (`mock-artifacts.ts`). */
export const WINTER_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Winter at Chochin</title>
<link href="https://fonts.googleapis.com/css2?family=Zen+Kaku+Gothic+New:wght@400;700&family=Zen+Old+Mincho:wght@500;700&display=swap" rel="stylesheet">
<style>
  :root {
    --night: 0;
    --sky: color-mix(in oklab, #d5e2e6, #0e1a2c calc(var(--night) * 100%));
    --ink: color-mix(in oklab, #1b2a38, #f3ead9 calc(var(--night) * 100%));
    --soft: color-mix(in oklab, #4c6170, #a9b7c4 calc(var(--night) * 100%));
    --hill: color-mix(in oklab, #b9cdd2, #16263c calc(var(--night) * 100%));
    --snow: color-mix(in oklab, #f2f6f6, #22364f calc(var(--night) * 100%));
  }
  * { box-sizing: border-box; margin: 0; }
  body {
    min-height: 100vh; display: flex; flex-direction: column;
    background: var(--sky); color: var(--ink);
    font: 400 1rem/1.6 "Zen Kaku Gothic New", system-ui, sans-serif;
    transition: background 1.2s ease, color 1.2s ease;
  }
  .hang { display: flex; justify-content: center; gap: clamp(.25rem, 3vw, 2.5rem); padding: 0 1rem; }
  .lantern {
    appearance: none; border: 0; background: none; color: inherit; font: inherit; cursor: pointer;
    display: flex; flex-direction: column; align-items: center; width: clamp(3.6rem, 15vw, 9rem);
    transform-origin: top center; animation: sway 7s ease-in-out infinite alternate;
  }
  .lantern:nth-child(even) { animation-duration: 9s; animation-direction: alternate-reverse; }
  .lantern svg { width: 100%; height: auto; display: block; overflow: visible; }
  .lantern:focus-visible { outline: 2px solid var(--ink); outline-offset: 4px; border-radius: 8px; }
  .paper { fill: #f7f3ea; stroke: #1b2a38; stroke-opacity: .16; transition: fill .8s ease; }
  .rib { fill: none; stroke: #1b2a38; stroke-opacity: .16; stroke-width: 1; }
  .halo { opacity: 0; transition: opacity 1s ease; }
  .cord { stroke: var(--soft); stroke-width: 1.5; transition: stroke 1.2s ease; }
  .lit .halo { opacity: 1; }
  .lit .paper { fill: var(--light); }
  .name { font-size: .875rem; line-height: 1.3; margin-top: .75rem; text-align: center; }
  .price { font-size: .875rem; color: var(--soft); font-variant-numeric: tabular-nums; }
  main { width: min(64rem, 100%); margin: auto; padding: clamp(2rem, 6vw, 4rem) 1.5rem; display: grid; grid-template-columns: 1.4fr 1fr; gap: 1.5rem 3rem; align-items: end; }
  h1 { font: 700 clamp(2.5rem, 7vw, 4.5rem)/1.05 "Zen Old Mincho", serif; letter-spacing: -.01em; text-wrap: balance; }
  .aside p { max-width: 34ch; }
  .action { margin-top: 1rem; display: flex; align-items: center; gap: 1rem; flex-wrap: wrap; }
  .all {
    font: inherit; font-weight: 700; cursor: pointer; border: 0; border-radius: 999px; padding: .6rem 1.25rem;
    background: var(--ink); color: var(--sky); transition: background 1.2s ease, color 1.2s ease;
  }
  .all:focus-visible { outline: 2px solid var(--ink); outline-offset: 3px; }
  #count { color: var(--soft); font-variant-numeric: tabular-nums; }
  .ground { display: block; width: 100%; height: clamp(5rem, 14vw, 9rem); }
  .ground path { transition: fill 1.2s ease; }
  @keyframes sway { from { transform: rotate(-1.4deg); } to { transform: rotate(1.4deg); } }
  @media (max-width: 40rem) {
    main { grid-template-columns: 1fr; }
    .hang { gap: .35rem; padding: 0 .75rem; }
    .name { font-size: .75rem; }
  }
  @media (prefers-reduced-motion: reduce) { *, .lantern { animation: none; transition: none; } }
</style>
</head>
<body>
<div class="hang" id="hang"></div>
<main>
  <h1>Night comes early. Light it yourself.</h1>
  <div class="aside">
    <p>Five lanterns for the short days, glued by hand in Kyoto on ribs of split bamboo.</p>
    <div class="action">
      <button class="all" id="all" type="button">Light them all</button>
      <span id="count" aria-live="polite">None is lit</span>
    </div>
  </div>
</main>
<svg class="ground" viewBox="0 0 1200 140" preserveAspectRatio="none" aria-hidden="true">
  <path fill="var(--hill)" d="M0 70C180 10 330 40 520 62s300-52 480-30 150 30 200 20v88H0z"/>
  <path fill="var(--snow)" d="M0 104c210-40 420-6 640-14s360-34 560 0v50H0z"/>
</svg>
<script>
  const LANTERNS = [
    { name: "Plum", price: 42, light: "#ff8f70", w: 74, h: 74, cord: 70 },
    { name: "Long night", price: 58, light: "#ffb347", w: 58, h: 128, cord: 34 },
    { name: "Full moon", price: 64, light: "#ffd76b", w: 104, h: 104, cord: 96 },
    { name: "Persimmon", price: 48, light: "#ff9b3d", w: 84, h: 66, cord: 48 },
    { name: "First snow", price: 39, light: "#ffe3a8", w: 62, h: 92, cord: 82 },
  ];

  function draw({ w, h, cord, light }, i) {
    const x = 60 - w / 2, r = Math.min(w, h) * 0.46;
    const ribs = [];
    for (let y = 12; y < h - 6; y += 10) {
      const edge = y < r ? r - Math.sqrt(r * r - (r - y) ** 2) : y > h - r ? r - Math.sqrt(r * r - (y - h + r) ** 2) : 0;
      ribs.push(\`<path class="rib" d="M\${x + edge} \${cord + y}q\${w / 2 - edge} 5 \${w - 2 * edge} 0"/>\`);
    }
    return \`<svg viewBox="0 0 120 \${cord + h + 30}" aria-hidden="true">
      <defs><radialGradient id="g\${i}"><stop stop-color="\${light}" stop-opacity=".55"/><stop offset="1" stop-color="\${light}" stop-opacity="0"/></radialGradient></defs>
      <circle class="halo" cx="60" cy="\${cord + h / 2}" r="\${Math.max(w, h) * 1.15}" fill="url(#g\${i})"/>
      <path class="cord" d="M60 0v\${cord}"/>
      <rect class="paper" x="\${x}" y="\${cord}" width="\${w}" height="\${h}" rx="\${r}"/>
      \${ribs.join("")}
      <path d="M\${60 - w / 5} \${cord}h\${w / 2.5}M\${60 - w / 5} \${cord + h}h\${w / 2.5}" stroke="#1b2a38" stroke-width="6" stroke-linecap="round"/>
      <path d="M60 \${cord + h + 4}v20" stroke="#c8402c" stroke-width="3" stroke-linecap="round"/>
    </svg>\`;
  }

  const hang = document.getElementById("hang");
  const all = document.getElementById("all");
  const count = document.getElementById("count");
  const buttons = LANTERNS.map((l, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "lantern";
    b.style.setProperty("--light", l.light);
    b.setAttribute("aria-pressed", "false");
    b.innerHTML = draw(l, i) + \`<span class="name">\${l.name}</span><span class="price">\${l.price} €</span>\`;
    b.onclick = () => { b.classList.toggle("lit"); update(); };
    hang.append(b);
    return b;
  });

  function update() {
    const lit = buttons.filter((b) => b.classList.contains("lit"));
    buttons.forEach((b) => b.setAttribute("aria-pressed", lit.includes(b)));
    document.documentElement.style.setProperty("--night", lit.length / buttons.length);
    const total = LANTERNS.reduce((n, l, i) => n + (lit.includes(buttons[i]) ? l.price : 0), 0);
    count.textContent = lit.length ? \`\${lit.length} lit, \${total} €\` : "None is lit";
    all.textContent = lit.length === buttons.length ? "Put them out" : "Light them all";
  }

  all.onclick = () => {
    const on = !buttons.every((b) => b.classList.contains("lit"));
    buttons.forEach((b, i) => setTimeout(() => { b.classList.toggle("lit", on); update(); }, i * 180));
  };
</script>
</body>
</html>
`;

export const WINTER_EVENINGS = [
  {
    old: "  @keyframes sway",
    new: `  .evenings { grid-column: 1 / -1; border-top: 1px solid var(--soft); padding-top: 1.25rem; display: grid; grid-template-columns: repeat(3, 1fr); gap: 1.5rem; }
  .evenings h2 { grid-column: 1 / -1; font: 700 1.25rem/1.3 "Zen Old Mincho", serif; }
  .evenings strong { display: block; }
  .evenings span { color: var(--soft); }
  @keyframes sway`,
  },
  {
    old: `      <span id="count" aria-live="polite">None is lit</span>
    </div>
  </div>
`,
    new: `      <span id="count" aria-live="polite">None is lit</span>
    </div>
  </div>
  <section class="evenings">
    <h2>Three evenings to make your own</h2>
    <p><strong>January 14</strong>Splitting the bamboo <span>4 places left</span></p>
    <p><strong>January 21</strong>Gluing the ribs open <span>2 places left</span></p>
    <p><strong>January 28</strong>Paper, paste and patience <span>Full, ask for the list</span></p>
  </section>
`,
  },
  { old: "    main { grid-template-columns: 1fr; }", new: "    main, .evenings { grid-template-columns: 1fr; }\n    .evenings { gap: .75rem; }" },
];

export const WINTER_SNOW = [
  {
    old: "  @keyframes sway",
    new: `  #snow { position: fixed; inset: 0; width: 100%; height: 100%; pointer-events: none; opacity: 0; transition: opacity 2s ease; }
  .snowing #snow { opacity: 1; }
  @keyframes sway`,
  },
  { old: `<div class="hang" id="hang"></div>`, new: `<canvas id="snow" aria-hidden="true"></canvas>\n<div class="hang" id="hang"></div>` },
  { old: `    const total = LANTERNS`, new: `    document.body.classList.toggle("snowing", lit.length > 2);\n    const total = LANTERNS` },
  {
    old: `  all.onclick = `,
    new: `  const canvas = document.getElementById("snow");
  const pen = canvas.getContext("2d");
  const flakes = Array.from({ length: 90 }, () => ({ x: Math.random(), y: Math.random(), r: 1 + Math.random() * 2.2, v: 0.0004 + Math.random() * 0.0009 }));
  const fit = () => { canvas.width = innerWidth; canvas.height = innerHeight; };
  addEventListener("resize", fit);
  fit();
  function fall(t) {
    pen.clearRect(0, 0, canvas.width, canvas.height);
    pen.fillStyle = "#f3ead9";
    for (const f of flakes) {
      f.y = (f.y + f.v) % 1;
      pen.globalAlpha = f.r / 4;
      pen.beginPath();
      pen.arc((f.x + Math.sin(t / 3000 + f.r * 9) * 0.01) * canvas.width, f.y * canvas.height, f.r, 0, 7);
      pen.fill();
    }
    requestAnimationFrame(fall);
  }
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) requestAnimationFrame(fall);

  all.onclick = `,
  },
];

const label = (x: number, y: number, side: 1 | -1, to: number, name: string, about: string) => `
  <path d="M${x} ${y}H${to}" class="line"/><circle cx="${to}" cy="${y}" r="3.5" fill="#c8402c"/>
  <text x="${x + side * 10}" y="${y - 3}" class="name"${side < 0 ? ' text-anchor="end"' : ""}>${name}</text>
  <text x="${x + side * 10}" y="${y + 17}" class="about"${side < 0 ? ' text-anchor="end"' : ""}>${about}</text>`;

const ribs = Array.from({ length: 13 }, (_, i) => {
  const y = 172 + i * 22;
  const half = 118 * Math.sqrt(Math.max(0, 1 - ((y - 304) / 158) ** 2));
  return `<path d="M${(400 - half).toFixed(1)} ${y}Q400 ${y + 16} ${(400 + half).toFixed(1)} ${y}" class="rib"/>`;
}).join("");

export const LANTERN_PARTS = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600" role="img" aria-label="The parts of a paper lantern">
  <style>
    text { font-family: "Zen Kaku Gothic New", "Segoe UI", system-ui, sans-serif; fill: #1b2a38 }
    .title { font: 700 28px "Zen Old Mincho", Georgia, serif }
    .name { font-size: 17px; font-weight: 700 }
    .about { font-size: 14px; fill: #4c6170 }
    .line { stroke: #1b2a38; stroke-width: 1.25; fill: none }
    .rib { stroke: #b98a4a; stroke-width: 2; fill: none }
  </style>
  <rect width="800" height="600" fill="#d5e2e6"/>
  <text x="40" y="58" class="title">Parts of a lantern</text>
  <path d="M400 0V112" stroke="#1b2a38" stroke-width="3"/>
  <circle cx="400" cy="118" r="10" fill="none" stroke="#1b2a38" stroke-width="4"/>
  <ellipse cx="400" cy="304" rx="118" ry="158" fill="#fbf6ea"/>
  <path d="M400 146a118 158 0 0 1 0 316c60-40 82-96 82-158s-22-118-82-158z" fill="#f0e2c6"/>
  ${ribs}
  <ellipse cx="400" cy="304" rx="118" ry="158" fill="none" stroke="#1b2a38" stroke-width="2.5"/>
  <path d="M352 132h96l-6 26h-84zM358 450h84l6 26h-96z" fill="#1b2a38"/>
  <path d="M400 476v26" stroke="#c8402c" stroke-width="4"/>
  <path d="M386 502h28l6 62h-40z" fill="#c8402c"/>
  <path d="M392 512v48M400 512v50M408 512v48" stroke="#9c2d1d" stroke-width="2"/>${label(250, 118, -1, 388, "Ring", "Iron, turns freely")}${label(560, 145, 1, 446, "Rim", "Lacquered cedar")}${label(236, 260, -1, 292, "Ribs", "Split bamboo, 13 turns")}${label(570, 304, 1, 506, "Paper", "Mulberry, glued wet")}${label(250, 463, -1, 354, "Lower rim", "Holds the candle plate")}${label(560, 536, 1, 416, "Tassel", "Silk, shows the wind")}
</svg>
`;

export const OPENING_PLAN = `# Winter opening plan

The shop reopens on **January 10**. Three weeks, two people, one kiln that is still cold.

## What has to be ready

| When | What | Who |
| --- | --- | --- |
| December 24 | Order the mulberry paper | Yuzu |
| December 29 | Split the bamboo for 60 lanterns | Kumo |
| January 5 | Winter page online, prices checked | Yuzu |
| January 9 | Window lit, evenings on the door | Both |

## Before the first order

- [x] New prices agreed
- [ ] Paper delivered: **nothing starts without it**
- [ ] Boxes for the *Long night*, which does not fit the old ones
- [ ] A test order to Lyon and back

## If something slips

> Open with three models rather than five. *Full moon*, *Plum* and *First snow* only need paper we already have.

The evenings of January 14 and 21 do not move: they are paid for.
`;
