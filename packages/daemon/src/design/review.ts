import { contrast, parseColor, parseCss, toHsl, type Color, type Rule } from "./css.ts";

/** Hosts the frame of an artifact loads from (`frame.ts`). */
const HOSTS = {
  script: ["cdnjs.cloudflare.com"],
  style: ["cdnjs.cloudflare.com", "fonts.googleapis.com"],
  font: ["cdnjs.cloudflare.com", "fonts.gstatic.com"],
};
const REFLEX_FONTS = ["inter", "roboto", "poppins", "space grotesk", "montserrat", "open sans"];
const SELLING =
  /\b(seamless(?:ly)?|elevate|unlock|empower(?:ing)?|effortless(?:ly)?|cutting-edge|next-level|supercharge|game-chang(?:er|ing)|revolutioni[sz]e|reimagined|state-of-the-art)\b/gi;
const PLACEHOLDERS = [
  /lorem ipsum/i,
  /\bJohn Doe\b/,
  /\bJane Doe\b/,
  /\bAcme\b/,
  /\bYour (?:text|title|headline|company|logo) here\b/i,
];
const COLORS = /#[0-9a-f]{3,8}\b|(?:rgb|hsl)a?\([^()]+\)|\b(?:white|black)\b/gi;
/** Pictures, color functions left out of `parseColor`, and names of colors. */
const UNKNOWN_GROUND = /url\(|color-mix|color\(|lab\(|lch\(|^(?!none|transparent|inherit|initial|unset|currentcolor|white|black)[a-z]+$/;
const MAX_REMARKS = 10;

interface Page {
  html: string;
  /** The markup without styles and scripts. */
  markup: string;
  /** What a reader reads. */
  text: string;
  script: string;
  rules: Rule[];
  /** A value with its `var()` replaced; null when a variable has several values. */
  resolve: (value: string | undefined) => string | null;
}

/**
 * What can be known of a page from its source alone, as short remarks for the agent that wrote it. What
 * keeps the page from working comes first, then what makes it look like every other generated page. Each
 * check stays silent when it is not sure: a wrong remark costs more than a missed one.
 */
export function reviewDesign(html: string): string[] {
  let page: Page;
  try {
    page = readPage(html);
  } catch {
    return [];
  }
  return CHECKS.flatMap((check) => check(page)).slice(0, MAX_REMARKS);
}

const CHECKS: ((page: Page) => string[])[] = [
  blockedFiles,
  missingPictures,
  storage,
  placeholders,
  viewport,
  wideOnPhone,
  lowContrast,
  focus,
  reducedMotion,
  reflexFonts,
  purpleGradient,
  defaultPalettes,
  accentedWord,
  eyebrows,
  cards,
  separators,
  reveals,
  copy,
];

function readPage(source: string): Page {
  const html = source.replace(/<!--[\s\S]*?-->/g, "");
  const inside = (tag: string) =>
    [...html.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "gi"))].map((m) => m[1]).join("\n");
  const markup = html.replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
  const inline = [...markup.matchAll(/\sstyle="([^"]*)"/gi)].map((m) => `[style]{${m[1]}}`);
  const rules = parseCss([inside("style"), ...inline].join("\n"));

  const variables = new Map<string, Set<string>>();
  for (const { props } of rules) {
    for (const [name, value] of props) {
      if (name.startsWith("--")) variables.set(name, (variables.get(name) ?? new Set()).add(value));
    }
  }
  const resolve = (value: string | undefined, depth = 0): string | null => {
    if (value === undefined || depth > 5) return null;
    const use = /var\(\s*(--[\w-]+)\s*(?:,[^()]*)?\)/.exec(value);
    if (!use) return value;
    const values = [...(variables.get(use[1]!) ?? [])];
    return values.length === 1 ? resolve(value.replace(use[0], () => values[0]!), depth + 1) : null;
  };
  const text = markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  return { html, markup, text, script: inside("script"), rules, resolve: (value) => resolve(value) };
}

/** Null when the length depends on something else than the root font size. */
function pixels(value: string | null | undefined): number | null {
  const [, n, unit] = /^(-?[\d.]+)(px|rem)$/.exec(value?.trim() ?? "") ?? [];
  return n ? Number(n) * (unit === "rem" ? 16 : 1) : null;
}

function opaque(page: Page, value: string | undefined): Color | null {
  const color = parseColor(page.resolve(value) ?? "");
  return color?.a === 1 ? color : null;
}

const groundOf = (page: Page, { props }: Rule) =>
  opaque(page, props.get("background-color") ?? props.get("background"));

/** How many elements have the class a selector ends with. */
function uses(page: Page, selector: string): number {
  const names = selector.split(",").flatMap((s) => /\.([\w-]+)[^\s.]*$/.exec(s.trim())?.[1] ?? []);
  const elements = names.map((name) => new RegExp(`class="[^"]*(?<![\\w-])${name}(?![\\w-])[^"]*"`, "g"));
  return elements.reduce((sum, element) => sum + [...page.html.matchAll(element)].length, 0);
}

const some = (items: string[], max = 4) => [...new Set(items)].slice(0, max).join(", ");
const selectors = (rules: Rule[], max?: number) =>
  some(
    rules.map((r) => `\`${r.selector}\``),
    max,
  );
const urls = (value: string | null) => [...(value ?? "").matchAll(/url\(\s*["']?([^"')]+)/g)].map((m) => m[1]!);
const isFontFace = ({ selector, within }: Rule) => `${selector}${within.join()}`.includes("@font-face");

function blockedFiles({ html, script, rules, resolve }: Page): string[] {
  const refused: string[] = [];
  const check = (url: string | undefined, hosts: string[]) => {
    const host = /^(?:https?:)?\/\/([^/\s"'?]+)/i.exec(url ?? "")?.[1]?.toLowerCase();
    if (host && !hosts.includes(host)) refused.push(host);
  };
  for (const [tag] of html.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
    const url = /\s(?:src|href)="([^"]*)"/i.exec(tag)?.[1];
    if (/^<script/i.test(tag)) check(url, HOSTS.script);
    else if (/rel="?stylesheet/i.test(tag)) check(url, HOSTS.style);
  }
  for (const [, url] of script.matchAll(/\bimport\b[^"'`;]*["'`](https?:[^"'`]+)/g)) check(url, HOSTS.script);
  for (const rule of rules.filter(isFontFace)) {
    for (const url of urls(resolve(rule.props.get("src")))) check(url, HOSTS.font);
  }
  if (!refused.length) return [];
  return [
    `Blocked by the frame: ${some(refused)}. Scripts and styles load from cdnjs.cloudflare.com, fonts from Google Fonts, nothing else.`,
  ];
}

function missingPictures({ markup, rules, resolve }: Page): string[] {
  const tags = markup.matchAll(/<(?:img|video|audio|source|image)\b[^>]*?\s(?:src|href)="([^"]+)"/gi);
  const pictures = [...tags].map((m) => m[1]!);
  for (const { props } of rules) {
    for (const [name, value] of props) {
      if (/^(background|mask|border-image|list-style|content|cursor)/.test(name)) pictures.push(...urls(resolve(value)));
    }
  }
  const missing = pictures.filter((url) => !/^(data:|blob:|#)/.test(url));
  if (!missing.length) return [];
  const short = missing.map((url) => (url.length > 60 ? `${url.slice(0, 57)}...` : url));
  return [`Pictures that will not load: ${some(short, 3)}. Draw with SVG, CSS and type, or embed a data: URL.`];
}

function storage({ script }: Page): string[] {
  if (!/\b(localStorage|sessionStorage|indexedDB)\s*[.[]|\bdocument\.cookie/.test(script)) return [];
  return ["localStorage, sessionStorage, IndexedDB and cookies throw in the frame: keep the state in variables."];
}

function placeholders({ text, script }: Page): string[] {
  const found = PLACEHOLDERS.flatMap((pattern) => pattern.exec(`${text} ${script}`)?.[0] ?? []);
  return found.length ? [`Placeholder text left: ${some(found)}. Write what the page would really say.`] : [];
}

function viewport({ html }: Page): string[] {
  if (/<meta[^>]+name=["']?viewport/i.test(html)) return [];
  return [
    'No viewport, phones show the page shrunk: add <meta name="viewport" content="width=device-width, initial-scale=1">.',
  ];
}

function wideOnPhone({ rules, resolve }: Page): string[] {
  const narrow = rules.filter((r) => r.within.some((w) => /max-width|width\s*</.test(w)));
  const wide = rules.filter(({ selector, within, props }) => {
    if (within.some((w) => /min-width|width\s*>|@container|print/.test(w))) return false;
    // Taken out of the flow, it may be cropped on purpose.
    if (/^(absolute|fixed)$/.test(props.get("position") ?? "")) return false;
    const min = pixels(resolve(props.get("min-width"))) ?? 0;
    const width = props.has("max-width") ? 0 : (pixels(resolve(props.get("width"))) ?? 0);
    if (Math.max(min, width) <= 430) return false;
    return !narrow.some((r) => r.selector === selector && ["width", "min-width", "display"].some((p) => r.props.has(p)));
  });
  return wide.length
    ? [`Wider than a phone: ${selectors(wide)}. Use max-width, or change it under a media query.`]
    : [];
}

/** Every color text may sit on, or null when one of them is not known: a picture, a veil, a theme. */
function groundsOf({ html, rules, resolve }: Page): Color[] | null {
  const names = ["background", "background-color", "background-image", "fill"];
  const painted = rules.flatMap(({ props }) => names.flatMap((name) => props.get(name) ?? []));
  const drawn = [...html.matchAll(/\sfill="([^"]+)"/g)].map((m) => m[1]!);
  const grounds: Color[] = [];
  for (const value of [...painted, ...drawn]) {
    const known = resolve(value)?.toLowerCase();
    if (known === undefined || UNKNOWN_GROUND.test(known)) return null;
    for (const [text] of known.matchAll(COLORS)) {
      const color = parseColor(text);
      if (!color || (color.a > 0.3 && color.a < 1)) return null;
      if (color.a === 1) grounds.push(color);
    }
  }
  return grounds;
}

function lowContrast(page: Page): string[] {
  const grounds = groundsOf(page) ?? [];
  const found = page.rules.flatMap((rule) => {
    const { selector, props } = rule;
    const ink = opaque(page, props.get("color"));
    if (!ink || /disabled|::(before|after|marker|selection)/.test(selector)) return [];
    const own = groundOf(page, rule);
    // A gradient, a picture or a value that is not known here.
    if (!own && (props.has("background") || props.has("background-color"))) return [];
    // Without a ground of its own it may sit on any of the page's: only what fails on all of them is certain.
    const best = Math.max(0, ...(own ? [own] : grounds).map((ground) => contrast(ink, ground)));
    const size = pixels(page.resolve(props.get("font-size")));
    const needed = size !== null && size < 19 ? 4.5 : 3;
    return best > 0 && best < needed ? [`\`${selector}\` ${Math.floor(best * 10) / 10}:1`] : [];
  });
  return found.length ? [`Contrast too low: ${some(found)}. Text needs 4.5:1, or 3:1 from 24 px.`] : [];
}

function focus({ html, rules }: Page): string[] {
  if (!/<(button|a\s|input|select|textarea)/i.test(html)) return [];
  const visible = ([name, value]: [string, string]) =>
    /outline|box-shadow|border|background|stroke/.test(name) && !/^(none|0)$/.test(value);
  if (rules.some((r) => r.selector.includes(":focus") && [...r.props].some(visible))) return [];
  const removed = rules.some((r) => /^(none|0)$/.test(r.props.get("outline") ?? ""));
  const problem = removed ? "The focus outline is removed and nothing replaces it" : "No focus style";
  return [`${problem}: give :focus-visible an outline that shows on every ground.`];
}

function reducedMotion({ html, rules, script }: Page): string[] {
  const moves =
    rules.some((r) => r.props.has("animation") || r.props.has("animation-name")) ||
    script.includes("requestAnimationFrame");
  if (!moves || html.includes("prefers-reduced-motion")) return [];
  return ["Nothing for prefers-reduced-motion: leave the movement out for those who ask."];
}

function reflexFonts({ rules, resolve }: Page): string[] {
  const used = rules
    .filter((rule) => !isFontFace(rule))
    .flatMap(({ props }) => {
      const shorthand = resolve(props.get("font")) ?? "";
      const family = resolve(props.get("font-family")) ?? /[\d.](?:px|rem|em|%|vw)(?:\/\S+)?\s+(.+)$/.exec(shorthand)?.[1];
      return family?.split(",")[0]!.replace(/["']/g, "").trim() ?? [];
    })
    .filter((family) => REFLEX_FONTS.includes(family.toLowerCase()));
  if (!used.length) return [];
  return [
    `${some(used)}: what everybody gets by default. Pick a typeface that says something about the subject (design_skill "typography").`,
  ];
}

function purpleGradient({ rules, resolve }: Page): string[] {
  const purple = rules.filter(({ props }) =>
    ["background", "background-image"].some((name) => {
      const value = resolve(props.get(name)) ?? "";
      if (!value.includes("gradient(")) return false;
      return (value.match(COLORS) ?? []).some((stop) => {
        const color = parseColor(stop);
        if (!color || color.a <= 0.5) return false;
        const { h, s, l } = toHsl(color);
        return h >= 238 && h <= 300 && s > 0.45 && l > 0.35 && l < 0.85;
      });
    }),
  );
  if (!purple.length) return [];
  return [
    `Purple gradient on ${selectors(purple, 2)}: the first sign of a generated page. Use flat colors that come from the subject.`,
  ];
}

function defaultPalettes(page: Page): string[] {
  const { rules, resolve } = page;
  const body = rules.filter((r) => !r.within.length && /(^|,\s*)(html|body)\s*(,|$)/.test(r.selector));
  const ground = body.flatMap((r) => groundOf(page, r) ?? [])[0];
  if (!ground) return [];
  const paper = toHsl(ground);
  const colors = rules
    .flatMap((r) => [groundOf(page, r), opaque(page, r.props.get("color"))])
    .flatMap((color) => (color ? [toHsl(color)] : []));

  const cream = paper.l > 0.9 && paper.l < 0.99 && paper.s > 0.15 && paper.h >= 28 && paper.h <= 60;
  const terracotta = colors.some(({ h, s, l }) => h >= 8 && h <= 28 && s > 0.35 && s < 0.85 && l > 0.35 && l < 0.65);
  const serif = rules.some(
    ({ selector, props }) =>
      /\bh1\b/.test(selector) && /(?<!sans-)\bserif\s*$/.test(resolve(props.get("font-family") ?? props.get("font")) ?? ""),
  );
  if (cream && terracotta && serif) {
    return [
      "Cream paper, serif titles and a terracotta accent: the most common generated palette. Take the colors from the subject.",
    ];
  }

  const [first, ...rest] = colors.filter(({ s, l }) => s > 0.65 && l > 0.4 && l < 0.75).map(({ h }) => h);
  const single = first !== undefined && rest.every((h) => Math.abs(h - first) < 12);
  if (paper.l < 0.1 && single && ((first > 65 && first < 165) || (first > 14 && first < 40))) {
    return [
      "Near-black with a single acid accent: a default look. If the subject is dark, give the ground a hue and the page more than one voice.",
    ];
  }
  return [];
}

function accentedWord({ markup, rules }: Page): string[] {
  const title = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(markup)?.[1] ?? "";
  const piece = /<(span|em|mark|strong|i|b)\b(?:[^>]*?class="([\w-]+)[^"]*")?[^>]*>([^<]+)<\/\1>/i.exec(title);
  if (!piece) return [];
  const [, tag, name, words = ""] = piece;
  if (title.replace(/<[^>]+>/g, "").trim() === words.trim()) return [];
  const target = new RegExp(name ? `\\.${name}(?![\\w-])` : `h1\\s+${tag}\\b`);
  const colored = rules.some(
    ({ selector, props }) =>
      target.test(selector) &&
      (props.has("color") || props.get("background-clip") === "text" || props.get("-webkit-background-clip") === "text"),
  );
  return colored ? [`"${words.trim()}" is colored apart in the title: a tic. Let the sentence carry the weight.`] : [];
}

function eyebrows(page: Page): string[] {
  const found = page.rules.filter(({ selector, props }) => {
    if (props.get("text-transform") !== "uppercase" || /\bth\b/.test(selector)) return false;
    const tracking = props.get("letter-spacing") ?? "0";
    const spacing = Number.parseFloat(tracking) * (tracking.endsWith("em") ? 16 : 1);
    const size = pixels(page.resolve(props.get("font-size")));
    return spacing >= 0.6 && size !== null && size <= 15 && uses(page, selector) >= 2;
  });
  if (!found.length) return [];
  return [`Small tracked capitals above the titles (${selectors(found, 2)}): drop them, or say it in the title.`];
}

function cards(page: Page): string[] {
  const remarks: string[] = [];
  const same = page.rules.filter(({ selector, props }) => {
    const shadow = !/^(none|0)?$/.test(props.get("box-shadow") ?? "");
    const radius = pixels(page.resolve(props.get("border-radius"))) ?? 0;
    return shadow && radius >= 8 && uses(page, selector) >= 3;
  });
  if (same.length) {
    remarks.push(
      `The same rounded, shadowed card again and again (${selectors(same, 2)}): try rows, columns or a change of ground, and give the parts different weights.`,
    );
  }
  const lifts = page.rules.some(
    ({ selector, props }) =>
      selector.includes(":hover") &&
      /translateY\(\s*-/.test(props.get("transform") ?? "") &&
      uses(page, selector.replaceAll(":hover", "")) >= 3,
  );
  if (lifts) remarks.push("Cards that lift on hover: only what can be clicked reacts, with color rather than height.");
  return remarks;
}

function separators({ markup }: Page): string[] {
  const remarks: string[] = [];
  if ((markup.match(/[\w)€$%][^\S\n]*(?:·|•|&middot;|&bull;)[^\S\n]*\w/g) ?? []).length >= 2) {
    remarks.push("Dots between pieces of information: use space, a comma or a sentence.");
  }
  const arrows =
    /<(a|button)\b[^>]*>[^<]*(?:<span[^>]*>)?\s*(?:→|&rarr;|↗|➜)\s*(?:<\/span>)?\s*<\/\1>/gi;
  if ((markup.match(arrows) ?? []).length >= 2) remarks.push("Arrows after the links: the words are enough.");
  if (["01", "02", "03"].every((n) => new RegExp(`>\\s*${n}\\.?\\s*<`).test(markup))) {
    remarks.push("01, 02, 03: keep the numbers only if the order matters.");
  }
  return remarks;
}

function reveals({ rules, script }: Page): string[] {
  const hidden = rules.some(
    ({ props }) => props.get("opacity") === "0" && /translate/.test(props.get("transform") ?? ""),
  );
  if (!hidden || !script.includes("IntersectionObserver")) return [];
  return ["Sections hidden until they scroll into view: show everything at once, and move one thing that matters."];
}

function copy({ text, markup }: Page): string[] {
  const remarks: string[] = [];
  const selling = [...new Set(text.match(SELLING)?.map((word) => word.toLowerCase()))];
  if (selling.length >= 2) {
    remarks.push(
      `Words that sell nothing: ${some(selling)}. Say what happens, how long it takes, what it costs (design_skill "writing").`,
    );
  }
  if (/\b(?:trusted|loved) by\b/i.test(text) || /class="[^"]*testimonial/i.test(markup)) {
    remarks.push("Testimonials or customers nobody gave you: do not invent them, the user may publish the page.");
  }
  const figures = markup.match(/<(?!td|text)\w+[^>]*>\s*(?:[$€£]?\d[\d.,]*\s*[kKMB]?\s*[+%]|24\/7)\s*</g) ?? [];
  if (figures.length >= 3) {
    remarks.push("A row of big statistics: are they true, and does the visitor need them? One sentence often says more.");
  }
  const emoji = markup.match(/\p{Emoji_Presentation}/gu) ?? [];
  if (emoji.length >= 3) {
    remarks.push(`Emoji as icons (${some(emoji)}): draw them in SVG in the style of the page, or leave them out.`);
  }
  return remarks;
}
