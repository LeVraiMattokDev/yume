const COMPARE = `Three ways to run Postgres for this project, for about 20 GB of data. Prices are the usual ones for that size, to check before you sign up.

\`\`\`ui
<table class="sortable">
  <thead>
    <tr><th>Option</th><th class="num">Per month</th><th class="num">Setup</th><th>Backups</th><th>Goes down</th></tr>
  </thead>
  <tbody>
    <tr><td><strong>Managed</strong> <span class="badge good">My pick</span></td><td class="num">39 €</td><td class="num" data-value="20">20 min</td><td>Daily, 7 days kept</td><td>Rarely</td></tr>
    <tr><td><strong>Your own server</strong></td><td class="num">12 €</td><td class="num" data-value="240">4 h</td><td>Yours to write</td><td>When it restarts</td></tr>
    <tr><td><strong>Serverless</strong></td><td class="num">27 €</td><td class="num" data-value="10">10 min</td><td>Any moment, 24 h kept</td><td>Never, but wakes up slowly</td></tr>
  </tbody>
</table>
<y-chart label="Cost over a year" type="bar" labels="Managed, Your own server, Serverless" values="468, 144, 324" unit="€"></y-chart>
<div class="choices">
  <button data-send="Go with the managed database."><strong>Managed</strong><small>Nothing to look after</small></button>
  <button data-send="Go with our own server, and write the backups."><strong>Your own server</strong><small>Cheapest, an evening of work</small></button>
  <button data-send="Go with the serverless database."><strong>Serverless</strong><small>Best for uneven traffic</small></button>
</div>
\`\`\`

The gap between managed and your own server is 27 € a month: about what an hour of your time costs, and backups alone take more than that.`;

const MORTGAGE = `At 3.4% over 20 years, a loan of 240,000 € costs a little under 1,400 € a month. Move the sliders to see what changes it most.

\`\`\`ui
<div class="grid">
  <div class="metric"><small>Monthly payment</small><output id="monthly">1,380 €</output></div>
  <div class="metric"><small>Interest in total</small><output id="interest">91,105 €</output></div>
</div>
<label>Amount <input type="range" id="amount" min="50000" max="500000" step="5000" value="240000"> <output></output> €</label>
<label>Years <input type="range" id="years" min="5" max="30" value="20"> <output></output></label>
<label>Rate <input type="range" id="rate" min="0.5" max="6" step="0.1" value="3.4"> <output></output> %</label>
<h3>Left to pay</h3>
<y-chart id="left" type="line" unit="€"></y-chart>
<button id="ask">Check these numbers with me</button>
<script>
  const get = (id) => document.getElementById(id);
  const euros = (n) => Math.round(n).toLocaleString() + " €";
  function update() {
    const amount = +get("amount").value, years = +get("years").value, rate = get("rate").value / 1200;
    const monthly = (amount * rate) / (1 - (1 + rate) ** (-years * 12));
    get("monthly").textContent = euros(monthly);
    get("interest").textContent = euros(monthly * years * 12 - amount);
    const left = [], labels = [];
    for (let year = 0; year <= years; year++) {
      const grown = (1 + rate) ** (year * 12);
      left.push(Math.max(0, Math.round(amount * grown - (monthly * (grown - 1)) / rate)));
      labels.push(year);
    }
    get("left").setAttribute("labels", labels);
    get("left").setAttribute("values", left);
  }
  document.addEventListener("input", update);
  get("ask").onclick = () => yume.send(\`Is \${get("monthly").textContent} a month over \${get("years").value} years reasonable for us?\`);
  update();
</script>
\`\`\`

The length weighs more than the rate here: five years less adds about 320 € a month, and saves some 24,000 € of interest.`;

const TRIP = `Two easy days in Kyoto, with one temple before the crowds each morning and nothing booked after 18:00.

\`\`\`ui
<y-tabs>
  <section label="Saturday">
    <ol class="timeline">
      <li><time>07:30</time><strong>Fushimi Inari</strong> Up to the first viewpoint and back, an hour and a half.</li>
      <li><time>10:30</time><strong>Nishiki market</strong> A late breakfast, stall by stall.</li>
      <li><time>14:00</time><strong>Paper lantern workshop</strong> <span class="badge warn">To book</span></li>
      <li><time>17:30</time><strong>Along the Kamo river</strong> Down to Pontocho for dinner.</li>
    </ol>
  </section>
  <section label="Sunday">
    <ol class="timeline">
      <li><time>08:00</time><strong>Philosopher's Path</strong> From Ginkaku-ji, the quiet way round.</li>
      <li><time>12:00</time><strong>Lunch near Nanzen-ji</strong> Tofu, the local habit.</li>
      <li><time>15:20</time><strong>Train back</strong> From Kyoto station.</li>
    </ol>
  </section>
</y-tabs>
<details>
  <summary>Before you leave</summary>
  <ul>
    <li><label><input type="checkbox" checked> Train tickets</label></li>
    <li><label><input type="checkbox"> Room near Sanjo</label></li>
    <li><label><input type="checkbox"> Workshop for two</label></li>
  </ul>
</details>
\`\`\`

I can write to the workshop for you:

\`\`\`ui
<form data-send="Ask the workshop for {people} places on {day} at {hour}.">
  <div class="row">
    <label>People <input name="people" type="number" min="1" max="6" value="2" required></label>
    <label>Day <select name="day"><option>Saturday</option><option>Sunday</option></select></label>
    <label>Hour <input name="hour" type="time" value="14:00" required></label>
  </div>
  <button>Ask for places</button>
</form>
\`\`\``;

/** Interfaces the demo agent draws in its reply. A \`\`\`ui block in the message itself is drawn as it is. */
export function demoInterface(prompt: string): string | null {
  if (prompt.includes("```ui")) return prompt.slice(prompt.indexOf("```ui"));
  if (/\bloan|mortgage/i.test(prompt)) return MORTGAGE;
  if (/postgres|which database/i.test(prompt)) return COMPARE;
  if (/kyoto|weekend/i.test(prompt)) return TRIP;
  return null;
}
