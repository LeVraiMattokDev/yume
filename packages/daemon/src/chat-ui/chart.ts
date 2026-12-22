/// <reference lib="dom" />

/** "Jan, Feb, Mar", or the same as a JSON array. */
export function listOf(text: string): string[] {
  const trimmed = text.trim();
  if (trimmed.startsWith("[")) return (JSON.parse(trimmed) as unknown[]).map(String);
  return trimmed ? trimmed.split(",").map((item) => item.trim()) : [];
}

/** Three to five round values that cover `low` to `high`. */
export function niceTicks(low: number, high: number): number[] {
  const span = high - low || Math.abs(high) || 1;
  const power = 10 ** Math.floor(Math.log10(span / 3));
  const step = [1, 2, 5, 10].find((n) => span / (n * power) <= 4.001)! * power;
  const first = Math.floor(low / step + 1e-9);
  const last = Math.max(Math.ceil(high / step - 1e-9), first + 1);
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
}

/** `<y-chart>`: columns, or bars when the labels are long, or lines. Runs in the page, see `page.ts`. */
export function defineChart() {
  const HEIGHT = 190;
  const TOP = 22;
  const BOTTOM = 26;
  /** Average width of a character at 12px, enough to know what fits. */
  const CHAR = 7;

  const STYLE = `
    :host { display: block; position: relative; font-size: 12px; line-height: 1.4; color: var(--ink-mute); }
    :host([hidden]) { display: none; }
    svg { display: block; width: 100%; overflow: visible; }
    text { fill: var(--ink-mute); font-variant-numeric: tabular-nums; }
    .value, .category { fill: var(--ink-soft); }
    .value { font-weight: 500; }
    .grid { stroke: var(--cloud-line); }
    .base, .cross { stroke: var(--cloud-shade); }
    .mark { transition: opacity 120ms; }
    .marks:hover .mark:not(:hover) { opacity: 0.55; }
    p { margin: 0 0 6px; font-size: 13px; }
    ul { display: flex; flex-wrap: wrap; gap: 2px 16px; margin: 0 0 6px; padding: 0; list-style: none; color: var(--ink-soft); }
    li, .tip div { display: flex; align-items: center; gap: 6px; }
    i { flex: none; width: 10px; height: 10px; border-radius: 3px; }
    .tip { position: absolute; z-index: 1; max-width: 90%; padding: 6px 10px; border-radius: 8px; background: var(--cloud-warm); box-shadow: 0 0 0 1px var(--cloud-shade), 0 6px 14px -8px rgb(13 31 71 / 0.35); color: var(--ink-soft); white-space: nowrap; pointer-events: none; }
    .tip b { color: var(--ink); font-weight: 600; font-variant-numeric: tabular-nums; }
    .tip[hidden] { display: none; }
    @media (prefers-reduced-motion: reduce) { .mark { transition: none; } }
  `;

  const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const cut = (text: string, width: number) => (text.length * CHAR <= width ? text : `${text.slice(0, Math.max(1, Math.floor(width / CHAR) - 1))}…`);

  class Chart extends HTMLElement {
    private readonly view = this.attachShadow({ mode: "open" });
    private width = 0;

    connectedCallback() {
      this.draw();
      new MutationObserver(() => this.draw()).observe(this, { attributes: true, childList: true, subtree: true });
      new ResizeObserver(() => this.clientWidth !== this.width && this.draw()).observe(this);
    }

    private draw() {
      const width = (this.width = this.clientWidth);
      const lines = [...this.querySelectorAll("y-series")];
      const series = (lines.length ? lines : [this])
        .map((el, i, all) => ({
          name: el.getAttribute(el === this ? "label" : "name") ?? "",
          values: listOf(el.getAttribute("values") ?? "").map((v) => (v === "" || v === "null" ? NaN : Number(v))),
          color: all.length > 1 ? `var(--series-${i + 1})` : "var(--series)",
        }))
        .filter((s) => s.values.some((n) => !Number.isNaN(n)));
      const count = Math.max(0, ...series.map((s) => s.values.length));
      // A script may bring the values later: their place is kept.
      if (!width || !count) return void (this.view.innerHTML = `<style>${STYLE}</style><svg height="${HEIGHT}"></svg>`);

      const names = listOf(this.getAttribute("labels") ?? "");
      const labels = Array.from({ length: count }, (_, i) => names[i] ?? "");
      const unit = this.getAttribute("unit") ?? "";
      const withUnit = (n: string) => (!unit ? n : /^[$£¥]$/.test(unit) ? n.replace(/^-?/, `$&${unit}`) : `${n}${unit === "%" ? "" : "\u00a0"}${unit}`);
      const full = (n: number) => (Number.isNaN(n) ? "" : withUnit(n.toLocaleString(undefined, { maximumFractionDigits: 2 })));
      const all = series.flatMap((s) => s.values).filter((n) => !Number.isNaN(n));
      const line = this.getAttribute("type") === "line";
      const lowest = Math.min(...all);
      const highest = Math.max(...all);
      // Bars are read by their length: they start at zero. A line may start closer to what it shows.
      const ticks = niceTicks(line && lowest > highest / 2 ? lowest : Math.min(0, lowest), Math.max(line ? lowest : 0, highest));
      const low = ticks[0]!;
      let high = ticks.at(-1)!;
      const short = (n: number) => (highest >= 10_000 ? n.toLocaleString(undefined, { notation: "compact", maximumFractionDigits: 1 }) : n.toLocaleString());

      const longest = Math.max(...labels.map((l) => l.length)) * CHAR;
      const across = !line && longest + 6 > (width - 40) / count;
      let marks = "";
      let height = HEIGHT;
      /** Middle of each label's slot, and what the pointer must reach to read it. */
      let slot = (_: number) => ({ x: 0, y: 0 });

      if (across) {
        const thick = series.length > 1 ? 9 : 14;
        const row = series.length * (thick + 2) + 14;
        const left = Math.min(longest + 12, width * 0.4);
        const right = Math.max(...all.map((n) => full(n).length)) * CHAR + 12;
        const x = (n: number) => left + ((n - low) / (high - low)) * (width - left - right);
        height = row * count;
        labels.forEach((label, i) => {
          marks += `<text class="category" x="0" y="${row * (i + 0.5) + 4}">${escape(cut(label, left - 8))}</text>`;
          series.forEach((s, k) => {
            const n = s.values[i] ?? NaN;
            if (Number.isNaN(n)) return;
            const y = row * i + 8 + k * (thick + 2);
            const [from, to] = [x(Math.min(n, 0)), x(Math.max(n, 0))];
            marks += `<rect class="mark" x="${from}" y="${y}" width="${Math.max(to - from, 2)}" height="${thick}" rx="3" fill="${s.color}"/><text class="value" x="${to + 8}" y="${y + thick / 2 + 4}">${escape(full(n))}</text>`;
          });
        });
      } else {
        const written = !line && series.length === 1 && Math.max(...all.map((n) => full(n).length)) * CHAR < (width - 8) / count;
        if (written) high = Math.max(highest, 0);
        const left = written ? 0 : Math.max(...ticks.map((n) => short(n).length)) * CHAR + 12;
        const y = (n: number) => TOP + (1 - (n - low) / (high - low)) * (HEIGHT - TOP - BOTTOM);
        const step = (width - left) / count;
        const middle = (i: number) => left + step * (i + 0.5);
        slot = (i) => ({ x: middle(i), y: TOP });
        if (!written) {
          for (const n of ticks) marks += `<line class="grid" x1="${left}" x2="${width}" y1="${y(n)}" y2="${y(n)}"/><text x="${left - 10}" y="${y(n) + 4}" text-anchor="end">${escape(short(n))}</text>`;
          if (unit) marks += `<text x="0" y="10">${escape(unit)}</text>`;
        }
        const every = Math.ceil((longest + 14) / step);
        labels.forEach((label, i) => {
          if (i % every === 0) marks += `<text x="${middle(i)}" y="${HEIGHT - 6}" text-anchor="middle">${escape(label)}</text>`;
        });
        if (line) {
          for (const s of series) {
            const points = s.values.flatMap((n, i) => (Number.isNaN(n) ? [] : [`${middle(i).toFixed(1)},${y(n).toFixed(1)}`]));
            const ends = [points[0]!, points.at(-1)!].map((p) => p.split(",")[0]);
            if (series.length === 1) marks += `<path d="M${ends[0]},${y(low)}L${points.join("L")}L${ends[1]},${y(low)}Z" fill="${s.color}" opacity="0.1"/>`;
            const [cx, cy] = points.at(-1)!.split(",");
            marks += `<path d="M${points.join("L")}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${cx}" cy="${cy}" r="4" fill="${s.color}" stroke="var(--cloud)" stroke-width="2"/>`;
          }
          marks += `<line class="cross" y1="${TOP}" y2="${y(low)}" visibility="hidden"/>`;
        } else {
          const thick = Math.min(26, (step * 0.7) / series.length);
          labels.forEach((_, i) => {
            series.forEach((s, k) => {
              const n = s.values[i] ?? NaN;
              if (Number.isNaN(n)) return;
              const x = middle(i) + (k - series.length / 2) * thick + 1;
              const [top, bottom] = [y(Math.max(n, 0)), y(Math.min(n, 0))];
              const [w, h] = [Math.max(thick - 2, 1), Math.max(bottom - top, 1)];
              const r = Math.min(4, w / 2, h);
              // Round at the end of the value, square on the baseline.
              const shape = n < 0 ? `M${x},${top}h${w}v${h - r}q0,${r} ${-r},${r}h${2 * r - w}q${-r},0 ${-r},${-r}Z` : `M${x},${bottom}v${r - h}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}v${h - r}Z`;
              marks += `<path class="mark" d="${shape}" fill="${s.color}"/>`;
              if (written) marks += `<text class="value" x="${middle(i)}" y="${n < 0 ? bottom + 14 : top - 6}" text-anchor="middle">${escape(full(n))}</text>`;
            });
          });
          marks += `<line class="base" x1="${left}" x2="${width}" y1="${y(0)}" y2="${y(0)}"/>`;
        }
      }

      const key = (s: (typeof series)[number]) => `<i style="background:${s.color}"></i>`;
      const title = this.getAttribute("label") ?? "";
      const legend = series.length > 1 ? `<ul>${series.map((s) => `<li>${key(s)}${escape(s.name)}</li>`).join("")}</ul>` : "";
      const said = `${title && series.length > 1 ? `${title}. ` : ""}${series.map((s) => `${s.name ? `${s.name}: ` : ""}${labels.map((l, i) => `${l} ${full(s.values[i] ?? NaN)}`.trim()).join(", ")}`).join(". ")}`;
      this.view.innerHTML = `<style>${STYLE}</style>${title && `<p>${escape(title)}</p>`}${legend}<svg role="img" aria-label="${escape(said)}" viewBox="0 0 ${width} ${height}" height="${height}"><g class="marks">${marks}</g></svg><div class="tip" hidden></div>`;
      // Every value of a row of bars is already written next to it.
      if (across) return;

      const svg = this.view.querySelector("svg")!;
      const tip = this.view.querySelector<HTMLElement>(".tip")!;
      const cross = this.view.querySelector(".cross");
      const first = slot(0).x;
      const gap = count > 1 ? slot(1).x - first : 1;
      svg.onpointermove = (e) => {
        const i = Math.min(count - 1, Math.max(0, Math.round((e.clientX - svg.getBoundingClientRect().left - first) / gap)));
        const { x } = slot(i);
        tip.innerHTML = `${labels[i] ? `<div>${escape(labels[i]!)}</div>` : ""}${series.map((s) => `<div>${series.length > 1 ? key(s) : ""}<b>${escape(full(s.values[i] ?? NaN))}</b>${series.length > 1 ? escape(s.name) : ""}</div>`).join("")}`;
        tip.hidden = false;
        const beside = x + 12 + tip.offsetWidth > width ? x - 12 - tip.offsetWidth : x + 12;
        tip.style.left = `${Math.max(0, beside)}px`;
        tip.style.top = `${svg.getBoundingClientRect().top - this.getBoundingClientRect().top + TOP}px`;
        cross?.setAttribute("transform", `translate(${x})`);
        cross?.setAttribute("visibility", "visible");
      };
      svg.onpointerleave = () => {
        tip.hidden = true;
        cross?.setAttribute("visibility", "hidden");
      };
    }
  }

  customElements.define("y-chart", Chart);
}
