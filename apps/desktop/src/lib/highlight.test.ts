import { describe, expect, it } from "vitest";
import { highlightCode } from "./highlight.ts";

describe("highlightCode", () => {
  it("colors a block under any name agents give to its language", () => {
    expect(highlightCode("shell", "export A=1")).toBe(highlightCode("bash", "export A=1"));
    expect(highlightCode("Vue", "<b>1</b>")).toBe(highlightCode("html", "<b>1</b>"));
    expect(highlightCode("env", "A=1")).toContain("hljs-attr");
  });

  it("leaves the rest plain", () => {
    for (const name of [undefined, "", "text", "log", "mermaid"]) expect(highlightCode(name, "a -> b"), name).toBeNull();
  });
});
