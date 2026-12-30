import { describe, expect, it } from "vitest";
import type { GitFileChange } from "@yume/protocol";
import { fileQuery, startingFiles } from "./quick-open.ts";

describe("Quick Open", () => {
  it("accepts copied paths and line numbers without treating a drive or directory as a line", () => {
    expect(fileQuery(" ./app\\src\\shell.tsx:120:8 ")).toEqual({ query: "app/src/shell.tsx", line: 120 });
    expect(fileQuery("docs/Some notes.md#L7")).toEqual({ query: "docs/Some notes.md", line: 7 });
    expect(fileQuery("C:\\src\\app.ts")).toEqual({ query: "C:/src/app.ts" });
    for (const query of [":7", "app.ts:0", "app.ts:-1", "app.ts:9007199254740992", "file:4.txt", ""]) {
      expect(fileQuery(query)).toEqual({ query });
    }
  });

  it("keeps local changes first, removes duplicates and skips links, deletions and other projects", () => {
    const change = (path: string, status: GitFileChange["status"] = "modified"): GitFileChange =>
      ({ path, status, staged: false, additions: 1, deletions: 1 });
    const results = startingFiles({
      prefix: "app/",
      files: [change("app/src/Main.ts"), change("app/package.json"), change("app/removed", "deleted"), change("app2/other.ts")],
    }, [
      { name: "lib", kind: "dir", path: "lib" }, { name: "external", kind: "outside", path: "external" },
      { name: "README.md", kind: "file", path: "README.md" }, { name: "package.json", kind: "file", path: "package.json" },
    ]);
    expect(results.map((f) => f.path)).toEqual(["src/Main.ts", "package.json", "README.md"]);
    expect(results[0]?.name).toBe("Main.ts");
  });

  it("keeps the initial list short even in a large folder", () => {
    const files = Array.from({ length: 60 }, (_, i) => ({ kind: "file" as const, name: String(i), path: String(i) }));
    expect(startingFiles(undefined, files)).toEqual(files.slice(0, 12));
  });
});
