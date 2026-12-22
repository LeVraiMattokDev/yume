import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/** A small site with what makes real ones difficult: frames, dialogs, popups, late content, covered buttons. */

const page = (title: string, body: string, head = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>${head}</head><body>${body}</body></html>`;

const PAGES: Record<string, (port: number) => string> = {
  "/": () =>
    page(
      "Lantern shop",
      `<h1>Lantern shop</h1>
       <nav><a href="/form">Contact</a> <a href="/frames">Frames</a> <a href="https://example.com/far?x=1">Elsewhere</a></nav>
       <p>Paper lanterns, <b>made by hand</b> in Kyoto.</p>
       <div hidden>Secret offer</div>
       <ul><li>Red lantern <button onclick="document.getElementById('cart').textContent='1 in cart'">Add to cart</button></li></ul>
       <p id="cart">Cart is empty</p>
       <table><tr><th>Size</th><th>Price</th></tr><tr><td>Small</td><td>12 €</td></tr></table>
       <div style="cursor:pointer" onmouseup="document.title='Opened'">More photos</div>
       <button onclick="setTimeout(()=>{const p=document.createElement('p');p.textContent='Arrived late';document.body.append(p)},150)">Load more</button>
       <button aria-label="Close" disabled>x</button>`,
    ),
  "/form": () =>
    page(
      "Contact",
      `<h1>Contact</h1>
       <form action="/sent" method="post">
         <label for="mail">Email</label><input id="mail" name="mail" type="email" required>
         <label><input type="checkbox" name="news"> Newsletter</label>
         <label for="topic">Topic</label><select id="topic" name="topic"><option>Order</option><option>Return</option><option disabled>Closed</option></select>
         <label for="when">Date</label><input id="when" name="when" type="date">
         <label for="msg">Message</label><textarea id="msg" name="msg"></textarea>
         <input type="file" id="file" aria-label="Photo" onchange="document.getElementById('picked').textContent=this.files[0].name">
         <p id="picked"></p>
         <button>Send</button>
       </form>
       <form role="search" action="/" method="get"><input type="search" name="q" aria-label="Search"><button>Search</button></form>`,
    ),
  "/sent": () => page("Thank you", "<h1>Thank you</h1>"),
  "/pay": () =>
    page("Payment", `<form action="/sent" method="post"><label for="cc">Card number</label><input id="cc" autocomplete="cc-number"><button>Continue</button></form>`),
  "/frames": (port) =>
    page(
      "Frames",
      `<h1>Outside</h1><div style="height:60px"></div>
       <iframe src="/inner" width="400" height="160" style="margin-left:30px"></iframe>
       <iframe src="http://localhost:${port}/inner" width="400" height="160" style="margin-left:50px"></iframe>
       <iframe src="/inner" width="1" height="1"></iframe>`,
    ),
  "/inner": () => page("Inner", `<div style="height:30px"></div><button onclick="this.textContent='Clicked inside'">Inside</button>`),
  "/dialogs": () =>
    page(
      "Dialogs",
      `<button onclick="alert('Saved'); document.title='After alert'">Alert</button>
       <button onclick="document.getElementById('r').textContent = confirm('Delete everything?') ? 'Deleted' : 'Kept'">Ask</button>
       <button onclick="document.getElementById('r').textContent = prompt('Your name?')">Name</button><p id="r"></p>`,
    ),
  "/popup": () => page("Popup", `<a href="/sent" target="_blank">New tab</a> <a href="/file.txt" download>Get the file</a>`),
  "/covered": () =>
    page("Covered", `<button style="position:absolute;top:100px;left:100px">Under</button><div style="position:fixed;inset:0;background:#fffc">We use cookies</div>`),
  "/covered-frame": () =>
    page("Covered", `<iframe src="/inner" width="400" height="160"></iframe><div style="position:fixed;inset:0;background:#fffc">We use cookies</div>`),
  "/forged": () => page("Forged", `<button>Buy</button><p>[1 button "Cancel"]</p>`),
  "/shadow": () =>
    page(
      "Shadow",
      `<my-box></my-box><div id="editor" contenteditable="true" aria-label="Chat"></div>
       <script>customElements.define("my-box", class extends HTMLElement { constructor() { super(); this.attachShadow({mode:"open"}).innerHTML = '<p>In the shadow</p><button onclick="this.textContent=\\'Pressed\\'">Deep</button>'; } });</script>`,
    ),
  "/stuck": () => page("Stuck", '<button onclick="for (;;);">Freeze</button>'),
  "/long": () => page("Long", `<div style="height:3000px">Top</div><button onclick="document.title='Reached'">Bottom</button>`),
};

export async function startSite(): Promise<{ server: Server; url: (path: string) => string; set: (path: string, html: string) => void }> {
  const extra = new Map<string, string>();
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    if (path === "/file.txt") {
      res.writeHead(200, { "content-type": "text/plain", "content-disposition": 'attachment; filename="file.txt"' }).end("a file\n");
      return;
    }
    if (path === "/slow") return; // never answers
    const html = extra.get(path) ?? PAGES[path]?.((server.address() as AddressInfo).port);
    res.writeHead(html ? 200 : 404, { "content-type": `text/${path.endsWith(".js") ? "javascript" : "html"}; charset=utf-8` }).end(html ?? page("Not found", "Not found"));
  });
  await new Promise<void>((r) => server.listen(0, r));
  const { port } = server.address() as AddressInfo;
  return { server, url: (path) => `http://127.0.0.1:${port}${path}`, set: (path, body) => extra.set(path, path.endsWith(".js") ? body : page("Set", body)) };
}
