import { BAKU_COATS, type BakuCoat, type BakuLook, type BakuMark, type UsageReport } from "@yume/protocol";
import coats from "../components/baku/coats.json";
import puppet from "../components/baku/puppet.json";
import type { Messages } from "../i18n/index.ts";
import type { BakuMood } from "./baku.ts";
import type { ContenderState } from "./compare.ts";
import { formatClock, formatCount, formatShare, formatSlice, formatTokens, formatUsd } from "./format.ts";
import { skyImage, themeInfo, type Theme } from "./themes.ts";
import { amountIn, summarize, totalTokens, type Metric } from "./usage.ts";

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 675;
export const CARD_SCALE = 2;

export type CompareShareContender = {
  id: string;
  place: number;
  providerId: string;
  name: string;
  modelLine: string;
  state: ContenderState;
  kept: boolean;
  files: number;
  additions: number;
  deletions: number;
  elapsedMs: number;
  outputTokens: number | null;
  costUsd: number | null;
};

export type ShareCardInput =
  | {
      kind: "compare";
      title: string;
      baseRef: string;
      contenders: CompareShareContender[];
    }
  | {
      kind: "usage";
      report: UsageReport;
      hidden: string[];
      initialMetric: Metric;
      agentNames: Record<string, string>;
    }
  | {
      kind: "bakus";
      mode: "squad";
      bakus: Array<{
        id: string;
        name: string;
        look: BakuLook;
        mood: BakuMood;
        status: string;
        job: string;
        agentLabel: string;
        active: boolean;
      }>;
    }
  | {
      kind: "bakus";
      mode: "single";
      baku: {
        id: string;
        name: string;
        look: BakuLook;
        mood: BakuMood;
        status: string;
        job: string;
        agentLabel: string;
        nextRunLabel: string | null;
      };
    };

export type ShareCardOptions = {
  hideBranch?: boolean;
  hideCost?: boolean;
  hideDetails?: boolean;
  metric?: Metric;
};

export type ThemePalette = {
  bg: string;
  shade: string;
  cloud: string;
  cloudWarm: string;
  cloudLine: string;
  cloudShade: string;
  ink: string;
  inkSoft: string;
  inkMute: string;
  sky: string;
  skyInk: string;
  glow: string;
  leaf: string;
  leafInk: string;
  ember: string;
  emberInk: string;
  shadowColor: string;
  dark: boolean;
};

/** Matte gouache palettes mirroring `packages/ui/src/tokens.css` for all five skies. */
export const THEME_PALETTES: Record<Theme, ThemePalette> = {
  day: {
    bg: "#427fce",
    shade: "#124eb0",
    cloud: "#f7f9fd",
    cloudWarm: "#fbfcfe",
    cloudLine: "#e3eaf6",
    cloudShade: "#d6e1f2",
    ink: "#0d1f47",
    inkSoft: "#3d4f78",
    inkMute: "#5c6989",
    sky: "#2b62c4",
    skyInk: "#2b62c4",
    glow: "#f5c25a",
    leaf: "#3f9a6b",
    leafInk: "#25724c",
    ember: "#d9543f",
    emberInk: "#b33d2a",
    shadowColor: "rgba(9, 24, 61, 0.34)",
    dark: false,
  },
  sunrise: {
    bg: "#a68aa7",
    shade: "#50599c",
    cloud: "#fcf8f6",
    cloudWarm: "#fffcfa",
    cloudLine: "#f3e8e6",
    cloudShade: "#ecdcdc",
    ink: "#2a1d40",
    inkSoft: "#57476f",
    inkMute: "#716484",
    sky: "#74599a",
    skyInk: "#6a4d92",
    glow: "#f5c25a",
    leaf: "#3f9a6b",
    leafInk: "#25724c",
    ember: "#d9543f",
    emberInk: "#b33d2a",
    shadowColor: "rgba(33, 22, 58, 0.32)",
    dark: false,
  },
  sunset: {
    bg: "#b15f51",
    shade: "#5a315f",
    cloud: "#fdf8f2",
    cloudWarm: "#fffcf8",
    cloudLine: "#f5eadf",
    cloudShade: "#efdccb",
    ink: "#36201b",
    inkSoft: "#66463c",
    inkMute: "#816558",
    sky: "#a64d43",
    skyInk: "#9c4434",
    glow: "#f0b84f",
    leaf: "#4f8f5a",
    leafInk: "#3a7044",
    ember: "#b3302b",
    emberInk: "#b3302b",
    shadowColor: "rgba(58, 26, 24, 0.32)",
    dark: false,
  },
  dusk: {
    bg: "#28325e",
    shade: "#0c1633",
    cloud: "#131d35",
    cloudWarm: "#17223d",
    cloudLine: "#222f50",
    cloudShade: "#2b3a60",
    ink: "#e8edf8",
    inkSoft: "#b9c4dd",
    inkMute: "#8a97b8",
    sky: "#3a5596",
    skyInk: "#a9c1f0",
    glow: "#e8b14a",
    leaf: "#6aae80",
    leafInk: "#6aae80",
    ember: "#e8705a",
    emberInk: "#e8705a",
    shadowColor: "rgba(4, 8, 18, 0.56)",
    dark: true,
  },
  mist: {
    bg: "#8899ae",
    shade: "#415673",
    cloud: "#f6f7f9",
    cloudWarm: "#fbfbfc",
    cloudLine: "#e8ebf0",
    cloudShade: "#dde1e8",
    ink: "#1c2536",
    inkSoft: "#46516a",
    inkMute: "#616a7d",
    sky: "#586989",
    skyInk: "#4a5f86",
    glow: "#f5c25a",
    leaf: "#3f9a6b",
    leafInk: "#25724c",
    ember: "#d9543f",
    emberInk: "#b33d2a",
    shadowColor: "rgba(22, 30, 46, 0.30)",
    dark: false,
  },
};

/** Chart agent colors mirroring `--agent-*` in `packages/ui/src/tokens.css`. */
export const AGENT_HEX_LIGHT: Record<string, string> = {
  "claude-code": "#c04a20",
  codex: "#259077",
  gemini: "#3e75d1",
  cursor: "#85407f",
  antigravity: "#ac8c13",
  "mistral-vibe": "#df63a4",
};

export const AGENT_HEX_DARK: Record<string, string> = {
  "claude-code": "#d45730",
  codex: "#44a88d",
  gemini: "#5d8be1",
  cursor: "#a8609e",
  antigravity: "#bd990b",
  "mistral-vibe": "#ec88c2",
};

export function agentHex(id: string, dark: boolean): string {
  const table = dark ? AGENT_HEX_DARK : AGENT_HEX_LIGHT;
  return table[id] ?? (dark ? "#8a97b8" : "#5c6989");
}

const COAT_TONES: Record<BakuCoat, { base: string; shade: string; mark: string }> = coats;

const FONT_DISPLAY = '"Fraunces Variable", "Fraunces", ui-serif, Georgia, serif';
const FONT_SANS = '"Onest Variable", "Onest", ui-sans-serif, system-ui, "Segoe UI", sans-serif';
const FONT_MONO = '"Geist Mono Variable", "Geist Mono", ui-monospace, "Cascadia Code", Consolas, monospace';

const MAX_COMPARE_CONTENDERS = 4;
const MAX_USAGE_AGENTS = 5;
const MAX_SQUAD_BAKUS = 6;
const BAKU_STAGE = 1314;
const BAKU_INK = "#141a30";
const BAKU_PALE_INK = "#c3cde0";
const IMAGE_CACHE_LIMIT = 24;

