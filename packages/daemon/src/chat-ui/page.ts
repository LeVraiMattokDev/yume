/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import type { FromFrame, ToFrame } from "@yume/protocol";
import { defineChart, listOf, niceTicks } from "./chart.ts";
import { KIT_STYLE } from "./style.ts";
import { defineTabs } from "./tabs.ts";

/**
 * The page behind a ```ui block of a reply. It draws the fragment while the agent writes it, runs its
 * scripts once it is whole, and turns `data-send` and `data-open` into messages for the app.
 *
 * The functions listed in `PAGE_CODE` run in that page. They are sent as source text, so they may only
 * use each other.
 */

/** `Book {train} for {people}` with the values of a form in it. */
export function fillTemplate(template: string, valueOf: (name: string) => string): string {
  return template.replace(/\{\s*([\w-]+)\s*\}/g, (_, name: string) => valueOf(name)).replace(/\s+/g, " ").trim();
}

/** The values one of these texts was filled with, when it comes from this template. */
export function readTemplate(template: string, texts: string[]): Record<string, string> | null {
  const names: string[] = [];
  const pattern = template
    .trim()
    .split(/\{\s*([\w-]+)\s*\}/)
    .map((part, i) => (i % 2 ? (names.push(part), "(.*?)") : part.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&").replace(/\s+/g, "\\s+")))
    .join("");
  for (const text of texts) {
    const found = new RegExp(`^${pattern}$`, "s").exec(text);
    if (found) return Object.fromEntries(names.map((name, i) => [name, found[i + 1]!]));
  }
  return null;
}

/** What can be drawn of a fragment cut anywhere: no style or script without its end, no half written tag or entity. */
export function drawable(content: string): string {
  return content.replace(/<(style|script)\b(?![\s\S]*<\/\1\s*>)[\s\S]*$/i, "").replace(/(<\/?|&#?\w*)$/, "");
}

/** The number a table cell shows, for sorting: "1 245,50 €" is 1245.5; NaN for a text, a date or an hour. */
export function cellNumber(text: string): number {
  const found = /^[^\d\p{L}]*?([-\u2212]?)[^\d\p{L}]*(\d[\d.,'\s\u00a0\u202f]*)(?![-:/]\d)(?!\d)/u.exec(text.trim());
  if (!found) return NaN;
  const digits = found[2]!.replace(/['\s\u00a0\u202f]/g, "").replace(/[.,]$/, "");
  const separators = digits.match(/[.,]/g) ?? [];
  const last = separators.at(-1);
  // A lone comma before three digits separates thousands, as does any sign used twice.
  const grouping = separators.length > 1 ? separators[0] === last : /,\d{3}$/.test(digits);
  const plain = !last || grouping ? digits.replace(/[.,]/g, "") : digits.replace(/[.,](?=.*[.,])/g, "").replace(",", ".");
  return Number(plain) * (found[1] ? -1 : 1);
}

/** Makes `live` follow its source from `before` to `after`. Only what the agent added is touched, so what the user changed stays. */
function patch(live: Node, before: Node, after: Node) {
  const was = [...before.childNodes];
  const now = [...after.childNodes];
  while (live.childNodes.length > now.length) live.lastChild!.remove();
  const attributes = (node: Node) => (node instanceof Element ? [...node.attributes].map((a) => `${a.name}=${a.value}`).join("\n") : "");
  now.forEach((node, i) => {
    const old = was[i];
    const here = live.childNodes[i];
    if (!old || !here) return void live.appendChild(document.importNode(node, true));
    if (old.isEqualNode(node)) return;
    if (old.nodeName !== node.nodeName || attributes(old) !== attributes(node)) here.replaceWith(document.importNode(node, true));
    else if (node instanceof Text && here instanceof Text) here.appendData(node.data.slice(here.data.length));
    else patch(here, old, node);
  });
}

/** What plain HTML lacks: a table wider than the reply scrolls on its own, headers that sort and cards that act are buttons. */
function dress(source: DocumentFragment) {
  for (const table of source.querySelectorAll("table")) {
    const box = document.createElement("div");
    box.className = "table-box";
    table.replaceWith(box);
    box.append(table);
    if (!table.matches(".sortable")) continue;
    for (const th of (table.tHead ?? table).rows[0]?.querySelectorAll("th") ?? []) {
      if (!th.textContent.trim()) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "sort";
      button.append(...th.childNodes);
      th.append(button);
    }
  }
  // The frame is as tall as its content: heights that follow the window would make both grow without end.
  const fixed = (css: string) => css.replace(/([\d.]+)[dls]?vh\b/g, (_, n: string) => `${Number(n) * 6}px`);
  for (const el of source.querySelectorAll("[style*=vh]")) el.setAttribute("style", fixed(el.getAttribute("style")!));
  for (const style of source.querySelectorAll("style")) style.textContent = fixed(style.textContent);
  for (const el of source.querySelectorAll("[data-send], [data-open]")) {
    if (el.matches("button, a, form, input")) continue;
    el.setAttribute("role", "button");
    el.setAttribute("tabindex", "0");
  }
}

function sortTable(th: HTMLTableCellElement) {
  const table = th.closest("table")!;
  const head = th.parentElement as HTMLTableRowElement;
  const ascending = th.ariaSort !== "ascending";
  for (const cell of head.cells) cell.ariaSort = null;
  th.ariaSort = ascending ? "ascending" : "descending";
  for (const body of table.tBodies) {
    const rows = [...body.rows].filter((row) => row !== head);
    const text = (row: HTMLTableRowElement) => {
      const cell = row.cells[th.cellIndex];
      return cell?.dataset.value ?? cell?.textContent.trim() ?? "";
    };
    const numeric = rows.every((row) => !text(row) || !Number.isNaN(cellNumber(text(row))));
    rows.sort((a, b) => {
      // Nothing to compare: last, whatever the order.
      if (!text(a) || !text(b)) return Number(!text(a)) - Number(!text(b));
      const order = numeric ? cellNumber(text(a)) - cellNumber(text(b)) : text(a).localeCompare(text(b), undefined, { numeric: true });
      return ascending ? order : -order;
    });
    body.append(...rows);
  }
}

function runPage() {
  const shell = parent;
  const tell = (message: FromFrame) => shell.postMessage(message, "*");
  // Peer connections are the one request a policy cannot forbid.
  for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection"]) delete (window as unknown as Record<string, unknown>)[name];

  const root = document.documentElement;
  let source = document.createDocumentFragment();
  let content = "";
  let done = false;
  let height = -1;

  const measure = () => {
    const next = Math.ceil(document.body.getBoundingClientRect().height);
    // Empty yet, or hidden behind its code: it has no size to give.
    if (next === height || !content || !root.clientWidth) return;
    height = next;
    tell({ type: "size", height });
  };

  /** Fills the track of a slider up to its value, and writes it in the empty `output` next to it. */
  const showValue = (input: HTMLInputElement) => {
    const [min, max] = [Number(input.min || 0), Number(input.max || 100)];
    input.style.setProperty("--filled", `${((input.valueAsNumber - min) / (max - min)) * 100}%`);
    const output = input.closest("label")?.querySelector("output") ?? (input.id ? document.querySelector<HTMLOutputElement>(`output[for="${CSS.escape(input.id)}"]`) : null);
    if (!output || (output.textContent && !("follows" in output.dataset))) return;
    output.dataset.follows = "";
    output.textContent = input.valueAsNumber.toLocaleString();
  };

  const runScripts = () => {
    for (const script of document.body.querySelectorAll("script")) {
      const live = document.createElement("script");
      for (const { name, value } of script.attributes) live.setAttribute(name, value);
      live.textContent = script.textContent;
      script.replaceWith(live);
    }
    // The page was there long before its scripts: the ones that wait for it would never start.
    document.dispatchEvent(new Event("DOMContentLoaded", { bubbles: true }));
    window.dispatchEvent(new Event("load"));
  };

  const render = (next: string, whole: boolean) => {
    if (done) return void (next === content || location.reload());
    if (!whole) root.dataset.live = "";
    content = next;
    const template = document.createElement("template");
    template.innerHTML = drawable(content);
    dress(template.content);
    patch(document.body, source, template.content);
    source = template.content;
    done = whole;
    if (done) runScripts();
    for (const input of document.querySelectorAll<HTMLInputElement>("input[type=range]")) showValue(input);
    measure();
  };

  const named = (scope: ParentNode, name: string) => scope.querySelectorAll<HTMLElement>(`[name="${CSS.escape(name)}"], #${CSS.escape(name)}`);
  const scopeOf = (el: Element) => el.closest("form") ?? document;

  const valueIn = (scope: ParentNode) => (name: string) =>
    [...named(scope, name)]
      .flatMap((el) => {
        if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
          return el.checked ? [el.getAttribute("value") ?? el.closest("label")?.textContent.trim() ?? "yes"] : [];
        }
        if (el instanceof HTMLSelectElement) return [...el.selectedOptions].map((option) => option.value);
        return ["value" in el ? String(el.value) : el.textContent.trim()];
      })
      .join(", ");

  const send = (el: HTMLElement) => {
    if (el.closest("[data-answered]")) return;
    const text = fillTemplate(el.dataset.send!, valueIn(scopeOf(el)));
    if (text) tell({ type: "send", text });
  };

  /** Puts back in a form what was sent from it. */
  const refill = (scope: ParentNode, values: Record<string, string>) => {
    for (const [name, value] of Object.entries(values)) {
      for (const field of named(scope, name)) {
        if (!("value" in field)) continue;
        if (field instanceof HTMLInputElement && (field.type === "checkbox" || field.type === "radio")) field.checked = value.split(", ").includes(field.value);
        else if (field.value !== value) field.value = value;
        else continue;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }
  };

  /** Shows what was answered: the choice is ticked, and neither it nor its group can be sent again unless the answer is taken back. */
  const markSent = (texts: string[]) => {
    for (const el of document.querySelectorAll<HTMLElement>("[data-send]")) {
      const values = readTemplate(el.dataset.send!, texts);
      const sent = "sent" in el.dataset;
      if (sent === Boolean(values)) continue;
      const group = el.closest<HTMLElement>(".choices") ?? el;
      el.toggleAttribute("data-sent", !sent);
      group.toggleAttribute("data-answered", !sent);
      if (values) refill(scopeOf(el), values);
      for (const control of [group, ...group.querySelectorAll<HTMLElement>("button, input, select, textarea, [role=button]")]) {
        if ("disabled" in control) control.disabled = !sent;
        else if (control.matches("[role=button]")) control.ariaDisabled = sent ? null : "true";
      }
    }
  };

  addEventListener("message", ({ source: from, data }: MessageEvent<ToFrame>) => {
    if (from !== shell) return;
    if (data.type === "render") render(data.content, data.done);
    else if (data.type === "sent") markSent(data.texts);
    else if (data.type === "theme") {
      root.classList.toggle("dark", data.dark);
      for (const [name, value] of Object.entries(data.tokens)) root.style.setProperty(`--${name}`, value);
    } else if (data.type === "fonts") {
      for (const face of data.faces) document.fonts.add(new FontFace(face.family, face.data, { weight: "100 900" }));
      void document.fonts.ready.then(measure);
    }
  });

  // Before the page's own listeners, so that a script may write something better in the output.
  document.addEventListener("input", ({ target }) => target instanceof HTMLInputElement && target.type === "range" && showValue(target), true);

  document.addEventListener("click", (e) => {
    const target = e.target as Element;
    const sort = target.closest<HTMLElement>("th .sort");
    if (sort && done) sortTable(sort.closest("th")!);
    const link = target.closest<HTMLElement>("a[href], [data-open]");
    const href = link?.dataset.open ?? link?.getAttribute("href");
    // A link would replace the interface with the page it leads to.
    if (link && !href?.startsWith("#")) e.preventDefault();
    if (href && /^https?:/i.test(href)) tell({ type: "open", url: href });
    const sender = target.closest<HTMLElement>("[data-send]:not(form)");
    if (!sender) return;
    e.preventDefault();
    if (sender.closest("form")?.reportValidity() ?? true) send(sender);
  });
  document.addEventListener("keydown", (e) => {
    if ((e.key !== "Enter" && e.key !== " ") || !(e.target instanceof HTMLElement) || !e.target.matches("[role=button]:not(button)")) return;
    e.preventDefault();
    e.target.click();
  });
  document.addEventListener("submit", (e) => {
    e.preventDefault();
    if (e.target instanceof HTMLFormElement && e.target.dataset.send) send(e.target);
  });

  // While it is being written, a page calls what it does not define yet.
  const failed = (message: string) => done && !message.startsWith("ResizeObserver loop") && tell({ type: "error", message });
  addEventListener("error", (e) => failed(e.message));
  addEventListener("unhandledrejection", (e) => failed(String(e.reason?.message ?? e.reason)));

  Object.assign(window, { yume: { send: (text: unknown) => tell({ type: "send", text: String(text) }), open: (url: unknown) => tell({ type: "open", url: String(url) }) } });
  // The parser leaves there the line breaks that end the document.
  document.body.replaceChildren();
  new ResizeObserver(measure).observe(document.body);
  tell({ type: "ready" });
}

const PAGE_CODE = [fillTemplate, readTemplate, drawable, cellNumber, patch, dress, sortTable, listOf, niceTicks, defineChart, defineTabs, runPage];

/** The first line of the script covers what bundlers add around function names. */
export const UI_PAGE = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>${KIT_STYLE}</style>
<script>
(() => {
const __name = (f) => f;
${PAGE_CODE.map(String).join("\n")}
document.addEventListener("DOMContentLoaded", () => {
  ${defineChart.name}();
  ${defineTabs.name}();
  ${runPage.name}();
}, { once: true });
})();
</script>
</head>
<body></body>
</html>
`;
