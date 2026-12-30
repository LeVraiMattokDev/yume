import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentColors, PALETTES, SKIES } from "../src/ui/palette.ts";

const css = readFileSync(join(import.meta.dirname, "../../../packages/ui/src/tokens.css"), "utf8");
/** `--color-sky-zenith: #1d4a9f` of a block, as `skyZenith`. */
const colorsOf = (block: string) =>
  Object.fromEntries([...block.matchAll(/--color-([\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map(([, name, color]) => [name!.replace(/-(\w)/g, (_, c: string) => c.toUpperCase()), color!.toLowerCase()]));

const base = colorsOf(/@theme[^{]*\{([\s\S]*?)\n\}/.exec(css)![1]!);

describe("the palettes", () => {
  it.each(SKIES)("are those of the desktop app: %s", (sky) => {
    const own = [...css.matchAll(new RegExp(`\\[data-theme="${sky}"\\][^{]*\\{([^}]*)\\}`, "g"))].map((m) => m[1]!).join("\n");
    const desktop: Record<string, string> = { ...base, ...colorsOf(own) };
    for (const [name, color] of Object.entries(PALETTES[sky])) expect(color, name).toBe(desktop[name]);
  });

  it("draw the agents in the colors of the desktop charts", () => {
    const [light, dusk] = [...css.matchAll(/(?:\s*--agent-[\w-]+:\s*#[0-9a-f]{6};)+/g)].map(([block]) =>
      Object.fromEntries([...block.matchAll(/--agent-([\w-]+):\s*(#[0-9a-f]{6})/g)].map(([, id, color]) => [id!, color!])),
    );
    for (const sky of SKIES) expect(agentColors(sky), sky).toEqual(sky === "dusk" ? dusk : light);
  });
});
