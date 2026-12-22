import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { TurnUsage } from "@yume/protocol";
import type { TurnContext } from "./types.ts";

/** What the demo agent does in a worktree: real files, and each model its own way, so that Changes and Compare have something to show. */
export interface DemoWork {
  edits: { path: string; before: string; after: string }[];
  reply: string;
  usage: TurnUsage;
}

const MOON = `const STEPS = [
  { unit: "h", ms: 3_600_000 },
  { unit: "min", ms: 60_000 },
  { unit: "s", ms: 1_000 },
];

/** "1 h 5 min", "3 min 20 s", "8 s": the two largest units, zeros left out. */
export function formatDuration(ms: number): string {
  let rest = Math.max(0, Math.round(ms / 1000) * 1000);
  const parts: string[] = [];
  for (const step of STEPS) {
    const n = Math.floor(rest / step.ms);
    rest -= n * step.ms;
    if (n) parts.push(\`\${n} \${step.unit}\`);
  }
  return parts.slice(0, 2).join(" ") || "0 s";
}
`;

const MOON_TEST = `import { expect, it } from "vitest";
import { formatDuration } from "../src/duration.ts";

it("keeps the two largest units", () => {
  expect(formatDuration(3_900_000)).toBe("1 h 5 min");
  expect(formatDuration(200_000)).toBe("3 min 20 s");
});

it("leaves zeros out", () => {
  expect(formatDuration(60_000)).toBe("1 min");
  expect(formatDuration(0)).toBe("0 s");
});
`;

const CLOUD = `export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  return s < 60 ? \`\${s} s\` : \`\${Math.floor(s / 60)} min \${s % 60} s\`;
}
`;

const STAR = `const formats = new Map<string, Intl.DurationFormat>();

/** A duration in the reader's language: "3 min, 20 sec" in English, "3 min et 20 s" in French. */
export function formatDuration(ms: number, locale = "en"): string {
  let format = formats.get(locale);
  if (!format) {
    format = new Intl.DurationFormat(locale, { style: "short" });
    formats.set(locale, format);
  }
  const s = Math.round(ms / 1000);
  return format.format({ hours: Math.floor(s / 3600), minutes: Math.floor(s / 60) % 60, seconds: s % 60 });
}
`;

const TERMINAL_THEME = `import type { ITheme } from "@xterm/xterm";

/** The terminal sits under the same sky as the rest of the app. */
export const NIGHT: ITheme = {
  background: "#10285c",
  foreground: "#dbe6ff",
  cursor: "#f5c25a",
  selectionBackground: "#2f5fb355",
};
`;

const TERMINAL_CSS = `
/* Terminal: inner padding over the night sky */
.yume-term {
  padding-inline: 0.75rem;
}
`;

/** Null outside a worktree: the demo never writes in the project folder. */
export function demoWork(ctx: TurnContext): DemoWork | null {
  if (!statSync(join(ctx.cwd, ".git"), { throwIfNoEntry: false })?.isFile()) return null;
  const read = (path: string) => {
    const file = join(ctx.cwd, path);
    return statSync(file, { throwIfNoEntry: false }) ? readFileSync(file, "utf8") : "";
  };
  const write = (path: string, after: string) => ({ path, before: read(path), after });
  const append = (path: string, text: string) => write(path, read(path) + text);

  if (ctx.sessionId) {
    const line = ctx.prompt.trim().split("\n")[0]!.slice(0, 100);
    return {
      edits: [append("NOTES.md", `- ${line}\n`)],
      reply: `Noted in \`NOTES.md\`: "${line}".`,
      usage: { inputTokens: 4_120, outputTokens: 210, costUsd: 0.02 },
    };
  }
  if (/xterm/i.test(ctx.prompt)) {
    return {
      edits: [write("apps/desktop/src/lib/terminal-theme.ts", TERMINAL_THEME), append("apps/desktop/src/app.css", TERMINAL_CSS)],
      reply: [
        "The terminal has its own night palette, in `terminal-theme.ts`:",
        "",
        "- the background is the **ink blue** of the code blocks",
        "- the cursor takes the warm yellow of the moon",
        "- a little padding keeps the prompt off the edge",
        "",
        "Next, I would open it in the thread's folder. Shall I go on?",
      ].join("\n"),
      usage: { inputTokens: 9_720, outputTokens: 640, costUsd: 0.04 },
    };
  }
  if (ctx.model === "cloud") {
    return {
      edits: [write("src/duration.ts", CLOUD)],
      reply: "Done: `formatDuration(ms)` in `src/duration.ts`, four lines.\n\nIt stops at minutes, so 90 minutes reads `90 min 0 s`. Tell me if you need hours.",
      usage: { inputTokens: 6_340, outputTokens: 280, costUsd: 0.01 },
    };
  }
  if (ctx.model === "star") {
    return {
      edits: [write("src/duration.ts", STAR), append("README.md", "\nDurations are written in the reader's language (`Intl.DurationFormat`, Node 23 or later).\n")],
      reply:
        "`formatDuration(ms, locale)` now relies on **`Intl.DurationFormat`**: every language is covered without a table of our own.\n\n- Formats are cached per language\n- The README says what it needs\n\nIt requires **Node 23**: older versions do not have `Intl.DurationFormat`.",
      usage: { inputTokens: 14_800, outputTokens: 1_460, costUsd: 0.09 },
    };
  }
  const tested = ctx.effort !== "low";
  return {
    edits: [write("src/duration.ts", MOON), ...(tested ? [write("test/duration.test.ts", MOON_TEST)] : []), append("README.md", "\nDurations keep their two largest units: `1 h 5 min`.\n")],
    reply: [
      "Added `formatDuration` in `src/duration.ts`.",
      "",
      "1. It keeps the **two largest units**: `1 h 5 min`, `3 min 20 s`",
      "2. Zeros are left out, and nothing at all reads `0 s`",
      tested ? "3. `test/duration.test.ts` covers both rules, all green" : "3. No tests at this effort: ask me if you want them",
      "",
      "Nothing uses it yet, so it is safe to merge on its own.",
    ].join("\n"),
    usage: { inputTokens: tested ? 21_600 : 11_900, outputTokens: tested ? 2_340 : 1_020, costUsd: tested ? 0.14 : 0.07 },
  };
}

export function applyEdit(cwd: string, edit: DemoWork["edits"][number]) {
  const file = join(cwd, edit.path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, edit.after);
}