/* Pure model builders */

export interface CompareCardContenderModel {
  id: string;
  place: number;
  providerId: string;
  name: string;
  modelLine: string;
  state: ContenderState;
  statusLabel: string;
  kept: boolean;
  isFastest: boolean;
  files: number;
  filesText: string;
  additions: number;
  deletions: number;
  elapsedText: string | null;
  tokensText: string | null;
  costText: string | null;
}

export interface CompareCardModel {
  title: string;
  branch: string | null;
  fastestId: string | null;
  contenders: CompareCardContenderModel[];
}

export interface UsageCardAgentModel {
  id: string;
  name: string;
  value: number;
  valueText: string;
  share: number;
  shareText: string;
}

export interface UsageCardSegmentModel {
  id: string;
  value: number;
  ratio: number;
}

export interface UsageCardSliceModel {
  at: number;
  total: number;
  segments: UsageCardSegmentModel[];
}

export interface UsageCardTotalModel {
  label: string;
  value: string;
}

export interface UsageCardModel {
  metric: Metric;
  periodLabel: string;
  heroText: string;
  turnsText: string;
  savedText: string | null;
  chartTitle: string;
  peakText: string | null;
  agents: UsageCardAgentModel[];
  slices: UsageCardSliceModel[];
  dateLabels: string[];
  totals: UsageCardTotalModel[];
}

export interface BakusSquadItemModel {
  id: string;
  name: string;
  look: BakuLook;
  mood: BakuMood;
  status: string;
  job: string;
  agentLabel: string;
  active: boolean;
}

export type BakusCardModel =
  | {
      mode: "squad";
      bakus: BakusSquadItemModel[];
      activeCount: number;
      overflowCount: number;
    }
  | {
      mode: "single";
      baku: {
        id: string;
        name: string;
        look: BakuLook;
        mood: BakuMood;
        status: string;
        job: string;
        agentLabel: string;
        nextRunLabel: string | null;
      };
    };

/** Returns the id with the strictly smallest positive elapsedMs among done contenders (minimum 2 done with positive timing). */
export function fastestContenderId(contenders: CompareShareContender[]): string | null {
  const doneTimed = contenders
    .filter((c) => c.state === "done" && Number.isFinite(c.elapsedMs) && c.elapsedMs > 0)
    .sort((a, b) => a.elapsedMs - b.elapsedMs);
  if (doneTimed.length < 2) return null;
  if (doneTimed[0]!.elapsedMs === doneTimed[1]!.elapsedMs) return null;
  return doneTimed[0]!.id;
}

export function buildCompareCardModel(
  input: Extract<ShareCardInput, { kind: "compare" }>,
  options: ShareCardOptions,
  t: Messages,
): CompareCardModel {
  const visible = input.contenders.slice(0, MAX_COMPARE_CONTENDERS);
  const fastestId = fastestContenderId(visible);
  return {
    title: input.title,
    branch: options.hideBranch ? null : input.baseRef || null,
    fastestId,
    contenders: visible.map((c) => ({
      id: c.id,
      place: c.place,
      providerId: c.providerId,
      name: c.name,
      modelLine: c.modelLine,
      state: c.state,
      statusLabel: c.kept ? t.share.kept : t.compare.states[c.state],
      kept: c.kept,
      isFastest: c.id === fastestId,
      files: c.files,
      filesText: t.compare.changed(c.files),
      additions: c.additions,
      deletions: c.deletions,
      elapsedText: Number.isFinite(c.elapsedMs) && c.elapsedMs > 0 ? formatClock(c.elapsedMs) : null,
      tokensText: c.outputTokens !== null ? formatTokens(c.outputTokens) : null,
      costText: options.hideCost || c.costUsd === null ? null : formatUsd(c.costUsd),
    })),
  };
}

export function buildUsageCardModel(
  input: Extract<ShareCardInput, { kind: "usage" }>,
  options: ShareCardOptions,
  t: Messages,
): UsageCardModel {
  const metric = options.metric ?? input.initialMetric;
  const summary = summarize(input.report, input.hidden);
  const totalValue = amountIn(metric, summary);

  const heroText =
    metric === "cost"
      ? summary.costUsd !== null
        ? formatUsd(summary.costUsd)
        : "-"
      : formatTokens(summary.tokens) ?? "0";

  const savedText =
    metric === "cost" && summary.savedUsd !== null && summary.savedUsd >= 0.01
      ? t.share.savedFromCache(formatUsd(summary.savedUsd))
      : null;

  const agents = summary.agents
    .map((a): UsageCardAgentModel => {
      const value = amountIn(metric, a);
      const share = totalValue > 0 ? value / totalValue : 0;
      return {
        id: a.id,
        name: input.agentNames[a.id] ?? a.id,
        value,
        valueText:
          metric === "cost"
            ? a.costUsd !== null
              ? formatUsd(a.costUsd)
              : "-"
            : formatTokens(a.tokens) ?? "0",
        share,
        shareText: formatShare(share),
      };
    })
    .sort((a, b) => b.value - a.value)
    .slice(0, MAX_USAGE_AGENTS);

  const rawSlices = input.report.starts.map((at, index) => {
    const segments = summary.agents
      .map((a) => ({ id: a.id, value: amountIn(metric, a.slices[index] ?? { tokens: 0, costUsd: null }) }))
      .filter((s) => s.value > 0);
    const total = segments.reduce((sum, s) => sum + s.value, 0);
    return { at, total, segments };
  });

  let maxTotal = 0;
  let peakIndex = -1;
  for (let i = 0; i < rawSlices.length; i++) {
    const total = rawSlices[i]!.total;
    if (total > maxTotal) {
      maxTotal = total;
      peakIndex = i;
    }
  }

  const slices: UsageCardSliceModel[] = rawSlices.map((s) => ({
    at: s.at,
    total: s.total,
    segments: s.segments.map((seg) => ({
      id: seg.id,
      value: seg.value,
      ratio: maxTotal > 0 ? seg.value / maxTotal : 0,
    })),
  }));

  const peakText =
    maxTotal > 0 && peakIndex >= 0
      ? t.usage.peak(
          formatSlice(rawSlices[peakIndex]!.at, input.report.unit, "short"),
          metric === "cost" ? formatUsd(maxTotal) : formatTokens(maxTotal) ?? "0",
        )
      : null;

  const starts = input.report.starts;
  const dateLabels: string[] = [];
  if (starts.length === 1) {
    dateLabels.push(formatSlice(starts[0]!, input.report.unit, "short"));
  } else if (starts.length === 2) {
    dateLabels.push(
      formatSlice(starts[0]!, input.report.unit, "short"),
      formatSlice(starts[1]!, input.report.unit, "short"),
    );
  } else if (starts.length >= 3) {
    const mid = Math.floor((starts.length - 1) / 2);
    dateLabels.push(
      formatSlice(starts[0]!, input.report.unit, "short"),
      formatSlice(starts[mid]!, input.report.unit, "short"),
      formatSlice(starts[starts.length - 1]!, input.report.unit, "short"),
    );
  }

  return {
    metric,
    periodLabel: t.usage.periods[input.report.period],
    heroText,
    turnsText: t.usage.turns(formatCount(summary.turns), summary.turns),
    savedText,
    chartTitle: t.usage.per[metric][input.report.unit],
    peakText,
    agents,
    slices,
    dateLabels,
    totals: [
      { label: t.usage.totals.processed, value: formatTokens(totalTokens(summary)) ?? "0" },
      { label: t.usage.totals.cached, value: formatTokens(summary.cacheReadTokens) ?? "0" },
      { label: t.usage.totals.fresh, value: formatTokens(summary.inputTokens + summary.cacheWriteTokens) ?? "0" },
      { label: t.usage.totals.output, value: formatTokens(summary.outputTokens) ?? "0" },
    ],
  };
}

