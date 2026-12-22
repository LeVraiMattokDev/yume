import { createServer } from "node:http";

/**
 * Pages for the screenshots, all on one port of 127.0.0.1: a portfolio for the tools panel, whose
 * /account refuses frames like a login page, and on `chochin.localhost` the shop the demo Bakus visit.
 */
export async function serveDemoSite(port) {
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url, "http://localhost");
    const shop = req.headers.host?.startsWith("chochin.");
    const html = (shop ? SHOP : PORTFOLIO)[pathname];
    res.writeHead(html ? 200 : 404, {
      "content-type": "text/html; charset=utf-8",
      ...(!shop && pathname === "/account" ? { "x-frame-options": "DENY" } : {}),
    });
    res.end(html ?? "<h1>Not found</h1>");
  });
  await new Promise((ok, fail) => server.once("error", fail).listen(port, "127.0.0.1", ok));
  return server;
}

const PORTFOLIO = {
  "/": `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Portfolio</title><style>
  body { margin: 0; font: 15px/1.6 system-ui, sans-serif; color: #1c2333; background: #fbf8f3; }
  header { padding: 28px 28px 8px; }
  .tag { font-size: 12px; letter-spacing: .08em; text-transform: uppercase; color: #b4553a; }
  h1 { margin: 6px 0 4px; font: 600 30px/1.15 Georgia, serif; letter-spacing: -.01em; }
  p { margin: 0; color: #59627a; }
  nav { display: flex; gap: 14px; padding: 14px 28px; font-size: 14px; }
  nav a { color: #1c2333; text-decoration: none; border-bottom: 2px solid #f0c36a; }
  main { display: grid; gap: 14px; padding: 8px 28px 28px; }
  .card { background: #fff; border-radius: 14px; padding: 16px 18px; box-shadow: 0 1px 0 #0001, 0 10px 24px -18px #0006; }
  .card h2 { margin: 0 0 4px; font-size: 16px; }
  .swatch { height: 92px; border-radius: 10px; margin-bottom: 12px; background: linear-gradient(135deg, #f6c66b, #e0785a 55%, #7d5ba6); }
  .swatch.b { background: linear-gradient(135deg, #9cc8ff, #3f75d1 60%, #1d4a9f); }
</style></head><body>
  <header><span class="tag">Studio notes</span><h1>Small tools, made with care</h1><p>A few projects from this year.</p></header>
  <nav><a href="#">Work</a><a href="#">Writing</a><a href="/account">Account</a></nav>
  <main>
    <section class="card"><div class="swatch"></div><h2>Sunset palette</h2><p>Warm gradients for a reading app.</p></section>
    <section class="card"><div class="swatch b"></div><h2>Night sky charts</h2><p>Quiet data views in deep blue.</p></section>
  </main>
</body></html>`,
  "/account": "<h1>Sign in</h1>",
};

const lantern = (paper, rib) => `<svg width="110" height="150" viewBox="0 0 110 150" aria-hidden="true">
  <path d="M55 0v18" stroke="#5b3b22" stroke-width="3"/>
  <ellipse cx="55" cy="73" rx="46" ry="50" fill="${paper}"/>
  <path d="M12 55h86M9 73h92M12 91h86" stroke="${rib}" stroke-width="2.5" opacity=".55"/>
  <ellipse cx="55" cy="73" rx="20" ry="50" fill="none" stroke="${rib}" stroke-width="2.5" opacity=".55"/>
  <path d="M34 20h42M34 126h42" stroke="#5b3b22" stroke-width="9" stroke-linecap="round"/>
  <path d="M55 130v16" stroke="#b5402b" stroke-width="4"/>
</svg>`;

const lanterns = [
  { name: "Red festival lantern", price: "48 €", was: "62 €", paper: "#d9543f", rib: "#8f2a1b", wall: "#fbe6de" },
  { name: "Moon paper lantern", price: "39 €", paper: "#f3e6c4", rib: "#c9ac6a", wall: "#e4eaf6" },
  { name: "Indigo night lantern", price: "54 €", paper: "#3c4f9b", rib: "#a5b3ee", wall: "#e4e8f7" },
  { name: "Tea house lantern", price: "72 €", was: "80 €", paper: "#e7b04e", rib: "#8a5b12", wall: "#fdf1d9" },
  { name: "Pine garden lantern", price: "65 €", paper: "#6d9c62", rib: "#33562c", wall: "#e8f2e4" },
  { name: "Small cherry lantern", price: "29 €", paper: "#eaa3b8", rib: "#a4506b", wall: "#fdeaf0" },
];

