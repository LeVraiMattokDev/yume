import { describe, expect, it } from "vitest";
import { fileIn } from "./paths.ts";

describe("fileIn", () => {
  it("finds the file of a link, however the agent writes it", () => {
    const cwd = "C:\\work\\toy";
    for (const href of ["src/a.ts", "./src/a.ts", "src/a.ts:12", "src/a.ts:12:3", "src/a.ts#L12-L20", "C:/work/toy/src/a.ts", "c:\\work\\toy\\src\\a.ts:4", "file:///C:/work/toy/src/a.ts", "/C:/work/toy/src/a.ts"]) {
      expect(fileIn(href, cwd)?.path, href).toBe("src/a.ts");
    }
    expect(fileIn("/home/me/toy/my%20notes.md", "/home/me/toy/")).toEqual({ path: "my notes.md" });
    expect(fileIn("100%.md", cwd)).toEqual({ path: "100%.md" });
  });

  it("keeps the line it names", () => {
    for (const href of ["a.ts:12", "a.ts:12:3", "a.ts#L12", "a.ts#L12-L20", "a.ts#12", "C:\\work\\toy\\a.ts:12"]) {
      expect(fileIn(href, "C:\\work\\toy"), href).toEqual({ path: "a.ts", line: 12 });
    }
  });

  it("distinguishes URL escapes in filenames from actual location suffixes", () => {
    const cwd = "/home/me/toy";
    expect(fileIn("src/name%23L80", cwd)).toEqual({ path: "src/name#L80" });
    expect(fileIn("src/name%3A80:7", cwd)).toEqual({ path: "src/name:80", line: 7 });
    expect(fileIn("lib%5Cfile.ts#L11", cwd)).toEqual({ path: "lib\\file.ts", line: 11 });
    expect(fileIn("./src//./file.ts:2:5", cwd)).toEqual({ path: "src/file.ts", line: 2 });
  });

  it("handles local file URLs and Markdown anchors without inventing a folder", () => {
    const cwd = "/home/me/toy";
    expect(fileIn("README.md#install", cwd)).toEqual({ path: "README.md" });
    expect(fileIn("README.md#part:3", cwd)).toEqual({ path: "README.md" });
    expect(fileIn("file://localhost/home/me/toy/live.ts#L4", cwd)).toEqual({ path: "live.ts", line: 4 });
    expect(fileIn("file://other/live.ts:9", cwd)).toBeNull();
    expect(fileIn("src/file.ts:999999999999999999999999999", cwd)?.line).toBeUndefined();
    for (const href of ["./", ".", "%00", "./%2e%2e/outside.ts", "src/%2e%2e%5Coutside.ts"]) {
      expect(fileIn(href, cwd), href).toBeNull();
    }
  });

  it("leaves the web and the rest of the disk", () => {
    for (const href of ["", "https://example.com/a.ts", "mailto:me@example.com", "javascript:void", "#usage", "../secret.txt", "/etc/hosts", "/home/me/toy-2/a.ts", "C:/work/a.ts", "src/"]) {
      expect(fileIn(href, "/home/me/toy"), href).toBeNull();
    }
  });
});