export function buildBakusCardModel(
  input: Extract<ShareCardInput, { kind: "bakus" }>,
  options: ShareCardOptions,
  _t: Messages,
): BakusCardModel {
  if (input.mode === "squad") {
    const visible = input.bakus.slice(0, MAX_SQUAD_BAKUS);
    return {
      mode: "squad",
      bakus: visible.map((b) => ({
        ...b,
        job: options.hideDetails ? "" : b.job,
      })),
      activeCount: input.bakus.filter((b) => b.active).length,
      overflowCount: Math.max(0, input.bakus.length - MAX_SQUAD_BAKUS),
    };
  }
  return {
    mode: "single",
    baku: {
      ...input.baku,
      job: options.hideDetails ? "" : input.baku.job,
    },
  };
}

function slugify(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
}

export function shareFilename(input: ShareCardInput): string {
  if (input.kind === "compare") {
    const slug = slugify(input.title);
    return slug ? `yume-compare-${slug}.png` : "yume-compare.png";
  }
  if (input.kind === "usage") {
    const slug = slugify(input.report.period);
    return slug ? `yume-usage-${slug}.png` : "yume-usage.png";
  }
  if (input.mode === "squad") {
    return "yume-bakus.png";
  }
  const slug = slugify(input.baku.name);
  return slug ? `yume-baku-${slug}.png` : "yume-baku.png";
}

/* Asset loading and canvas utilities */

const imageCache = new Map<string, Promise<HTMLImageElement | null>>();

function loadImage(src: string): Promise<HTMLImageElement | null> {
  if (typeof Image === "undefined") return Promise.resolve(null);
  const existing = imageCache.get(src);
  if (existing) {
    // Refresh recency for bounded cache.
    imageCache.delete(src);
    imageCache.set(src, existing);
    return existing;
  }
  const promise = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const done = (result: HTMLImageElement | null) => {
      img.onload = null;
      img.onerror = null;
      resolve(result);
    };
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = src;
  });
  if (imageCache.size >= IMAGE_CACHE_LIMIT) {
    const oldest = imageCache.keys().next().value;
    if (oldest !== undefined) imageCache.delete(oldest);
  }
  imageCache.set(src, promise);
  return promise;
}

async function waitForFonts(): Promise<void> {
  if (typeof document === "undefined" || !("fonts" in document)) return;
  await Promise.race([
    document.fonts.ready.then(() => undefined, () => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, 600)),
  ]);
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  const full = clean.length === 3 ? clean.split("").map((ch) => ch + ch).join("") : clean;
  const r = Number.parseInt(full.slice(0, 2), 16);
  const g = Number.parseInt(full.slice(2, 4), 16);
  const b = Number.parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawPaperCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  palette: ThemePalette,
  opts?: { ringColor?: string; ringWidth?: number; fill?: string },
): void {
  ctx.save();
  ctx.shadowColor = palette.shadowColor;
  ctx.shadowBlur = 34;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 18;
  roundedRect(ctx, x, y, w, h, r);
  ctx.fillStyle = opts?.fill ?? palette.cloud;
  ctx.fill();
  ctx.restore();

  // Subtle gouache paper lip at bottom.
  ctx.save();
  roundedRect(ctx, x, y, w, h, r);
  ctx.lineWidth = opts?.ringWidth ?? 1;
  ctx.strokeStyle = opts?.ringColor ?? (palette.dark ? hexToRgba(palette.cloudShade, 0.9) : "rgba(13, 31, 71, 0.08)");
  ctx.stroke();
  ctx.restore();
}

function drawCoverImage(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number): void {
  const ir = img.naturalWidth / Math.max(1, img.naturalHeight);
  const tr = w / Math.max(1, h);
  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;
  if (ir > tr) {
    sw = sh * tr;
    sx = (img.naturalWidth - sw) / 2;
  } else {
    sh = sw / tr;
    sy = (img.naturalHeight - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const ellipsis = "...";
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const candidate = text.slice(0, mid).trimEnd() + ellipsis;
    if (ctx.measureText(candidate).width <= maxWidth) low = mid;
    else high = mid - 1;
  }
  return low > 0 ? text.slice(0, low).trimEnd() + ellipsis : ellipsis;
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = "";
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) {
      lines.push(current);
      if (lines.length === maxLines) {
        const last = lines[maxLines - 1]!;
        lines[maxLines - 1] = truncateText(ctx, `${last} ${words.slice(i).join(" ")}`, maxWidth);
        return lines;
      }
      current = word;
    } else {
      lines.push(truncateText(ctx, word, maxWidth));
      if (lines.length === maxLines) return lines;
      current = "";
    }
  }
  if (current) {
    if (lines.length < maxLines) lines.push(current);
    else lines[maxLines - 1] = truncateText(ctx, `${lines[maxLines - 1]} ${current}`, maxWidth);
  }
  return lines;
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  opts: {
    bg: string;
    fg: string;
    font: string;
    padX?: number;
    height?: number;
    dotColor?: string;
    align?: "left" | "right";
    maxWidth?: number;
  },
): number {
  const padX = opts.padX ?? 12;
  const height = opts.height ?? 26;
  const dotSpace = opts.dotColor ? 14 : 0;
  ctx.save();
  ctx.font = opts.font;
  const rawMaxText = opts.maxWidth ? Math.max(24, opts.maxWidth - padX * 2 - dotSpace) : Infinity;
  const label = Number.isFinite(rawMaxText) ? truncateText(ctx, text, rawMaxText) : text;
  const textW = ctx.measureText(label).width;
  const w = textW + padX * 2 + dotSpace;
  const left = opts.align === "right" ? x - w : x;

  roundedRect(ctx, left, y, w, height, height / 2);
  ctx.fillStyle = opts.bg;
  ctx.fill();

  let tx = left + padX;
  if (opts.dotColor) {
    ctx.beginPath();
    ctx.arc(tx + 4, y + height / 2, 3.8, 0, Math.PI * 2);
    ctx.fillStyle = opts.dotColor;
    ctx.fill();
    tx += dotSpace;
  }

  ctx.fillStyle = opts.fg;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(label, tx, y + height / 2 + 0.5);
  ctx.restore();
  return w;
}

function drawMoonDisc(
  ctx: CanvasRenderingContext2D,
  moonImg: HTMLImageElement | null,
  cx: number,
  cy: number,
  radius: number,
  ringColor = "rgba(255, 255, 255, 0.35)",
  ringWidth = 1.5,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.clip();
  if (moonImg) {
    ctx.drawImage(moonImg, cx - radius, cy - radius, radius * 2, radius * 2);
  } else {
    // Fallback cobalt moon disc if icon fails to load.
    ctx.fillStyle = "#1f4ea8";
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.56, 0, Math.PI * 2);
    ctx.fillStyle = "#f5efe0";
    ctx.fill();
  }
  ctx.restore();

  if (ringWidth > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.lineWidth = ringWidth;
    ctx.strokeStyle = ringColor;
    ctx.stroke();
    ctx.restore();
  }
}

