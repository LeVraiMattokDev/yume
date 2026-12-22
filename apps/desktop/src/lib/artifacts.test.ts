import { describe, expect, it } from "vitest";
import type { MessagePart } from "@yume/protocol";
import { artifactFileName, drawingUrl, fitPage, framedDocument, isArtifactWrite, languageOfArtifact } from "./artifacts.ts";

describe("artifactFileName", () => {
  const name = (title: string, kind: "html" | "svg" | "markdown" | "code", language: string | null = null) => artifactFileName({ title, kind, language });

  it("takes the extension of the kind", () => {
    expect(name("Winter at Chochin", "html")).toBe("winter-at-chochin.html");
    expect(name("Été à Paris", "svg")).toBe("ete-a-paris.svg");
    expect(name("冬", "markdown")).toBe("artifact.md");
  });

  it("follows the language of code, or the title when it is a file name", () => {
    expect(name("Price parser", "code", "TypeScript")).toBe("price-parser.ts");
    expect(name("Price parser", "code", "tsx")).toBe("price-parser.tsx");
    expect(name("Price parser", "code", "../../x")).toBe("price-parser.txt");
    expect(name("Price parser", "code")).toBe("price-parser.txt");
    expect(name("parse-price.test.ts", "code", "ts")).toBe("parse-price.test.ts");
    expect(name("../secret.ts", "code", "ts")).toBe("secret-ts.ts");
  });
});

it("colors a page and a drawing as markup", () => {
  expect(languageOfArtifact({ kind: "svg", language: null })).toBe("xml");
  expect(languageOfArtifact({ kind: "code", language: "ts" })).toBe("ts");
  expect(languageOfArtifact({ kind: "code", language: null })).toBeUndefined();
});

describe("framedDocument", () => {
  it("adds the doctype a page forgot, and only then", () => {
    expect(framedDocument("html", "<h1>Hi</h1>")).toBe("<!doctype html>\n<h1>Hi</h1>");
    for (const page of ["<!DOCTYPE html><p>", "\n <!-- made by hand -->\n<!doctype html>"]) expect(framedDocument("html", page)).toBe(page);
  });
});

it("makes an image of a drawing", () => {
  const read = (svg: string) => decodeURIComponent(drawingUrl(svg).slice("data:image/svg+xml,".length));
  const white = "<style>:root{background:#fff}</style>";
  expect(read('<svg viewBox="0 0 9 9"><path/></svg>')).toBe(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9">${white}<path/></svg>`);
  expect(read('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" aria-label="a > b"></svg>')).toBe(`<svg xmlns="http://www.w3.org/2000/svg" aria-label="a > b">${white}</svg>`);
});

describe("fitPage", () => {
  const room = { width: 410, height: 600 };

  it("shrinks a width that does not hold", () => {
    expect(fitPage("fit", room)).toEqual({ width: 410, height: 600, scale: 1 });
    expect(fitPage("phone", room)).toEqual({ width: 390, height: 600, scale: 1 });
    const tablet = fitPage("tablet", room);
    expect(tablet).toEqual({ width: 820, height: 1200, scale: 0.5 });
  });

  it("stands being hidden", () => {
    expect(fitPage("fit", { width: 0, height: 0 })).toEqual({ width: 0, height: 0, scale: 1 });
  });

  it("gives a desktop page the whole window", () => {
    expect(fitPage("desktop", { width: 1900, height: 900 })).toEqual({ width: 1900, height: 900, scale: 1 });
  });
});

it("knows the calls that make an artifact", () => {
  const tool = (name: string) => ({ kind: "tool", toolId: "1", name, title: name, status: "done" }) as unknown as MessagePart;
  expect(isArtifactWrite(tool("mcp__yume__update_artifact"))).toBe(true);
  expect(isArtifactWrite(tool("mcp__yume__read_artifact"))).toBe(false);
});
