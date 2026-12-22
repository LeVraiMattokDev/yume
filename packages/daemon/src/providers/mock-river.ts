/** The poster of the demo agent (`mock-design.ts`): as it is first made, then what looking at it changes. */
export const RIVER_POSTER = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Three hundred lanterns go down the river</title>
<link href="https://fonts.googleapis.com/css2?family=Kaisei+Tokumin:wght@500;800&display=swap" rel="stylesheet">
<style>
  :root { --water: #17505c; --deep: #123f4b; --plum: #3a2140; --paper: #fff1cd; --lit: #ffd979; --flame: #f29a3f; }
  * { box-sizing: border-box; margin: 0; }
  body { background: var(--water); color: var(--paper); font: 500 1.0625rem/1.4 "Kaisei Tokumin", serif; }
  .poster { position: relative; height: 100svh; min-height: 34rem; overflow: hidden; }
  svg { position: absolute; inset: 0; width: 100%; height: 100%; }
  h1 { position: absolute; inset: 25% 0 auto; text-align: center; font-weight: 800; letter-spacing: -0.02em; }
  h1 span { display: block; width: fit-content; margin: 0 auto; line-height: 0.98; }
  h1 span:nth-child(1) { font-size: 6svh; translate: 14% 0; }
  h1 span:nth-child(2) { font-size: 9.6svh; translate: 9% 0; }
  h1 span:nth-child(3) { font-size: 14.5svh; translate: -2% 0; }
  h1 span:nth-child(4) { font-size: 31svh; line-height: 0.8; }
  .facts { position: absolute; inset: auto 0 0; display: flex; justify-content: space-between; gap: 2rem; padding: 1.1rem clamp(1.25rem, 4vw, 3rem) 1.25rem; background: var(--plum); }
  .facts p:last-child { text-align: right; }
  .facts strong { display: block; font-size: 1.375rem; font-weight: 800; line-height: 1.2; }
  .near { animation: bob 5s ease-in-out infinite alternate; }
  @keyframes bob { from { transform: translateY(-3px) rotate(-1.2deg); } to { transform: translateY(3px) rotate(1.2deg); } }
  @media (max-width: 40rem) {
    .facts { gap: 1rem; font-size: 0.9375rem; }
    .facts strong { font-size: 1.125rem; }
  }
</style>
</head>
<body>
<main class="poster">
  <svg aria-hidden="true"></svg>
  <h1><span>Three hundred</span> <span>lanterns</span> <span>go down the</span> <span>river</span></h1>
  <div class="facts">
    <p><strong>Sunday 15 August, at nightfall</strong>They leave from the mill bridge</p>
    <p><strong>Yours is waiting at Chochin</strong>Write a name on it before Saturday</p>
  </div>
</main>
<script>
  const svg = document.querySelector("svg");
  const poster = document.querySelector(".poster");

  function draw() {
    const w = poster.clientWidth, h = poster.clientHeight - document.querySelector(".facts").offsetHeight;
    const horizon = h * 0.2;
    // The same numbers at every size: the drawing changes with the window, the crowd does not.
    let seed = 11;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    // One step on the water is 1 / z on the paper: far is small, high and close together.
    const down = (z) => horizon + (h - horizon) / z;
    const middle = (z) => w / 2 + (Math.sin((z - 1) * 0.75) * Math.max(w, h * 0.9) * 0.2) / Math.sqrt(z);
    const half = (z) => (Math.max(w * 0.62, h * 0.55)) / z ** 0.82;

    const banks = [[], []];
    for (let z = 1; z < 26; z *= 1.06) [-1, 1].forEach((side, i) => banks[i].push(\`\${(middle(z) + side * half(z)).toFixed(1)} \${down(z).toFixed(1)}\`));
    const river = \`M\${banks[0].join("L")}L\${banks[1].reverse().join("L")}Z\`;

    let town = \`M0 \${horizon + 2}\`, windows = "";
    for (let x = 0; x < w; ) {
      const wide = 20 + random() * 30, tall = h * (0.02 + random() * 0.045), roof = wide * (0.2 + random() * 0.25);
      town += \`V\${horizon - tall}l\${wide / 2} \${-roof}l\${wide / 2} \${roof}\`;
      if (random() < 0.45) windows += \`<path d="M\${x + wide * 0.4} \${horizon - tall * 0.7}h4v5h-4z"/>\`;
      x += wide;
    }
    town += \`V\${horizon + 2}Z\`;

    const words = [...document.querySelectorAll("h1 span")].map((el) => {
      const { left, right, top, bottom, height } = el.getBoundingClientRect();
      const up = poster.getBoundingClientRect().top;
      return { left: left - 6, right: right + 6, top: top - up + height * 0.12, bottom: bottom - up - height * 0.04 };
    });
    const placed = [];
    let floating = "";
    for (let tries = 0; placed.length < 300 && tries < 60000; tries++) {
      const z = 1.02 + random() * 17;
      const size = (Math.min(w, h) * 0.105) / z ** 0.9;
      const x = middle(z) + (random() * 2 - 1) * (half(z) - size), y = down(z);
      const box = { left: x - size * 0.62, right: x + size * 0.62, top: y - size * 1.15, bottom: y + size * 0.75, z };
      if (box.bottom > h - 2 || box.left < -size * 0.5 || box.right > w + size * 0.5) continue;
      const covers = (o) => box.left < o.right && box.right > o.left && box.top < o.bottom && box.bottom > o.top;
      const crowds = (o) => Math.abs(o.x - x) < (o.size + size) * 0.62 && Math.abs(o.y - y) < o.size * 0.7;
      if (words.some(covers) || placed.some(crowds)) continue;
      placed.push({ ...box, x, y, size });
    }
    placed.sort((a, b) => b.z - a.z);
    placed.forEach(({ x, y, size }, i) => {
      const s = size / 100, near = size > 26;
      floating += \`<g transform="translate(\${x.toFixed(1)} \${y.toFixed(1)}) scale(\${s.toFixed(3)})">
        <path d="M-50 12h84v7h-84zM-36 28h62v7h-62zM-22 45h36v6h-36z" fill="#f29a3f" opacity=".72"/>
        <g \${near ? \`class="near" style="animation-delay:-\${(i * 0.7) % 5}s"\` : ""}>
          <path d="M-44 0l4-98h56l4 98z" fill="#ffd979"/><path d="M20 0l-4-98 24 9 6 82z" fill="#f29a3f"/>
          <path d="M-58 0h78l34-9v10l-34 11h-78z" fill="#3a2140"/>
        </g></g>\`;
    });

    svg.setAttribute("viewBox", \`0 0 \${w} \${poster.clientHeight}\`);
    svg.innerHTML = \`
      <rect width="\${w}" height="\${horizon + 2}" fill="#f0a184"/><rect width="\${w}" height="\${horizon * 0.62}" fill="#e58583"/><rect width="\${w}" height="\${horizon * 0.3}" fill="#c46a80"/>
      <rect y="\${horizon}" width="\${w}" height="\${h}" fill="#24374a"/><path d="\${town}" fill="#3a2140"/><g fill="#ffd979">\${windows}</g>
      <path d="\${river}" fill="#17505c"/>\${floating}\`;
  }

  draw();
  document.fonts.ready.then(draw);
  addEventListener("resize", draw);
</script>
</body>
</html>
`;

export const RIVER_CORRECTIONS = [
  { old: "font-size: 6svh", new: "font-size: min(7.4vw, 6svh)" },
  { old: "font-size: 9.6svh", new: "font-size: min(12.5vw, 9.6svh)" },
  { old: "font-size: 14.5svh", new: "font-size: min(14.6vw, 14.5svh)" },
  { old: "font-size: 31svh", new: "font-size: min(38vw, 31svh)" },
  { old: "  @media (max-width: 40rem) {", new: `  @media (prefers-reduced-motion: reduce) { .near { animation: none; } }
  @media (max-width: 40rem) {` },
  { old: `  const poster = document.querySelector(".poster");
`, new: `  const poster = document.querySelector(".poster");
  const names = ["Nina", "Paul", "Mamie", "Kenji", "Oscar", "Léa", "Papa", "Ravi", "Alma", "Jo"];
` },
  { old: `near = size > 26;
`, new: `near = size > 26;
      const name = names[i % names.length];
` },
  { old: `fill="#3a2140"/>
        </g></g>`, new: `fill="#3a2140"/>
          \${near ? \`<text x="-13" y="-40" text-anchor="middle" transform="rotate(-3 -13 -40)" font-size="\${name.length > 4 ? 18 : 23}" font-weight="800" fill="#3a2140">\${name}</text>\` : ""}
        </g></g>` },
  { old: "      const crowds =", new: `      // Far away they crowd; close by, every name can be read.
      const crowds =` },
  { old: "o.size * 0.7;", new: "o.size * (size > 26 ? 1.3 : 0.7);" },
];
