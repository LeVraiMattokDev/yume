export interface Rule {
  selector: string;
  /** The at-rules around it, outermost first: "@media (max-width: 40rem)". */
  within: string[];
  props: Map<string, string>;
}

/** No page needs as much. Each `&` repeats the selector around it, so a few levels could fill the memory. */
const MAX_DEPTH = 30;
const MAX_SELECTOR = 2_000;
const MAX_SELECTORS = 10_000_000;

/** Reads a style sheet as a list of rules. Lenient: what it does not understand is left out. Throws past the limits above. */
export function parseCss(source: string): Rule[] {
  const css = source.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: Rule[] = [];
  let i = 0;

  /** The text up to one of `;{}`, wherever quotes and parentheses do not hide them. */
  const chunk = () => {
    const start = i;
    let quote = "";
    let depth = 0;
    for (; i < css.length; i++) {
      const c = css[i]!;
      if (c === "\\") i++;
      else if (quote) quote = c === quote ? "" : quote;
      else if (c === '"' || c === "'") quote = c;
      else if (c === "(") depth++;
      else if (c === ")") depth--;
      else if (depth <= 0 && (c === ";" || c === "{" || c === "}")) break;
    }
    return css.slice(start, i).trim();
  };

  const nested = (parent: string, child: string) => {
    if (!parent) return child;
    if (child.length + (child.split("&").length - 1 || 1) * parent.length > MAX_SELECTOR) throw new RangeError("Rules nested too deep");
    return child.includes("&") ? child.replaceAll("&", parent) : `${parent} ${child}`;
  };

  let kept = 0;
  const block = (selector: string, within: string[], depth = 0) => {
    if (depth > MAX_DEPTH) throw new RangeError("Rules nested too deep");
    if ((kept += selector.length) > MAX_SELECTORS) throw new RangeError("Style sheet too long");
    const props = new Map<string, string>();
    if (selector) rules.push({ selector, within, props });
    while (i < css.length) {
      const text = chunk();
      const end = css[i++];
      if (end === "{") {
        if (text.startsWith("@")) block(selector, [...within, text], depth + 1);
        else block(nested(selector, text), within, depth + 1);
        continue;
      }
      const colon = text.indexOf(":");
      if (colon > 0) {
        const value = text.slice(colon + 1).replace(/!important\s*$/, "");
        props.set(text.slice(0, colon).trim().toLowerCase(), value.trim());
      }
      if (end === "}" && (selector || within.length)) return;
    }
  };
  block("", []);
  return rules;
}

export interface Color {
  r: number;
  g: number;
  b: number;
  a: number;
}

const NAMED: Record<string, string> = { white: "#ffffff", black: "#000000" };

/** Null for what cannot be known from the source, such as `currentColor` or `color-mix()`. */
export function parseColor(value: string): Color | null {
  const name = value.trim().toLowerCase();
  const text = NAMED[name] ?? name;
  if (/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(text)) {
    const digits = text.length < 6 ? [...text.slice(1)].map((d) => d + d) : text.slice(1).match(/../g)!;
    const [r = 0, g = 0, b = 0, a = 255] = digits.map((d) => Number.parseInt(d, 16));
    return { r, g, b, a: a / 255 };
  }

  const [, kind, inside = ""] = /^(rgb|hsl)a?\(([^()]+)\)$/.exec(text) ?? [];
  const parts = inside.split(/[\s,/]+/).filter(Boolean);
  const [x = Number.NaN, y = Number.NaN, z = Number.NaN, w = 1] = parts.map((p) => Number.parseFloat(p));
  if (!kind || Number.isNaN(x + y + z + w)) return null;
  const a = parts[3]?.endsWith("%") ? w / 100 : w;
  if (kind === "rgb") {
    const scale = parts[0]!.endsWith("%") ? 2.55 : 1;
    return { r: x * scale, g: y * scale, b: z * scale, a };
  }
  const s = y / 100;
  const l = z / 100;
  const channel = (n: number) => {
    const k = (n + x / 30) % 12;
    return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return { r: channel(0), g: channel(8), b: channel(4), a };
}

/** Hue in degrees, saturation and lightness from 0 to 1. */
export function toHsl({ r, g, b }: Color) {
  const [x, y, z] = [r / 255, g / 255, b / 255];
  const max = Math.max(x, y, z);
  const d = max - Math.min(x, y, z);
  const l = max - d / 2;
  if (d === 0) return { h: 0, s: 0, l };
  const h = max === x ? ((y - z) / d + 6) % 6 : max === y ? (z - x) / d + 2 : (x - y) / d + 4;
  return { h: h * 60, s: d / (1 - Math.abs(2 * l - 1)), l };
}

function luminance({ r, g, b }: Color): number {
  const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear(r / 255) + 0.7152 * linear(g / 255) + 0.0722 * linear(b / 255);
}

/** WCAG contrast ratio of two opaque colors, from 1 to 21. */
export function contrast(one: Color, other: Color): number {
  const [a, b] = [luminance(one), luminance(other)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
