const icon = (path: string, color = "#000") => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`)}")`;
const CHECK = icon("M3.5 8.5l3 3 6-7");
const CHECK_WHITE = icon("M4 8.3l2.7 2.7L12 5.5", "#fff");
const CHEVRON = icon("M4.5 6.5L8 10l3.5-3.5");

/**
 * How plain HTML looks in a reply: like the rest of Yume, with no class at all. Everything sits in a
 * layer and most of it weighs nothing, so that what an agent writes in a `<style>` always wins.
 * The colors come from the app (`theme`), and the root stays light: with another color scheme than the
 * document around it, a frame gets an opaque background.
 */
export const KIT_STYLE = `
@layer kit {
  * { box-sizing: border-box; margin: 0; }
  [hidden] { display: none !important; }

  html {
    --series: var(--sky);
    --series-1: #2b62c4;
    --series-2: #d06a2e;
    --series-3: #2f9a78;
    --series-4: #8a63c9;
    --good: var(--leaf);
    --good-ink: var(--leaf-ink);
    --warn: var(--glow);
    --bad: var(--ember);
    --bad-ink: var(--ember-ink);
    --mono: "Geist Mono", ui-monospace, "Cascadia Code", Consolas, monospace;
    overflow: hidden;
    background: transparent;
    font-size: 16px;
  }
  html.dark {
    --series: #6f96ea;
    --series-1: #6f96ea;
    --series-2: #d97b45;
    --series-3: #3fae84;
    --series-4: #a283e0;
  }
  body {
    /* Room for the focus rings and the shadows, which the frame would cut. */
    padding: 4px;
    overflow: auto hidden;
    scrollbar-width: thin;
    scrollbar-color: var(--cloud-shade) transparent;
    color: var(--ink);
    font: 15px/1.55 "Onest", "Onest Ext", ui-sans-serif, system-ui, "Segoe UI", sans-serif;
    overflow-wrap: break-word;
    -webkit-font-smoothing: antialiased;
    accent-color: var(--sky);
  }
  .dark body { color-scheme: dark; accent-color: var(--series); }
  ::selection { background: color-mix(in srgb, var(--sky) 28%, transparent); }
  :focus-visible { outline: 2px solid var(--glow); outline-offset: 2px; }

  /* One rhythm for whatever stands under something else. */
  :where(body, section, form, fieldset, details, li, blockquote, figure, div:not([class]), .card, .note) > :where(:not(:first-child, button, input, select, a, small, strong, span, code, output, legend, br, script, style)) { margin-top: 0.875rem; }
  :where(:not(button, input, select, a, small, strong, span, code, output, legend, br)) + :where(button, .primary) { margin-top: 0.875rem; }
  :where(h1, h2, h3, h4) { font-size: 1em; font-weight: 600; line-height: 1.35; text-wrap: balance; }
  :where(h1, h2) { font-size: 1.1875rem; }
  :where(:not(:first-child)) + :where(h1, h2, h3, h4) { margin-top: 1.25rem; }
  :where(strong, b) { font-weight: 600; }
  :where(small, figcaption, .mute) { color: var(--ink-mute); font-size: 13px; }
  :where(a) { color: var(--sky-ink); text-underline-offset: 3px; }
  :where(ul, ol) { padding-left: 1.3em; }
  :where(li) + :where(li) { margin-top: 0.3em; }
  :where(li)::marker { color: var(--ink-mute); }
  :where(li:has(> input[type=checkbox], > label > input[type=checkbox])) { margin-left: -1.3em; list-style: none; }
  :where(hr) { border: 0; border-top: 1px solid var(--cloud-line); }
  :where(blockquote) { padding-left: 0.9em; border-left: 3px solid var(--cloud-shade); color: var(--ink-soft); }
  :where(code, kbd, samp) { padding: 0.1em 0.38em; border-radius: 6px; background: var(--cloud-line); font: 0.875em var(--mono); }
  :where(pre) { padding: 0.75rem 1rem; overflow-x: auto; border-radius: 10px; background: var(--cloud-line); font: 13px/1.6 var(--mono); }
  :where(pre code) { padding: 0; background: none; font-size: 1em; }
  :where(mark) { padding: 0 0.15em; border-radius: 3px; background: color-mix(in srgb, var(--glow) 40%, transparent); color: inherit; }
  :where(img, video, canvas, svg) { max-width: 100%; }
  :where(img, video) { height: auto; border-radius: 10px; vertical-align: middle; }
  :where(figcaption) { margin-top: 0.4rem; }
  :where(dl) { display: grid; grid-template-columns: auto 1fr; gap: 0.35rem 1.25rem; }
  :where(dt) { color: var(--ink-mute); }
  :where(dd) { font-variant-numeric: tabular-nums; }

  /* Tables */
  .table-box { overflow-x: auto; scrollbar-width: thin; scrollbar-color: var(--cloud-shade) transparent; }
  :where(table) { width: 100%; border-collapse: collapse; font-size: 14px; font-variant-numeric: tabular-nums; }
  :where(caption) { padding-bottom: 0.4rem; color: var(--ink-mute); font-size: 13px; text-align: left; }
  :where(th, td) { padding: 0.5rem 0.75rem; border-bottom: 1px solid var(--cloud-line); text-align: left; }
  @media (max-width: 480px) {
    :where(table) { font-size: 13px; }
    :where(th, td) { padding-inline: 0.45rem; }
  }
  :where(th, td):first-child { padding-left: 0; }
  :where(th, td):last-child { padding-right: 0; }
  :where(th) { font-weight: 600; }
  :where(thead th) { border-color: var(--cloud-shade); color: var(--ink-mute); font-size: 13px; font-weight: 500; white-space: nowrap; }
  :where(tbody tr:last-child) > :where(th, td) { border-bottom: 0; }
  :where(tfoot) > tr > * { border: 0; border-top: 1px solid var(--cloud-shade); font-weight: 600; }
  .num { text-align: right; }
  .sort { display: inline-flex; align-items: center; vertical-align: top; gap: 0.15rem; margin: 0; padding: 0; border: 0; border-radius: 4px; background: none; box-shadow: none; color: inherit; font: inherit; }
  .num .sort { flex-direction: row-reverse; }
  .sort:hover { background: none; color: var(--ink); }
  .sort::after { content: ""; width: 14px; height: 14px; background: currentColor; mask: ${CHEVRON} center / contain no-repeat; opacity: 0; transition: opacity 120ms, transform 160ms; }
  .sort:hover::after { opacity: 0.5; }
  [aria-sort] .sort { color: var(--ink); }
  [aria-sort] .sort::after { opacity: 1; }
  [aria-sort=ascending] .sort::after { transform: rotate(180deg); }

  /* Buttons */
  :where(button, input[type=submit], input[type=button], input[type=reset]) {
    display: inline-flex; align-items: center; justify-content: center; gap: 0.4rem;
    padding: 0.4rem 0.85rem; border: 0; border-radius: 8px;
    background: var(--cloud-warm); box-shadow: 0 0 0 1px var(--cloud-shade); color: var(--ink);
    font: inherit; font-size: 14px; font-weight: 500; line-height: 1.5; text-align: center;
    cursor: pointer; transition: background-color 120ms, color 120ms, opacity 120ms;
  }
  :where(button, input[type=submit], input[type=button], input[type=reset]):hover { background: var(--cloud-line); }
  :where(button + button) { margin-left: 0.25rem; }
  :where(form button:not([type=button], [type=reset]), input[type=submit], .primary) { background: var(--sky); box-shadow: 0 2px 0 rgb(13 31 71 / 0.1); color: #fff; }
  :where(form button:not([type=button], [type=reset]), input[type=submit], .primary):hover { background: color-mix(in srgb, var(--sky) 88%, #000); }
  :disabled { cursor: default; }
  :where(button, input, select, textarea):disabled { opacity: 0.55; }

  /* Fields: a label holds its field */
  :where(label) { display: flex; flex-wrap: wrap; align-items: center; gap: 0.3rem 0.4rem; font-size: 14px; }
  :where(label:has(> input:not([type=checkbox], [type=radio], [type=range], [type=color]), > select, > textarea)) { color: var(--ink-soft); }
  :where(input:not([type=checkbox], [type=radio], [type=range], [type=color], [type=submit], [type=button], [type=reset], [type=file]), select, textarea) {
    min-width: 0; max-width: 100%; padding: 0.4rem 0.7rem; border: 0; border-radius: 8px;
    background: var(--cloud-warm); box-shadow: inset 0 0 0 1px var(--cloud-shade); color: var(--ink); font: inherit; font-size: 14px;
  }
  :where(label > input:not([type=checkbox], [type=radio], [type=range], [type=color], [type=file]), label > select, label > textarea) { flex: 1 0 100%; }
  :where(textarea) { min-height: 4.5rem; field-sizing: content; resize: vertical; }
  ::placeholder { color: var(--ink-mute); opacity: 1; }
  :where(input[type=checkbox], input[type=radio]) { appearance: none; flex: none; width: 1.0625rem; height: 1.0625rem; border-radius: 5px; background: var(--cloud-warm); box-shadow: inset 0 0 0 1.5px var(--cloud-shade); vertical-align: -0.2em; cursor: pointer; transition: background-color 120ms; }
  :where(input[type=radio]) { border-radius: 50%; }
  :where(input[type=checkbox], input[type=radio]):hover { box-shadow: inset 0 0 0 1.5px var(--ink-mute); }
  :where(input[type=checkbox]:not([role=switch])):checked { background: var(--sky) ${CHECK_WHITE} center / 100% no-repeat; box-shadow: none; }
  :where(input[type=radio]):checked { background: #fff; box-shadow: inset 0 0 0 5px var(--sky); }
  :where(li > label:has(> input:checked)) { color: var(--ink-mute); text-decoration: line-through; text-decoration-color: var(--cloud-shade); }
  :where(input[type=checkbox][role=switch]) { position: relative; width: 2rem; height: 1.2rem; border-radius: 1rem; background: var(--cloud-shade); box-shadow: none; }
  :where(input[type=checkbox][role=switch])::before { content: ""; position: absolute; top: 3px; left: 3px; width: calc(1.2rem - 6px); height: calc(1.2rem - 6px); border-radius: 50%; background: #fff; transition: transform 160ms; }
  :where(input[type=checkbox][role=switch]):checked { background: var(--sky); }
  :where(input[type=checkbox][role=switch]):checked::before { transform: translateX(0.8rem); }
  :where(input[type=range]) { appearance: none; width: 100%; min-width: 0; height: 1.25rem; border-radius: 1rem; background: linear-gradient(to right, var(--series) var(--filled, 50%), var(--cloud-shade) 0) center / 100% 4px no-repeat; cursor: pointer; }
  input[type=range]::-webkit-slider-thumb { appearance: none; width: 18px; height: 18px; border: 3px solid var(--cloud); border-radius: 50%; background: var(--series); }
  input[type=range]:focus-visible { outline: none; }
  input[type=range]:focus-visible::-webkit-slider-thumb { outline: 2px solid var(--glow); }
  input[type=range]:focus-visible::-moz-range-thumb { outline: 2px solid var(--glow); }
  input[type=range]::-moz-range-thumb { box-sizing: border-box; width: 18px; height: 18px; border: 3px solid var(--cloud); border-radius: 50%; background: var(--series); }
  :where(label > input[type=range]) { order: 1; }
  :where(output) { color: var(--ink); font-weight: 600; font-variant-numeric: tabular-nums; }
  :where(label:has(> input[type=range]) > output) { margin-left: auto; }
  :where(fieldset) { min-width: 0; padding: 0; border: 0; }
  :where(legend) { margin-bottom: 0.5rem; padding: 0; font-size: 14px; font-weight: 600; }
  :where(fieldset > label) + label { margin-top: 0.4rem; }
  :where(legend) + * { margin-top: 0; }
  :where(progress, meter) { appearance: none; display: block; width: 100%; height: 0.5rem; border: 0; border-radius: 1rem; overflow: hidden; background: var(--cloud-shade); }
  progress::-webkit-progress-bar { background: var(--cloud-shade); }
  progress::-webkit-progress-value { border-radius: 1rem; background: var(--series); transition: width 200ms; }
  meter::-webkit-meter-inner-element { display: block; height: 100%; }
  meter::-webkit-meter-bar { height: 100%; border: 0; border-radius: 0; background: var(--cloud-shade); }
  meter::-webkit-meter-optimum-value { background: var(--series); }
  meter::-webkit-meter-suboptimum-value { background: var(--warn); }
  meter::-webkit-meter-even-less-good-value { background: var(--bad); }
  progress::-moz-progress-bar { border-radius: 1rem; background: var(--series); }

  :where(details) { padding: 0.55rem 0; border-bottom: 1px solid var(--cloud-line); }
  :where(details) + :where(details) { margin-top: 0; }
  :where(summary) { display: flex; align-items: center; gap: 0.4rem; border-radius: 6px; font-weight: 500; cursor: pointer; list-style: none; }
  summary::-webkit-details-marker { display: none; }
  :where(summary)::after { content: ""; flex: none; width: 16px; height: 16px; margin-left: auto; background: var(--ink-mute); mask: ${CHEVRON} center / contain no-repeat; transition: transform 160ms; }
  :where(details[open]) > summary::after { transform: rotate(180deg); }

  /* What HTML lacks */
  .row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 0.75rem; }
  .stack { display: flex; flex-direction: column; gap: 0.75rem; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 10.5rem), 1fr)); gap: 0.75rem 1rem; }
  :where(.row, .stack, .grid, .choices, .metric) > * { margin: 0; }
  :where(.row > label > input:not([type=checkbox], [type=radio], [type=range]), .row > label > select) { flex: 0 1 auto; }
  :where(.row > label:has(> input[type=range])) { flex: 1 1 12rem; }
  .card { min-width: 0; padding: 0.85rem 1rem; border-radius: 14px; background: var(--cloud-warm); box-shadow: 0 0 0 1px var(--cloud-shade); }
  :where(.card) > :where(:not(:first-child, button)) { margin-top: 0.4rem; }
  .card[role=button], .choices > [role=button] { cursor: pointer; transition: background-color 120ms; }
  .card[role=button]:hover { background: var(--cloud-line); }
  .metric { display: flex; flex-direction: column; gap: 0.1rem; min-width: 0; }
  .metric > :is(strong, output) { color: var(--ink); font-size: 1.625rem; font-weight: 600; line-height: 1.25; letter-spacing: -0.01em; font-variant-numeric: normal; }
  .badge { display: inline-block; padding: 0.1rem 0.5rem; border-radius: 1rem; background: var(--cloud-line); color: var(--ink-soft); font-size: 12px; font-weight: 500; line-height: 1.5; white-space: nowrap; vertical-align: 0.05em; }
  .badge.good { background: color-mix(in srgb, var(--good) 14%, transparent); color: var(--good-ink); }
  .badge.warn { background: color-mix(in srgb, var(--warn) 30%, transparent); color: var(--ink); }
  .badge.bad { background: color-mix(in srgb, var(--bad) 12%, transparent); color: var(--bad-ink); }
  .note { padding: 0.65rem 0.9rem; border-radius: 10px; background: var(--cloud-line); color: var(--ink-soft); font-size: 14px; }
  .note.good { background: color-mix(in srgb, var(--good) 11%, transparent); }
  .note.warn { background: color-mix(in srgb, var(--warn) 20%, transparent); }
  .note.bad { background: color-mix(in srgb, var(--bad) 9%, transparent); }
  .choices { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr)); gap: 0.5rem; }
  .choices > * { display: flex; flex-direction: column; align-items: flex-start; justify-content: flex-start; gap: 0.1rem; padding: 0.65rem 2rem 0.65rem 0.9rem; border-radius: 12px; text-align: left; }
  .choices small { font-weight: 400; }
  .timeline { padding: 0; list-style: none; }
  .timeline > li { position: relative; margin: 0; padding: 0 0 1rem 1.4rem; }
  .timeline > li:last-child { padding-bottom: 0; }
  .timeline > li::before { content: ""; position: absolute; top: 0.45em; left: 2px; width: 9px; height: 9px; border-radius: 50%; background: var(--series); }
  .timeline > li[aria-current]::before { background: var(--glow); }
  .timeline > li:not(:last-child)::after { content: ""; position: absolute; top: calc(0.45em + 13px); bottom: calc(4px - 0.45em); left: 6px; width: 1px; background: var(--cloud-shade); }
  .timeline time { display: block; color: var(--ink-mute); font-size: 13px; font-variant-numeric: tabular-nums; }
  .timeline > li > :where(strong) { display: block; }

  /* Answered: what was chosen stays readable, the rest steps back. */
  [data-answered] :disabled, [data-answered][aria-disabled] { cursor: default; }
  [data-answered] [aria-disabled] { opacity: 0.55; cursor: default; }
  :is(button, [role=button])[data-sent], form[data-sent] button:not([type=button], [type=reset]) { opacity: 1; background: color-mix(in srgb, var(--good) 11%, transparent); box-shadow: 0 0 0 1px color-mix(in srgb, var(--good) 45%, transparent); color: var(--ink); }
  :is(button, [role=button])[data-sent]::before, form[data-sent] button:not([type=button], [type=reset])::before { content: ""; flex: none; width: 15px; height: 15px; background: var(--good-ink); mask: ${CHECK} center / contain no-repeat; animation: appear 200ms; }
  .choices > [data-sent] { position: relative; }
  .choices > [data-sent]::before { position: absolute; top: 0.85rem; right: 0.7rem; }

  /* What arrives while the agent writes */
  [data-live] :is(body > *, li, tr, details, section > *, .grid > *, .stack > *, .choices > *) { animation: appear 240ms; }
  @keyframes appear { from { opacity: 0; } }

  @media (prefers-reduced-motion: reduce) {
    *, ::before, ::after { transition: none !important; animation: none !important; }
  }
}
`;
