import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SKIES, STORAGE_KEY } from "./sky.ts";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(web, "index.html"), "utf8");

/** Every text file of the site, the page and its README included. */
function textFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return ["node_modules", "dist", "screenshots", "assets", "public"].includes(entry.name) ? [] : textFiles(path);
    return /\.(html|css|ts|mjs|json|md)$/.test(entry.name) ? [path] : [];
  });
}

describe("page", () => {
  it("has no em dash or en dash anywhere in the site's sources", () => {
    const offenders = textFiles(web).filter((file) => /[\u2013\u2014]/.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("gives every image an alt attribute, and a description to every screenshot", () => {
    const images = [...html.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
    expect(images.length).toBeGreaterThan(10);
    for (const img of images) {
      expect(img, img).toMatch(/\balt="/);
      if (img.includes("/shots/")) expect(img, img).toMatch(/\balt="[^"]{20,}"/);
    }
  });

  it("only points at images that exist", () => {
    const paths = new Set([...html.matchAll(/\/src\/assets\/[^\s"]+/g)].map((m) => m[0]));
    expect(paths.size).toBeGreaterThan(10);
    for (const path of paths) expect(existsSync(join(web, path)), path).toBe(true);
  });

  it("restores the remembered sky before the first paint, with the same key and skies as sky.ts", () => {
    expect(html).toContain(`localStorage.getItem("${STORAGE_KEY}")`);
    expect(html).toContain(`/^(${SKIES.map((s) => s.id).join("|")})$/`);
  });

  it("offers every sky in both pickers and in the preview", () => {
    for (const { id } of SKIES) {
      expect(html.match(new RegExp(`role="radio"[^>]*data-sky="${id}"`, "g"))?.length, id).toBe(2);
      expect(html, id).toContain(`data-sky-shot="${id}"`);
    }
  });

  it("links the latest release and the repository", () => {
    expect(html).toContain('href="https://github.com/LeVraiMattokDev/yume/releases/latest"');
    expect(html).toContain('href="https://github.com/LeVraiMattokDev/yume"');
  });
});
