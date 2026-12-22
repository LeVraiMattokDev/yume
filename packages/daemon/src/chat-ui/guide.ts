/** What every agent of a thread is told, with Yume's other instructions. The rest is in the guide. */
export const CHAT_UI_HINT =
  "Your replies can hold small live interfaces: an HTML fragment in a ```ui code block is drawn in the conversation while you write (table to sort, sliders that recompute, choices to click, chart, checklist, timeline). Use one only when the user sees, compares or chooses better with it; a plain answer stays text. Call chat_ui_guide before your first one.";

export const CHAT_UI_DESCRIPTION =
  "How to draw a small live interface inside your reply: an HTML fragment in a ```ui code block, shown in place while you write. Read it once before your first one, when the user has options to compare or choose from, numbers to play with (a loan, a budget), a series to see as a chart, a plan or steps to follow. Not for an answer that reads well as text, nor for a whole page.";

export const CHAT_UI_GUIDE = `# Interfaces in a reply

Write an HTML fragment in a \`\`\`ui code block, anywhere in your reply. The user sees it drawn in place of the code, as you write it, in the look of the app.

## When
Use one when it lets the user see, compare or choose better than text would:
- several options with several criteria: a sortable table, then choices to click
- a result that depends on numbers the user may want to change: sliders and a live figure
- a series of numbers: a chart
- a plan, steps, a day: a timeline or a checklist
- a few answers you need before going on: a short form

Stay with text for everything else: an explanation, a yes or no, one fact, code, a list of three things. Most replies need no interface. Never put a whole reply in one: write your answer as text, with the interface where it helps. A whole page, a game, a document to keep or anything taller than a screen is an artifact, not this.

## Write it well
- Plain HTML is already styled: headings, lists, tables, buttons, fields, sliders, details, progress. Add no CSS unless something is missing, and never a background, a font or a frame around the whole.
- Lead with what matters: the figure, the recommendation, the difference. A few words per label, in the user's language, no emoji.
- Real data only. Say in the text what is estimated and where numbers come from.
- One idea per interface, under about 60 lines. It is drawn from top to bottom: put the content first, one \`<script>\` last.
- It must read well from 320 to 700 px wide: let \`grid\` and \`row\` wrap, set no fixed width, no height in vh.
- There is no network: no remote image, font, library or fetch. SVG written inline works. Nothing is stored.

## Elements
- \`<div class="row">\` side by side, wrapping. \`<div class="stack">\` one under the other. \`<div class="grid">\` equal columns that wrap.
- \`<div class="metric"><small>Label</small><strong>1,245 €</strong><small>detail</small></div>\` a figure. An \`<output>\` can stand for the \`<strong>\`.
- \`<div class="card">\` one thing among others of the same kind. Never around everything, never one in another.
- \`<span class="badge good">\` a short state: \`good\`, \`warn\`, \`bad\`, or none of them.
- \`<p class="note warn">\` one remark to notice, same words.
- \`<div class="choices"><button data-send="..."><strong>Name</strong><small>why</small></button>...</div>\` pick one: the others are then closed.
- \`<ol class="timeline"><li><time>09:30</time><strong>Title</strong> text</li>...</ol>\`, \`aria-current="step"\` on the one in progress.
- \`<ul><li><label><input type="checkbox"> Task</label></li>...</ul>\` a checklist. \`<input type="checkbox" role="switch">\` a switch.
- \`<table class="sortable">\` with a \`<thead>\`: a click on a header sorts. \`class="num"\` on the \`th\` and \`td\` of a column of numbers; \`data-value\` on a \`td\` when its text does not sort (1.2M, 3 May).
- \`<label>Years <input type="range" name="years" min="5" max="30" value="20"> <output></output></label>\` a slider: an empty \`output\` shows its value by itself.
- \`<y-chart type="bar" labels="Jan, Feb, Mar" values="12, 30, 22" unit="€"></y-chart>\` or \`type="line"\`. Up to four series: \`<y-chart labels="..."><y-series name="2025" values="..."></y-series>...</y-chart>\`. Numbers use a dot and no thousands separator. Set the attributes again from a script to redraw.
- \`<y-tabs><section label="Week">...</section><section label="Month">...</section></y-tabs>\` views of the same thing.

If you do need CSS, use the app's colors, they follow its theme: \`var(--ink)\`, \`--ink-soft\` and \`--ink-mute\` for text, \`--cloud-warm\`, \`--cloud-line\` and \`--cloud-shade\` for surfaces and lines, \`--series\` for data, \`--sky-ink\` for an accent, \`--good\`, \`--warn\`, \`--bad\`.

## Answers from the user
- \`data-send="Let's take the 07:42 train"\` on a button sends that text as the user's next message. Write it as they would say it, complete enough to be understood alone.
- On a \`<form>\`, the text takes the values of its fields: \`data-send="Book {train} for {people}"\`, with \`name="train"\` and \`name="people"\`. A button outside a form reads any field or \`output\` of the interface, by its \`name\` or \`id\`. Use \`required\`, \`min\` and \`max\`.
- \`data-open="https://..."\` on a button, or a normal link, opens the browser.
- From a script: \`yume.send(text)\` and \`yume.open(url)\`, only right after a click or a key of the user, one at a time.

The user may never click: your text must make sense without it, and the interface must not repeat it. Do not offer a button for what you should simply do or say.

## Scripts
One plain \`<script>\` at the end, run once when the block is complete. Use ids and \`addEventListener\`; compute once at the start as well. Write numbers with \`toLocaleString()\`.

## Examples

Options to compare, then to choose:

\`\`\`ui
<table class="sortable">
  <thead><tr><th>Train</th><th>Leaves</th><th class="num">Duration</th><th class="num">Price</th></tr></thead>
  <tbody>
    <tr><td>TGV 6607 <span class="badge good">Best value</span></td><td>07:42</td><td class="num" data-value="118">1 h 58</td><td class="num">49 €</td></tr>
    <tr><td>TGV 6611</td><td>09:58</td><td class="num" data-value="116">1 h 56</td><td class="num">78 €</td></tr>
    <tr><td>Ouigo 7811</td><td>12:14</td><td class="num" data-value="127">2 h 07</td><td class="num">25 €</td></tr>
  </tbody>
</table>
<div class="row">
  <button class="primary" data-send="Let's take the 07:42 train at 49 €.">Take the 07:42</button>
  <button data-send="I prefer the cheapest one, the Ouigo at 12:14.">Take the cheapest</button>
</div>
\`\`\`

A figure that follows sliders:

\`\`\`ui
<div class="metric"><small>Monthly payment</small><output id="monthly"></output><small id="total"></small></div>
<label>Amount <input type="range" id="amount" min="50000" max="500000" step="5000" value="240000"> <output></output> €</label>
<label>Years <input type="range" id="years" min="5" max="30" value="20"> <output></output></label>
<label>Rate <input type="range" id="rate" min="0.5" max="6" step="0.1" value="3.4"> <output></output> %</label>
<script>
  const get = (id) => document.getElementById(id);
  const euros = (n) => Math.round(n).toLocaleString() + " €";
  function update() {
    const amount = +get("amount").value, months = get("years").value * 12, rate = get("rate").value / 1200;
    const monthly = (amount * rate) / (1 - (1 + rate) ** -months);
    get("monthly").textContent = euros(monthly);
    get("total").textContent = euros(monthly * months - amount) + " of interest in total";
  }
  document.addEventListener("input", update);
  update();
</script>
\`\`\`

What you need to know before going on:

\`\`\`ui
<form data-send="Plan {days} days in {city}, {pace} pace.">
  <div class="row">
    <label>City <input name="city" required placeholder="Kyoto"></label>
    <label>Days <input name="days" type="number" min="1" max="14" value="3"></label>
  </div>
  <fieldset>
    <legend>Pace</legend>
    <div class="row">
      <label><input type="radio" name="pace" value="an easy" checked> Easy</label>
      <label><input type="radio" name="pace" value="a full"> Full days</label>
    </div>
  </fieldset>
  <button>Plan it</button>
</form>
\`\`\`

A series and its reading:

\`\`\`ui
<div class="grid">
  <div class="metric"><small>This week</small><strong>42 km</strong><small><span class="badge good">+6 km</span> on last week</small></div>
  <div class="metric"><small>Longest run</small><strong>14 km</strong><small>Sunday</small></div>
</div>
<y-chart type="bar" label="Distance" labels="Mon, Tue, Wed, Thu, Fri, Sat, Sun" values="0, 8, 5, 0, 7, 8, 14" unit="km"></y-chart>
\`\`\`
`;
