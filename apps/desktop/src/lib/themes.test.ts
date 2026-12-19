/// <reference types="node" />
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { skyImage, THEMES, themeBackground, themeInfo } from "./themes.ts";

/** Width and height read from a JPEG's start of frame. */
function jpegSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1]!;
    const length = bytes.readUInt16BE(at + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    }
    at += 2 + length;
  }
  return null;
}

describe("painted skies", () => {
  it("serves every theme's painting from the public folder, which the build copies as is", () => {
    for (const { id } of THEMES) {
      expect(skyImage(id)).toBe(`/skies/${id}.jpg`);
      const bytes = readFileSync(new URL(`../../public/skies/${id}.jpg`, import.meta.url));
      expect(jpegSize(bytes), id).toEqual({ width: 1280, height: 720 });
    }
  });

  it("has a color for the window while a painting loads, and one to shade the sidebar", () => {
    for (const { id } of THEMES) {
      expect(themeBackground(id)).toMatch(/^#[0-9a-f]{6}$/);
      expect(themeInfo(id).shade).toMatch(/^#[0-9a-f]{6}$/);
    }
  });
});