const shopPage = (title, body) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>
  * { box-sizing: border-box; }
  body { margin: 0; font: 16px/1.5 system-ui, sans-serif; color: #23262f; background: #faf7f2; }
  header { display: flex; align-items: center; gap: 28px; padding: 18px 48px; background: #fff; border-bottom: 1px solid #eadfce; }
  header b { font-size: 22px; color: #b5402b; }
  header a { color: #5b5147; text-decoration: none; }
  main { max-width: 1120px; margin: 0 auto; padding: 36px 24px 80px; }
  h1 { font-size: 34px; margin: 0 0 6px; }
  .lead { margin: 0 0 28px; color: #6c6258; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 22px; }
  .card { background: #fff; border-radius: 16px; overflow: hidden; box-shadow: 0 10px 24px #6b4a2014; }
  .card > div { height: 190px; display: grid; place-items: center; }
  .card h2 { font-size: 18px; margin: 16px 18px 0; }
  .card p { margin: 6px 18px 14px; font-size: 20px; font-weight: 700; color: #b5402b; }
  .card s { color: #a3968a; font-size: 15px; font-weight: 400; margin-left: 8px; }
  .card button { margin: 0 18px 18px; }
  button { font: inherit; border: 0; border-radius: 10px; background: #b5402b; color: #fff; padding: 10px 16px; }
  form { display: grid; gap: 14px; max-width: 460px; background: #fff; border-radius: 16px; padding: 26px; box-shadow: 0 10px 24px #6b4a2014; }
  label { display: grid; gap: 4px; font-weight: 600; font-size: 14px; }
  input, textarea { padding: 10px 12px; border: 1px solid #dccfba; border-radius: 10px; font: inherit; font-weight: 400; }
  article { max-width: 640px; padding: 18px 0; border-top: 1px solid #eadfce; }
  article h2 { font-size: 21px; margin: 0 0 4px; }
  article p { margin: 0; color: #5b5147; }
</style></head><body>
  <header><b>提灯 Chochin</b><a href="/">Lanterns</a><a href="/journal">Journal</a><a href="/contact">Contact</a><a href="/account">Account</a></header>
  <main>${body}</main>
</body></html>`;

const SHOP = {
  "/": shopPage(
    "Chochin, paper lanterns",
    `<h1>Paper lanterns, made by hand</h1><p class="lead">Six models from a small workshop in Kyoto. Free delivery from 60 €.</p>
    <div class="grid">${lanterns
      .map(
        (l) => `<section class="card"><div style="background:${l.wall}">${lantern(l.paper, l.rib)}</div>
        <h2>${l.name}</h2><p>${l.price}${l.was ? `<s>${l.was}</s>` : ""}</p>
        <button aria-label="Add ${l.name}" onclick="this.textContent = 'In the cart'">Add to cart</button></section>`,
      )
      .join("")}</div>`,
  ),
  "/journal": shopPage(
    "Journal, Chochin",
    `<h1>Workshop journal</h1><p class="lead">What happens around the bench, once a week.</p>
    <article><h2>The winter paper has arrived</h2><p>Forty sheets from Echizen, thicker than last year. They take the indigo better.</p></article>
    <article><h2>Two evenings to learn how to glue the ribs</h2><p>January 14 and 21, eight seats. No experience needed.</p></article>
    <article><h2>We now repair old lanterns</h2><p>Send a picture first: we say what can be saved, and for how much.</p></article>`,
  ),
  "/contact": shopPage(
    "Contact, Chochin",
    `<h1>Write to the workshop</h1><p class="lead">We answer within two days.</p>
    <form action="/sent"><label>Email<input type="email"></label><label>Message<textarea rows="5"></textarea></label><button>Send message</button></form>`,
  ),
  "/sent": shopPage("Message sent, Chochin", `<h1>Thank you</h1><p class="lead">Your message is on its way to Kyoto.</p>`),
  "/account": shopPage(
    "Sign in, Chochin",
    `<h1>Sign in</h1><p class="lead">Your orders, invoices and addresses.</p>
    <form action="/sent"><label>Email<input type="email"></label><label>Password<input type="password"></label><button>Sign in</button></form>`,
  ),
};
