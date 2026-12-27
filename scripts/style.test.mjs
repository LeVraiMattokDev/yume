import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const repo = resolve(import.meta.dirname, "..");

/** `file:line` of every line of the tracked text files that matches. */
function linesWith(pattern, ...paths) {
  const files = execFileSync("git", ["ls-files", "-z", "--", ...paths], { cwd: repo, encoding: "utf8" }).split("\0").filter(Boolean);
  return files.flatMap((file) => {
    if (!existsSync(resolve(repo, file))) return [];
    const text = readFileSync(resolve(repo, file), "utf8");
    if (text.includes("\0")) return [];
    return text.split("\n").flatMap((line, i) => (pattern.test(line) ? [`${file}:${i + 1}`] : []));
  });
}

test("no em dash or en dash", () => {
  assert.deepEqual(linesWith(/[\u2012-\u2015]/), []);
});

test("the mobile app takes its colors from the palette", () => {
  const color = /["'](#[0-9a-f]{3,8}|rgba?\([^"']*\))["']/i;
  assert.deepEqual(linesWith(color, "apps/mobile/app", "apps/mobile/src/ui", ":!apps/mobile/src/ui/palette.ts"), []);
});
