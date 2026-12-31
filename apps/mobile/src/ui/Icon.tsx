import Svg, { Circle, Path, Rect } from "react-native-svg";

/** The icons of the desktop app (`apps/desktop/src/components/icons.tsx`): a 20 px grid, 1.6 stroke, round ends. */
interface Glyph {
  d?: string[];
  /** Filled "moon dots": x, y, radius. */
  dots?: [number, number, number][];
  rings?: [number, number, number][];
  /** x, y, width, height, radius. */
  boxes?: [number, number, number, number, number][];
  /** Boxes are filled. */
  solid?: boolean;
}

const GLYPHS = {
  fit: { d: ["M3.75 4.75v10.5M16.25 4.75v10.5M6.75 10h6.5", "M8.5 8 6.5 10l2 2M11.5 8l2 2-2 2"] },
  compare: { boxes: [[2, 4, 6, 12, 1.5], [12, 4, 6, 12, 1.5]] },
  send: { d: ["M10 15.25V5.5", "M5.75 9.5 10 5.25l4.25 4.25"] },
  stop: { boxes: [[6.25, 6.25, 7.5, 7.5, 2.1]], solid: true },
  steer: { d: ["M6 15.25v-4a3.5 3.5 0 0 1 3.5-3.5h5.25", "m11.75 4.5 3.25 3.25L11.75 11"] },
  queue: { d: ["M4.5 5.75h11", "M4.5 10h11", "M4.5 14.25h5.5", "m13 12.25 2.25 2-2.25 2"] },
  plus: { d: ["M10 5v10M5 10h10"] },
  close: { d: ["m6.25 6.25 7.5 7.5M13.75 6.25l-7.5 7.5"] },
  down: { d: ["m6.75 8.4 3.25 3.2 3.25-3.2"] },
  right: { d: ["m8.4 6.75 3.2 3.25-3.2 3.25"] },
  back: { d: ["m11.75 5.5-4.5 4.5 4.5 4.5"] },
  up: { d: ["M10 15.25V4.75", "m5.75 9 4.25-4.25L14.25 9"] },
  arrowDown: { d: ["M10 4.75v10.5", "m5.75 11 4.25 4.25L14.25 11"] },
  external: { d: ["M9 4.75H6.25a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2V11", "M11.5 4.25h4.25V8.5", "m15.5 4.5-6 6"] },
  check: { d: ["m5.5 10.4 2.9 2.85L14.5 7"] },
  more: { dots: [[5.5, 10, 1.15], [10, 10, 1.15], [14.5, 10, 1.15]] },
  search: { d: ["m12.6 12.6 3.4 3.4"], rings: [[9, 9, 4.9]] },
  refresh: { d: ["M15.25 9.25a5.3 5.3 0 0 0-9.6-2.6", "M4.75 10.75a5.3 5.3 0 0 0 9.6 2.6", "M5.25 3.9v2.9h2.9M14.75 16.1v-2.9h-2.9"] },
  copy: { d: ["M12.75 7.25V6a2.25 2.25 0 0 0-2.25-2.25H6A2.25 2.25 0 0 0 3.75 6v4.5A2.25 2.25 0 0 0 6 12.75h1.25"], boxes: [[7.25, 7.25, 9, 9, 2.4]] },
  pencil: { d: ["M12.6 4.6a1.85 1.85 0 0 1 2.8 2.8l-7.7 7.7-3.45.85.85-3.45 7.5-7.9Z", "m11.4 5.9 2.7 2.7"] },
  trash: { d: ["M4.25 6h11.5", "M8 6V4.9c0-.5.4-.9.9-.9h2.2c.5 0 .9.4.9.9V6", "m5.75 6 .6 8.6a1.6 1.6 0 0 0 1.6 1.5h4.1a1.6 1.6 0 0 0 1.6-1.5l.6-8.6"] },
  archive: { d: ["M4.75 7.75v6a2.25 2.25 0 0 0 2.25 2.25h6a2.25 2.25 0 0 0 2.25-2.25v-6", "M8.5 11h3"], boxes: [[3.25, 4, 13.5, 3.75, 1.5]] },
  pin: { d: ["M7.25 3.75h5.5l-.75 4.5 2.5 2.75v1H5.5v-1L8 8.25Z", "M10 12v4.25"] },
  paperclip: { d: ["m15.25 9.6-5.1 5.15a3.3 3.3 0 0 1-4.7-4.65l5.6-5.7a2.2 2.2 0 0 1 3.15 3.1l-5.5 5.6a1.1 1.1 0 0 1-1.55-1.55l4.85-4.95"] },
  agents: { d: ["M10 7v2.25M5.75 13.25v-1a2 2 0 0 1 2-2h4.5a2 2 0 0 1 2 2v1"], rings: [[10, 5, 2]], dots: [[5.75, 15, 1.75], [14.25, 15, 1.75]] },
  folder: { d: ["M3.25 6.25A2.25 2.25 0 0 1 5.5 4h2.1c.55 0 1.05.25 1.4.65l.85 1.1h4.65a2.25 2.25 0 0 1 2.25 2.25v5.75A2.25 2.25 0 0 1 14.5 16h-9a2.25 2.25 0 0 1-2.25-2.25v-7.5Z", "M3.25 8.5h13.5"] },
  branch: { d: ["M6.5 6.6v6.8", "M13.5 8.9v.35a3.65 3.65 0 0 1-3.65 3.65H6.5"], dots: [[6.5, 5, 1.75]], rings: [[6.5, 15, 1.75], [13.5, 7.1, 1.75]] },
  home: { d: ["M3.75 9.1 9.1 4.6a1.4 1.4 0 0 1 1.8 0l5.35 4.5", "M5.5 7.9v6.1A2 2 0 0 0 7.5 16h5a2 2 0 0 0 2-2V7.9", "M8.5 16v-2.6a1.5 1.5 0 0 1 3 0V16"] },
  camera: { d: ["M4.25 6.25h2.1l1.15-1.75h5l1.15 1.75h2.1c.7 0 1.25.55 1.25 1.25v6.75c0 .7-.55 1.25-1.25 1.25H4.25c-.7 0-1.25-.55-1.25-1.25V7.5c0-.7.55-1.25 1.25-1.25Z"], rings: [[10, 10.75, 2.6]] },
  file: { d: ["M5.75 3.5h4.9c.45 0 .9.2 1.2.5l2.65 2.65c.3.3.5.75.5 1.2v6.4a2.25 2.25 0 0 1-2.25 2.25h-7a2.25 2.25 0 0 1-2.25-2.25V5.75A2.25 2.25 0 0 1 5.75 3.5Z", "M11 3.75V6.5c0 .55.45 1 1 1h2.75"] },
  gauge: { d: ["M4.05 14.25a6.75 6.75 0 1 1 11.9 0", "m10 11 2.75-3"], dots: [[10, 11.25, 1.35]] },
  terminal: { d: ["m6.5 8.1 2.1 1.9-2.1 1.9", "M10.75 12h2.75"], boxes: [[3, 4, 14, 12, 3]] },
  diff: { d: ["M6.5 4v5M4 6.5h5", "M11 13.5h5", "m14.5 4.5-9 11"] },
  alert: { d: ["M10 6.6v3.9"], rings: [[10, 10, 6.75]], dots: [[10, 13.3, 0.95]] },
  shield: { d: ["M9.4 3.2a1.6 1.6 0 0 1 1.2 0l4.2 1.6c.6.25 1 .8 1 1.45v3.1c0 3.25-2.2 6-5.8 7.45-3.6-1.45-5.8-4.2-5.8-7.45v-3.1c0-.65.4-1.2 1-1.45l4.2-1.6Z"] },
  sparkle: { d: ["M9 4.5c.45 2.9 1.6 4.05 4.5 4.5-2.9.45-4.05 1.6-4.5 4.5-.45-2.9-1.6-4.05-4.5-4.5 2.9-.45 4.05-1.6 4.5-4.5Z", "M14.75 12.75v3M13.25 14.25h3"] },
  settings: { d: ["M3.75 7h5.5M14.25 7h2M3.75 13h2M10.75 13h5.5"], rings: [[11.75, 7, 2.1], [8.25, 13, 2.1]] },
  screen: { d: ["M7.5 16.5h5"], boxes: [[3, 4, 14, 9.5, 2.4]] },
  hand: { d: ["M7 10V5.25a1.25 1.25 0 0 1 2.5 0V9M9.5 8.75V4.25a1.25 1.25 0 0 1 2.5 0V9M12 9V5.5a1.25 1.25 0 0 1 2.5 0v6.25c0 3-1.9 5-4.75 5-2.15 0-3.4-.95-4.45-2.85l-1.7-3.05a1.2 1.2 0 0 1 2.05-1.25L7 11.25"] },
} satisfies Record<string, Glyph>;

export type IconName = keyof typeof GLYPHS;

export function Icon({ name, size = 20, color }: { name: IconName; size?: number; color: string }) {
  const { d = [], dots = [], rings = [], boxes = [], solid }: Glyph = GLYPHS[name];
  const line = { stroke: color, strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round", fill: "none" } as const;
  return (
    <Svg width={size} height={size} viewBox="0 0 20 20" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {boxes.map(([x, y, width, height, rx], i) => (
        <Rect key={i} x={x} y={y} width={width} height={height} rx={rx} {...(solid ? { fill: color } : line)} />
      ))}
      {d.map((path) => (
        <Path key={path} d={path} {...line} />
      ))}
      {rings.map(([cx, cy, r], i) => (
        <Circle key={i} cx={cx} cy={cy} r={r} {...line} />
      ))}
      {dots.map(([cx, cy, r], i) => (
        <Circle key={i} cx={cx} cy={cy} r={r} fill={color} />
      ))}
    </Svg>
  );
}
