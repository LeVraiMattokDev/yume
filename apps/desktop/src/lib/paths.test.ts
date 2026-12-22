import { describe, expect, it } from "vitest";
import { fileIn } from "./paths.ts";

describe("fileIn", () => {
  it("finds the file of a link, however the agent writes it", () => {
    const cwd = "C:\\work\\toy";
    for (const href of ["src/a.ts", "./src/a.ts", "src/a.ts:12", "src/a.ts:12:3", "src/a.ts#L12-L20", "C:/work/toy/src/a.ts", "c:\\work\\toy\\src\\a.ts:4", "file:///C:/work/toy/src/a.ts", "/C:/work/toy/src/a.ts"]) {
      expect(fileIn(href, cwd), href).toBe("src/a.ts");
    }
    expect(fileIn("/home/me/toy/my%20notes.md", "/home/me/toy/")).toBe("my notes.md");
    expect(fileIn("a.ts:12", cwd)).toBe("a.ts");
    expect(fileIn("100%.md", cwd)).toBe("100%.md");
  });

  it("leaves the web and the rest of the disk", () => {
    for (const href of ["", "https://example.com/a.ts", "mailto:me@example.com", "javascript:void", "#usage", "../secret.txt", "/etc/hosts", "/home/me/toy-2/a.ts", "C:/work/a.ts", "src/"]) {
      expect(fileIn(href, "/home/me/toy"), href).toBeNull();
    }
  });
});