/** Matches `Phase.tsx`: crescent (0), half (1), gibbous (2), full (3). */
function drawPhaseMark(
  ctx: CanvasRenderingContext2D,
  place: number,
  cx: number,
  cy: number,
  size: number,
  color: string,
  kept: boolean,
  moonImg: HTMLImageElement | null,
): void {
  const r = size * 0.4;
  if (kept) {
    drawMoonDisc(ctx, moonImg, cx, cy, r + 1.5, "rgba(13, 31, 71, 0.14)", 1);
    return;
  }
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba(color, 0.22);
  ctx.fill();

  const phase = Math.max(0, Math.min(3, place));
  ctx.beginPath();
  if (phase === 3) {
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
  } else if (phase === 1) {
    ctx.arc(cx, cy, r, -Math.PI / 2, Math.PI / 2, false);
    ctx.closePath();
  } else if (phase === 0) {
    ctx.arc(cx, cy, r, -Math.PI / 2, Math.PI / 2, false);
    ctx.ellipse(cx, cy, r * 0.52, r, 0, Math.PI / 2, -Math.PI / 2, true);
    ctx.closePath();
  } else {
    ctx.arc(cx, cy, r, -Math.PI / 2, Math.PI / 2, false);
    ctx.ellipse(cx, cy, r * 0.52, r, 0, Math.PI / 2, -Math.PI / 2, false);
    ctx.closePath();
  }
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function drawBakuMark(
  ctx: CanvasRenderingContext2D,
  mark: BakuMark,
  color: string,
  x: number,
  y: number,
  size: number,
  turnDeg = 0,
): void {
  if (mark === "none") return;
  ctx.save();
  ctx.translate(x, y);
  if (turnDeg !== 0) ctx.rotate((turnDeg * Math.PI) / 180);
  ctx.scale(size, size);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (mark === "moon") {
    const path = new Path2D("M2.4 -5.2a5.4 5.4 0 1 0 3.1 8.2A6 6 0 0 1 2.4 -5.2z");
    ctx.fill(path);
  } else if (mark === "star") {
    const path = new Path2D("M0 -5.6c.7 2.9 1.9 4.2 5.2 5.1C1.9.6.7 1.9 0 5.2-.7 1.9-1.9.6-5.2-.5-1.9-1.4-.7-2.7 0-5.6z");
    ctx.fill(path);
  } else if (mark === "wave") {
    const path = new Path2D("M-6.4 1.4c1.7-3.4 4-3.4 5.3-.7 1.3 2.6 3.7 2.6 5.8-1.6");
    ctx.lineWidth = 2.3;
    ctx.stroke(path);
  } else if (mark === "leaf") {
    const body = new Path2D("M0 5.4C-4.6 2.6-4.4-2.6 0-5.8 4.4-2.6 4.6 2.6 0 5.4z");
    ctx.fill(body);
    ctx.lineWidth = 0.5;
    ctx.beginPath();
    ctx.moveTo(0, 5.4);
    ctx.lineTo(0, -1);
    ctx.stroke();
  } else if (mark === "spots") {
    for (const [cx, cy, r] of [
      [-4, 1.4, 1.7],
      [0.3, -2.6, 2.1],
      [4.2, 1.6, 1.5],
    ] as const) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawBakuEyes(
  ctx: CanvasRenderingContext2D,
  coat: BakuCoat,
  mood: BakuMood,
  x: number,
  y: number,
  scale: number,
): void {
  const line = coat === "ink" ? BAKU_PALE_INK : BAKU_INK;
  ctx.save();
  if (mood === "asleep" || mood === "watching") {
    const bend = mood === "asleep" ? 56 : -76;
    ctx.strokeStyle = line;
    ctx.lineWidth = 21 * scale;
    ctx.lineCap = "round";
    for (const side of [-198, 198]) {
      const ex = x + side;
      const sy = y - bend / 4;
      ctx.beginPath();
      ctx.moveTo(ex - 48 * scale, sy);
      ctx.quadraticCurveTo(ex, sy + bend * scale, ex + 48 * scale, sy);
      ctx.stroke();
    }
  } else {
    const wide = mood === "asking" ? 1.12 : 1;
    for (const side of [-198, 198]) {
      ctx.save();
      ctx.translate(x + side, y);
      ctx.scale(scale * wide, scale * wide);
      ctx.beginPath();
      ctx.ellipse(0, 0, 33, 62, 0, 0, Math.PI * 2);
      ctx.fillStyle = BAKU_INK;
      ctx.fill();
      if (coat === "ink") {
        ctx.lineWidth = 7;
        ctx.strokeStyle = line;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(11, -30, 11, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.restore();
    }
  }
  ctx.restore();
}

function drawBakuPortrait(
  ctx: CanvasRenderingContext2D,
  portraitsImg: HTMLImageElement | null,
  look: BakuLook,
  mood: BakuMood,
  x: number,
  y: number,
  size: number,
): void {
  const coatIdx = Math.max(0, BAKU_COATS.indexOf(look.coat));
  const tones = COAT_TONES[look.coat];
  ctx.save();
  if (portraitsImg && portraitsImg.naturalWidth > 0) {
    const sw = portraitsImg.naturalWidth / BAKU_COATS.length;
    const sh = portraitsImg.naturalHeight;
    const sx = coatIdx * sw;
    ctx.drawImage(portraitsImg, sx, 0, sw, sh, x, y, size, size);
  } else {
    // Fallback soft gouache portrait circle.
    ctx.beginPath();
    ctx.arc(x + size / 2, y + size * 0.56, size * 0.36, 0, Math.PI * 2);
    ctx.fillStyle = tones.base;
    ctx.fill();
  }

  // Match BakuFace.tsx SVG viewBox="92 -86 1120 1120".
  const scale = size / 1120;
  ctx.translate(x - 92 * scale, y + 86 * scale);
  ctx.scale(scale, scale);
  drawBakuMark(ctx, look.mark, tones.mark, 652, 440, 18);
  drawBakuEyes(ctx, look.coat, mood, 656, 644, 1.35);
  ctx.restore();
}

function drawBakuFull(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  look: BakuLook,
  mood: BakuMood,
  x: number,
  y: number,
  size: number,
): void {
  const tones = COAT_TONES[look.coat];
  if (mood === "asleep") {
    ctx.save();
    if (img && img.naturalWidth > 0) {
      // Match BakuFigure.tsx asleep painting (1100 x 901).
      const aspect = 1100 / 901;
      const dw = size;
      const dh = size / aspect;
      const dy = y + (size - dh) / 2;
      ctx.drawImage(img, x, dy, dw, dh);
      const sx = dw / 1100;
      const sy = dh / 901;
      ctx.save();
      ctx.translate(x, dy);
      ctx.scale(sx, sy);
      drawBakuMark(ctx, look.mark, tones.mark, 424, 332, 13, -14);
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.ellipse(x + size / 2, y + size * 0.58, size * 0.36, size * 0.24, 0, 0, Math.PI * 2);
      ctx.fillStyle = tones.base;
      ctx.fill();
    }
    // Gentle floating "z" marks in pale cream.
    ctx.fillStyle = "rgba(255, 250, 236, 0.72)";
    ctx.font = `600 18px ${FONT_DISPLAY}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText("z", x + size * 0.66, y + size * 0.28);
    ctx.font = `600 22px ${FONT_DISPLAY}`;
    ctx.fillText("z", x + size * 0.72, y + size * 0.21);
    ctx.font = `600 14px ${FONT_DISPLAY}`;
    ctx.fillText("z", x + size * 0.78, y + size * 0.16);
    ctx.restore();
    return;
  }

  // Awake Baku assembled from puppet.json layers.
  ctx.save();
  if (img && img.naturalWidth > 0) {
    const drawLayer = (name: keyof typeof puppet.layers) => {
      const layer = puppet.layers[name];
      const dx = x + layer.left * size;
      const dy = y + layer.top * size;
      const dw = (layer.w / puppet.stage) * size;
      const dh = (layer.h / puppet.stage) * size;
      const sx = (layer.x / puppet.sheet.width) * img.naturalWidth;
      const sy = (layer.y / puppet.sheet.height) * img.naturalHeight;
      const sw = (layer.w / puppet.sheet.width) * img.naturalWidth;
      const sh = (layer.h / puppet.sheet.height) * img.naturalHeight;
      ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
    };

    drawLayer("tail");
    drawLayer(mood === "asking" ? "bodyOnePaw" : "body");
    drawLayer("earLeft");
    drawLayer("earRight");
    drawLayer("head");

    const unit = size / BAKU_STAGE;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(unit, unit);
    drawBakuMark(ctx, look.mark, tones.mark, 652, 440, 13);
    drawBakuEyes(ctx, look.coat, mood, 656, 644, 1);
    ctx.restore();

    drawLayer("trunk");
    if (mood === "asking") drawLayer("paw");
  } else {
    ctx.beginPath();
    ctx.arc(x + size / 2, y + size * 0.45, size * 0.28, 0, Math.PI * 2);
    ctx.fillStyle = tones.base;
    ctx.fill();
  }
  ctx.restore();
}

function moodDotColor(mood: BakuMood, palette: ThemePalette): string {
  switch (mood) {
    case "busy":
      return palette.glow;
    case "asking":
      return palette.ember;
    case "awake":
      return palette.leaf;
    case "watching":
      return palette.sky;
    case "asleep":
      return palette.inkMute;
  }
}

function drawSkyBackground(
  ctx: CanvasRenderingContext2D,
  skyImg: HTMLImageElement | null,
  palette: ThemePalette,
): void {
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  if (skyImg && skyImg.naturalWidth > 0) {
    drawCoverImage(ctx, skyImg, 0, 0, CARD_WIDTH, CARD_HEIGHT);
  }
  // Soft top scrim for crisp header typography on every sky.
  const topScrim = ctx.createLinearGradient(0, 0, 0, 180);
  topScrim.addColorStop(0, hexToRgba(palette.shade, palette.dark ? 0.56 : 0.44));
  topScrim.addColorStop(1, hexToRgba(palette.shade, 0));
  ctx.fillStyle = topScrim;
  ctx.fillRect(0, 0, CARD_WIDTH, 180);

  // Soft bottom scrim for the quiet watermark.
  const bottomScrim = ctx.createLinearGradient(0, CARD_HEIGHT - 120, 0, CARD_HEIGHT);
  bottomScrim.addColorStop(0, hexToRgba(palette.shade, 0));
  bottomScrim.addColorStop(1, hexToRgba(palette.shade, palette.dark ? 0.52 : 0.34));
  ctx.fillStyle = bottomScrim;
  ctx.fillRect(0, CARD_HEIGHT - 120, CARD_WIDTH, 120);
}

function drawHeader(
  ctx: CanvasRenderingContext2D,
  moonImg: HTMLImageElement | null,
  subtitle: string,
  rightPill: string | null,
): void {
  const left = 56;
  const centerY = 54;
  drawMoonDisc(ctx, moonImg, left + 18, centerY, 18, "rgba(255, 255, 255, 0.35)", 1.5);

  ctx.save();
  ctx.font = `600 24px ${FONT_DISPLAY}`;
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("Yume", left + 48, centerY + 1);
  const brandW = ctx.measureText("Yume").width;

  const dotX = left + 48 + brandW + 14;
  ctx.beginPath();
  ctx.arc(dotX, centerY, 2.3, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255, 255, 255, 0.56)";
  ctx.fill();

  ctx.font = `500 15px ${FONT_SANS}`;
  ctx.fillStyle = "rgba(255, 255, 255, 0.86)";
  ctx.fillText(truncateText(ctx, subtitle, 620), dotX + 14, centerY + 1);
  ctx.restore();

  if (rightPill) {
    drawPill(ctx, rightPill, CARD_WIDTH - 56, centerY - 15, {
      bg: "rgba(255, 255, 255, 0.18)",
      fg: "#ffffff",
      font: `500 13px ${FONT_SANS}`,
      padX: 14,
      height: 30,
      align: "right",
      maxWidth: 320,
    });
  }
}

function drawFooter(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.font = `500 13px ${FONT_SANS}`;
  ctx.fillStyle = "rgba(255, 255, 255, 0.62)";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  ctx.fillText("yume", CARD_WIDTH - 56, 648);
  ctx.restore();
}

function statusPillColors(state: ContenderState, kept: boolean, palette: ThemePalette): { bg: string; fg: string; dot?: string } {
  if (kept) return { bg: hexToRgba(palette.leaf, palette.dark ? 0.2 : 0.13), fg: palette.leafInk, dot: palette.leaf };
  if (state === "failed") return { bg: hexToRgba(palette.ember, palette.dark ? 0.22 : 0.12), fg: palette.emberInk, dot: palette.ember };
  if (state === "working" || state === "waiting") return { bg: hexToRgba(palette.glow, palette.dark ? 0.22 : 0.2), fg: palette.ink, dot: palette.glow };
  if (state === "done") return { bg: hexToRgba(palette.sky, palette.dark ? 0.24 : 0.11), fg: palette.skyInk };
  return { bg: palette.cloudLine, fg: palette.inkMute };
}

function drawCompareLayout(
  ctx: CanvasRenderingContext2D,
  model: CompareCardModel,
  palette: ThemePalette,
  moonImg: HTMLImageElement | null,
  t: Messages,
): void {
  // Comparison title (1-2 lines crisp white Fraunces).
  ctx.save();
  ctx.font = `500 26px ${FONT_DISPLAY}`;
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  const lines = wrapLines(ctx, model.title, CARD_WIDTH - 112, 2);
  if (lines.length === 1) {
    ctx.fillText(lines[0]!, 56, 102);
  } else {
    ctx.font = `500 22px ${FONT_DISPLAY}`;
    const wrapped = wrapLines(ctx, model.title, CARD_WIDTH - 112, 2);
    wrapped.forEach((line, i) => ctx.fillText(line, 56, 94 + i * 27));
  }
  ctx.restore();

  const count = model.contenders.length;
  if (count === 0) return;
  const gap = 20;
  const totalW = CARD_WIDTH - 112;
  const colW = (totalW - gap * (count - 1)) / count;
  const cardY = 160;
  const cardH = 454;
  const padX = count >= 4 ? 22 : count === 3 ? 26 : 30;

  model.contenders.forEach((c, idx) => {
    const x = 56 + idx * (colW + gap);
    const accent = agentHex(c.providerId, palette.dark);
    drawPaperCard(ctx, x, cardY, colW, cardH, 22, palette, {
      ringColor: c.kept ? palette.leaf : undefined,
      ringWidth: c.kept ? 2.5 : 1,
    });

    // Top 4px rounded accent bar inset cleanly.
    ctx.save();
    roundedRect(ctx, x + padX, cardY + 14, colW - padX * 2, 4.5, 2.25);
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.restore();

    // Header row: phase mark + kept badge or status pill.
    drawPhaseMark(ctx, c.place, x + padX + 14, cardY + 52, 28, accent, c.kept, moonImg);

    const statusColors = statusPillColors(c.state, c.kept, palette);
    drawPill(ctx, c.statusLabel, x + colW - padX, cardY + 39, {
      bg: statusColors.bg,
      fg: statusColors.fg,
      dotColor: statusColors.dot,
      font: `600 12px ${FONT_SANS}`,
      padX: 11,
      height: 26,
      align: "right",
      maxWidth: colW - padX * 2 - 42,
    });

    // Agent name + model line.
    ctx.save();
    ctx.font = `700 ${count >= 4 ? 19 : 21}px ${FONT_SANS}`;
    ctx.fillStyle = palette.ink;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(truncateText(ctx, c.name, colW - padX * 2), x + padX, cardY + 86);

    ctx.font = `400 13.5px ${FONT_SANS}`;
    ctx.fillStyle = palette.inkMute;
    ctx.fillText(truncateText(ctx, c.modelLine || "-", colW - padX * 2), x + padX, cardY + 114);
    ctx.restore();

    // Horizontal divider.
    ctx.save();
    ctx.fillStyle = palette.cloudLine;
    ctx.fillRect(x + padX, cardY + 148, colW - padX * 2, 1.5);
    ctx.restore();

    // Stat rows with generous rhythm.
    let sy = cardY + 174;
    const rowStep = 66;

    // 1. Files changed + additions/deletions.
    ctx.save();
    ctx.font = `600 11.5px ${FONT_SANS}`;
    ctx.fillStyle = palette.inkMute;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(t.compare.files.toUpperCase(), x + padX, sy);

    ctx.font = `600 22px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.ink;
    ctx.fillText(truncateText(ctx, c.filesText, colW - padX * 2), x + padX, sy + 18);

    if (c.files > 0) {
      const addStr = `+${formatCount(c.additions)}`;
      const delStr = `-${formatCount(c.deletions)}`;
      ctx.font = `500 13px ${FONT_MONO}`;
      const addW = ctx.measureText(addStr).width;
      if (count <= 2) {
        ctx.font = `500 14px ${FONT_MONO}`;
        const dW = ctx.measureText(delStr).width;
        const aW = ctx.measureText(addStr).width;
        ctx.fillStyle = palette.emberInk;
        ctx.fillText(delStr, x + colW - padX - dW, sy + 24);
        ctx.fillStyle = palette.leafInk;
        ctx.fillText(addStr, x + colW - padX - dW - aW - 10, sy + 24);
      } else {
        ctx.fillStyle = palette.leafInk;
        ctx.fillText(addStr, x + padX, sy + 45);
        ctx.fillStyle = palette.emberInk;
        ctx.fillText(delStr, x + padX + addW + 10, sy + 45);
      }
    }
    ctx.restore();
    sy += count <= 2 ? rowStep : rowStep + 14;

    // 2. Time + optional Fastest pill.
    if (c.elapsedText) {
      ctx.save();
      ctx.font = `600 11.5px ${FONT_SANS}`;
      ctx.fillStyle = palette.inkMute;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(t.compare.time.toUpperCase(), x + padX, sy);

      ctx.font = `600 22px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.ink;
      ctx.fillText(c.elapsedText, x + padX, sy + 18);
      const timeW = ctx.measureText(c.elapsedText).width;
      ctx.restore();

      if (c.isFastest) {
        const pillX = count <= 2 ? x + padX + timeW + 12 : x + colW - padX;
        const pillAlign = count <= 2 ? "left" : "right";
        drawPill(ctx, t.share.fastest, pillX, sy + 19, {
          bg: hexToRgba(palette.sky, palette.dark ? 0.28 : 0.12),
          fg: palette.skyInk,
          font: `600 11.5px ${FONT_SANS}`,
          padX: 10,
          height: 24,
          align: pillAlign,
        });
      }
      sy += rowStep;
    }

    // 3. Tokens.
    if (c.tokensText) {
      ctx.save();
      ctx.font = `600 11.5px ${FONT_SANS}`;
      ctx.fillStyle = palette.inkMute;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(t.compare.tokens.toUpperCase(), x + padX, sy);

      ctx.font = `600 21px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.ink;
      ctx.fillText(c.tokensText, x + padX, sy + 18);
      ctx.restore();
      sy += rowStep;
    }

    // 4. Cost (omitted when hideCost is true or null).
    if (c.costText && sy + 44 <= cardY + cardH - 16) {
      ctx.save();
      ctx.font = `600 11.5px ${FONT_SANS}`;
      ctx.fillStyle = palette.inkMute;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(t.compare.cost.toUpperCase(), x + padX, sy);

      ctx.font = `600 21px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.ink;
      ctx.fillText(c.costText, x + padX, sy + 18);
      ctx.restore();
    }
  });
}

function drawUsageLayout(
  ctx: CanvasRenderingContext2D,
  model: UsageCardModel,
  palette: ThemePalette,
): void {
  const sx = 56;
  const sy = 104;
  const sw = 1088;
  const sh = 512;
  drawPaperCard(ctx, sx, sy, sw, sh, 26, palette);

  // Left summary column.
  const lx = sx + 40;
  const lw = 340;
  const heroSize = model.heroText.length > 8 ? 44 : 54;
  ctx.save();
  ctx.font = `600 ${heroSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.ink;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(truncateText(ctx, model.heroText, lw), lx, sy + 36);

  const afterHeroY = sy + 36 + heroSize + 10;
  ctx.font = `500 16px ${FONT_SANS}`;
  ctx.fillStyle = palette.inkSoft;
  ctx.fillText(model.turnsText, lx, afterHeroY);
  ctx.restore();

  let listTop = afterHeroY + 38;
  if (model.savedText) {
    drawPill(ctx, model.savedText, lx, listTop, {
      bg: hexToRgba(palette.leaf, palette.dark ? 0.2 : 0.14),
      fg: palette.leafInk,
      font: `600 12.5px ${FONT_SANS}`,
      padX: 12,
      height: 28,
      maxWidth: lw,
    });
    listTop += 46;
  } else {
    listTop += 10;
  }

  // Top agents bars (up to 5).
  const rowGap = model.agents.length > 4 ? 42 : 48;
  model.agents.forEach((a, i) => {
    const ry = listTop + i * rowGap;
    if (ry + 32 > sy + 412) return;
    const color = agentHex(a.id, palette.dark);

    ctx.save();
    ctx.beginPath();
    ctx.arc(lx + 5, ry + 8, 5, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();

    ctx.font = `600 14px ${FONT_SANS}`;
    ctx.fillStyle = palette.ink;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(truncateText(ctx, a.name, 160), lx + 18, ry + 8);

    ctx.font = `500 12.5px ${FONT_SANS}`;
    ctx.fillStyle = palette.inkMute;
    ctx.textAlign = "right";
    const shareW = ctx.measureText(a.shareText).width;
    ctx.fillText(a.shareText, lx + lw, ry + 8);

    ctx.font = `600 13.5px ${FONT_SANS}`;
    ctx.fillStyle = palette.inkSoft;
    ctx.fillText(a.valueText, lx + lw - shareW - 10, ry + 8);

    // 5px rounded track + filled bar.
    roundedRect(ctx, lx, ry + 22, lw, 5.5, 2.75);
    ctx.fillStyle = palette.cloudLine;
    ctx.fill();

    const fillW = Math.max(a.share > 0 ? 6 : 0, Math.min(lw, lw * a.share));
    if (fillW > 0) {
      roundedRect(ctx, lx, ry + 22, fillW, 5.5, 2.75);
      ctx.fillStyle = color;
      ctx.fill();
    }
    ctx.restore();
  });

  // Subtle vertical divider between summary and chart.
  ctx.save();
  ctx.fillStyle = palette.cloudLine;
  ctx.fillRect(sx + 408, sy + 36, 1.5, 368);
  ctx.restore();

  // Right stacked bar chart column.
  const cx = sx + 436;
  const cw = sx + sw - 40 - cx;
  ctx.save();
  ctx.font = `600 15px ${FONT_SANS}`;
  ctx.fillStyle = palette.ink;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(model.chartTitle, cx, sy + 42);

  if (model.peakText) {
    ctx.font = `500 13px ${FONT_SANS}`;
    ctx.fillStyle = palette.inkMute;
    ctx.textAlign = "right";
    ctx.fillText(truncateText(ctx, model.peakText, cw - 180), cx + cw, sy + 43);
  }
  ctx.restore();

  const chartTop = sy + 96;
  const chartH = 266;
  const chartBottom = chartTop + chartH;

  // Three horizontal hairlines.
  ctx.save();
  ctx.fillStyle = palette.cloudLine;
  for (const frac of [0, 0.5, 1]) {
    const gy = chartTop + chartH * frac;
    ctx.fillRect(cx, gy, cw, 1);
  }
  ctx.restore();

  const sliceCount = model.slices.length;
  if (sliceCount > 0) {
    const gap = sliceCount > 40 ? 2 : sliceCount > 16 ? 4 : 8;
    const barW = Math.max(3, (cw - gap * (sliceCount - 1)) / sliceCount);
    const totalBarsW = barW * sliceCount + gap * (sliceCount - 1);
    const offsetX = cx + (cw - totalBarsW) / 2;

    model.slices.forEach((slice, i) => {
      const bx = offsetX + i * (barW + gap);
      let cursorY = chartBottom;
      const segs = slice.segments;
      segs.forEach((seg, segIdx) => {
        const segH = Math.max(seg.ratio > 0 ? 2 : 0, seg.ratio * (chartH - 4));
        const isTop = segIdx === segs.length - 1;
        const topY = cursorY - segH;
        const color = agentHex(seg.id, palette.dark);
        ctx.save();
        ctx.fillStyle = color;
        if (isTop && barW >= 4 && segH >= 4) {
          const r = Math.min(4, barW / 2, segH);
          ctx.beginPath();
          ctx.moveTo(bx, cursorY);
          ctx.lineTo(bx, topY + r);
          ctx.arcTo(bx, topY, bx + r, topY, r);
          ctx.arcTo(bx + barW, topY, bx + barW, topY + r, r);
          ctx.lineTo(bx + barW, cursorY);
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.fillRect(bx, topY, barW, Math.max(0, segH - (isTop ? 0 : 1)));
        }
        ctx.restore();
        cursorY = topY;
      });
    });
  }

  // Date labels below the chart.
  if (model.dateLabels.length > 0) {
    ctx.save();
    ctx.font = `500 12.5px ${FONT_SANS}`;
    ctx.fillStyle = palette.inkMute;
    ctx.textBaseline = "top";
    if (model.dateLabels.length === 1) {
      ctx.textAlign = "center";
      ctx.fillText(model.dateLabels[0]!, cx + cw / 2, chartBottom + 14);
    } else if (model.dateLabels.length === 2) {
      ctx.textAlign = "left";
      ctx.fillText(model.dateLabels[0]!, cx, chartBottom + 14);
      ctx.textAlign = "right";
      ctx.fillText(model.dateLabels[1]!, cx + cw, chartBottom + 14);
    } else {
      ctx.textAlign = "left";
      ctx.fillText(model.dateLabels[0]!, cx, chartBottom + 14);
      ctx.textAlign = "center";
      ctx.fillText(model.dateLabels[1]!, cx + cw / 2, chartBottom + 14);
      ctx.textAlign = "right";
      ctx.fillText(model.dateLabels[2]!, cx + cw, chartBottom + 14);
    }
    ctx.restore();
  }

  // Bottom divider + 4-column metric strip.
  const divY = sy + 418;
  ctx.save();
  ctx.fillStyle = palette.cloudLine;
  ctx.fillRect(sx + 40, divY, sw - 80, 1.5);
  ctx.restore();

  const colW = (sw - 80) / 4;
  model.totals.forEach((item, i) => {
    const tx = sx + 40 + i * colW;
    ctx.save();
    ctx.font = `600 11.5px ${FONT_SANS}`;
    ctx.fillStyle = palette.inkMute;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(truncateText(ctx, item.label.toUpperCase(), colW - 18), tx, divY + 20);

    ctx.font = `600 24px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.ink;
    ctx.fillText(item.value, tx, divY + 42);
    ctx.restore();
  });
}

function drawBakusSquadLayout(
  ctx: CanvasRenderingContext2D,
  model: Extract<BakusCardModel, { mode: "squad" }>,
  palette: ThemePalette,
  portraitsImg: HTMLImageElement | null,
  t: Messages,
): void {
  const count = model.bakus.length;
  if (count === 0) return;

  const cols = count === 1 ? 1 : count === 2 || count === 4 ? 2 : 3;
  const rows = Math.ceil(count / cols);
  const gap = 20;
  const areaX = 56;
  const areaY = 108;
  const areaW = CARD_WIDTH - 112;
  const areaH = 508;

  const maxCardW = count === 1 ? 520 : count === 2 ? 480 : areaW;
  const cardW = Math.min(maxCardW, (areaW - gap * (cols - 1)) / cols);
  const cardH = Math.min(rows === 1 ? 340 : 244, (areaH - gap * (rows - 1)) / rows);
  const gridH = rows * cardH + (rows - 1) * gap;
  const startY = areaY + (areaH - gridH) / 2;

  model.bakus.forEach((b, i) => {
    const row = Math.floor(i / cols);
    const col = i % cols;
    const itemsInRow = row === rows - 1 ? count - row * cols : cols;
    const rowW = itemsInRow * cardW + (itemsInRow - 1) * gap;
    const startX = areaX + (areaW - rowW) / 2;
    const x = startX + col * (cardW + gap);
    const y = startY + row * (cardH + gap);
    const tones = COAT_TONES[b.look.coat];
    const bandH = rows === 1 ? 86 : 72;

    drawPaperCard(ctx, x, y, cardW, cardH, 22, palette);

    // Coat-tinted top dusk band clipped to the card's rounded top corners.
    ctx.save();
    roundedRect(ctx, x, y, cardW, cardH, 22);
    ctx.clip();
    ctx.fillStyle = palette.dark ? hexToRgba(tones.base, 0.34) : hexToRgba(tones.base, 0.2);
    ctx.fillRect(x, y, cardW, bandH);
    ctx.fillStyle = hexToRgba(tones.shade, palette.dark ? 0.28 : 0.14);
    ctx.fillRect(x, y + bandH - 2, cardW, 2);
    ctx.restore();

    // Status pill top-right with mood dot.
    drawPill(ctx, b.status, x + cardW - 18, y + 18, {
      bg: palette.dark ? "rgba(19, 29, 53, 0.72)" : "rgba(255, 255, 255, 0.86)",
      fg: palette.ink,
      dotColor: moodDotColor(b.mood, palette),
      font: `600 11.5px ${FONT_SANS}`,
      padX: 10,
      height: 24,
      align: "right",
      maxWidth: cardW - 122,
    });

    // Portrait overlapping the bottom edge of the band.
    const portraitSize = rows === 1 ? 92 : 78;
    drawBakuPortrait(ctx, portraitsImg, b.look, b.mood, x + 20, y + bandH - portraitSize * 0.58, portraitSize);

    // Name, job (clamped to 2 lines), and agent footer.
    const textX = x + 22;
    const textW = cardW - 44;
    const nameY = y + bandH + (rows === 1 ? 44 : 34);

    ctx.save();
    ctx.font = `600 ${rows === 1 ? 26 : 20}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.ink;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(truncateText(ctx, b.name, textW), textX, nameY);

    if (b.job) {
      ctx.font = `400 ${rows === 1 ? 15 : 13}px ${FONT_SANS}`;
      ctx.fillStyle = palette.inkSoft;
      const jobLines = wrapLines(ctx, b.job, textW, 2);
      jobLines.forEach((line, li) => ctx.fillText(line, textX, nameY + (rows === 1 ? 38 : 30) + li * (rows === 1 ? 22 : 18)));
    }

    ctx.font = `500 12px ${FONT_SANS}`;
    ctx.fillStyle = palette.inkMute;
    ctx.textBaseline = "bottom";
    ctx.fillText(truncateText(ctx, b.agentLabel, textW), textX, y + cardH - 18);
    ctx.restore();
  });

  if (model.overflowCount > 0) {
    drawPill(ctx, t.share.moreBakus(model.overflowCount), 56, 635, {
      bg: "rgba(255, 255, 255, 0.18)",
      fg: "#ffffff",
      font: `600 12.5px ${FONT_SANS}`,
      padX: 12,
      height: 26,
      align: "left",
    });
  }
}

function drawBakuSingleLayout(
  ctx: CanvasRenderingContext2D,
  model: Extract<BakusCardModel, { mode: "single" }>,
  palette: ThemePalette,
  bakuImg: HTMLImageElement | null,
): void {
  const b = model.baku;
  const tones = COAT_TONES[b.look.coat];
  const cx = 96;
  const cy = 112;
  const cw = 1008;
  const ch = 500;
  const stageW = 380;

  drawPaperCard(ctx, cx, cy, cw, ch, 28, palette);

  // Left coat-tinted dream sky visual stage.
  ctx.save();
  roundedRect(ctx, cx, cy, cw, ch, 28);
  ctx.clip();
  const stageGrad = ctx.createLinearGradient(cx, cy, cx, cy + ch);
  stageGrad.addColorStop(0, "#102149");
  stageGrad.addColorStop(1, tones.shade);
  ctx.fillStyle = stageGrad;
  ctx.fillRect(cx, cy, stageW, ch);

  // Soft matte coat wash circle behind the Baku.
  ctx.beginPath();
  ctx.arc(cx + stageW / 2, cy + ch * 0.52, 138, 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba(tones.base, 0.34);
  ctx.fill();

  // Subtle shadow pad beneath the figure.
  ctx.beginPath();
  ctx.ellipse(cx + stageW / 2, cy + ch * 0.77, 102, 18, 0, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(8, 16, 38, 0.32)";
  ctx.fill();

  const figureSize = 300;
  drawBakuFull(ctx, bakuImg, b.look, b.mood, cx + (stageW - figureSize) / 2, cy + (ch - figureSize) / 2 - 4, figureSize);
  ctx.restore();

  // Right info panel.
  const rx = cx + stageW + 48;
  const rw = cw - stageW - 96;

  drawPill(ctx, b.status, rx, cy + 56, {
    bg: palette.cloudLine,
    fg: palette.ink,
    dotColor: moodDotColor(b.mood, palette),
    font: `600 13px ${FONT_SANS}`,
    padX: 13,
    height: 30,
    maxWidth: rw,
  });

  ctx.save();
  ctx.font = `600 42px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.ink;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(truncateText(ctx, b.name, rw), rx, cy + 112);

  if (b.job) {
    ctx.font = `400 18px ${FONT_SANS}`;
    ctx.fillStyle = palette.inkSoft;
    const jobLines = wrapLines(ctx, b.job, rw, 4);
    jobLines.forEach((line, i) => ctx.fillText(line, rx, cy + 178 + i * 28));
  }

  // Bottom metadata row.
  const metaY = cy + ch - 82;
  ctx.fillStyle = palette.cloudLine;
  ctx.fillRect(rx, metaY - 22, rw, 1.5);

  ctx.font = `600 14px ${FONT_SANS}`;
  ctx.fillStyle = palette.ink;
  ctx.fillText(truncateText(ctx, b.agentLabel, rw * 0.48), rx, metaY + 4);

  if (b.nextRunLabel) {
    ctx.font = `500 13.5px ${FONT_SANS}`;
    ctx.fillStyle = palette.inkMute;
    ctx.textAlign = "right";
    ctx.fillText(truncateText(ctx, b.nextRunLabel, rw * 0.5), rx + rw, metaY + 4);
  }
  ctx.restore();
}

export async function renderShareCard(
  canvas: HTMLCanvasElement,
  input: ShareCardInput,
  theme: Theme,
  options: ShareCardOptions,
  t: Messages,
): Promise<void> {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const targetW = CARD_WIDTH * CARD_SCALE;
  const targetH = CARD_HEIGHT * CARD_SCALE;
  if (canvas.width !== targetW) canvas.width = targetW;
  if (canvas.height !== targetH) canvas.height = targetH;

  const base = import.meta.env.BASE_URL;
  const palette = THEME_PALETTES[theme] ?? THEME_PALETTES[themeInfo(theme).id];

  const bakuAssetUrl =
    input.kind === "bakus"
      ? input.mode === "squad"
        ? `${base}bakus/portraits.webp`
        : `${base}bakus/${input.baku.look.coat}${input.baku.mood === "asleep" ? "-asleep" : ""}.webp`
      : null;

  const [, skyImg, moonImg, bakuImg] = await Promise.all([
    waitForFonts(),
    loadImage(skyImage(theme)),
    loadImage(`${base}icons/moon.webp`),
    bakuAssetUrl ? loadImage(bakuAssetUrl) : Promise.resolve(null),
  ]);

  ctx.save();
  ctx.setTransform(CARD_SCALE, 0, 0, CARD_SCALE, 0, 0);
  ctx.clearRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  drawSkyBackground(ctx, skyImg, palette);

  if (input.kind === "compare") {
    const model = buildCompareCardModel(input, options, t);
    drawHeader(ctx, moonImg, t.share.compareSubtitle, model.branch);
    drawCompareLayout(ctx, model, palette, moonImg, t);
  } else if (input.kind === "usage") {
    const model = buildUsageCardModel(input, options, t);
    const metricLabel = t.usage.views[model.metric];
    drawHeader(ctx, moonImg, t.share.usageSubtitle(model.periodLabel), metricLabel);
    drawUsageLayout(ctx, model, palette);
  } else if (input.mode === "squad") {
    const model = buildBakusCardModel(input, options, t) as Extract<BakusCardModel, { mode: "squad" }>;
    const countLabel = t.baku.squadCount(input.bakus.length, model.activeCount);
    drawHeader(ctx, moonImg, t.share.bakusSubtitle, countLabel);
    drawBakusSquadLayout(ctx, model, palette, bakuImg, t);
  } else {
    const model = buildBakusCardModel(input, options, t) as Extract<BakusCardModel, { mode: "single" }>;
    drawHeader(ctx, moonImg, t.share.bakusSubtitle, null);
    drawBakuSingleLayout(ctx, model, palette, bakuImg);
  }

  drawFooter(ctx);
  ctx.restore();
}

export async function downloadCanvasPng(canvas: HTMLCanvasElement, filename: string): Promise<void> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG encoding failed"))), "image/png");
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
