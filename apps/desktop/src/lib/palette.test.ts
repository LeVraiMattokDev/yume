import { describe, expect, it } from "vitest";
import { fuzzyMatcher } from "@yume/protocol";
import { moveActive, paletteMatcher, rankItems, searchTerms } from "./palette.ts";

const fuzzyScore = (query: string, text: string) => paletteMatcher(query)(text);

describe("phrase search", () => {
  it("uses straight or local quotation marks without sending them to message search", () => {
    const rows = [
      { id: "gap", label: "Un café noir au lait" },
      { id: "all", label: "Un café  au lait" },
      { id: "branch", label: "Other", keywords: ["cafe", "au lait"] },
    ];
    for (const q of ['"cafe au lait"', "« cafe au lait »", "“cafe au lait”", "„cafe au lait“"]) {
      expect(searchTerms(q)).toEqual({ term: "cafe au lait", exact: true });
      expect(rankItems(rows, q).map((item) => item.id)).toEqual(["all"]);
    }
    expect(rankItems(rows, "cafe au lait")).toHaveLength(2);
    expect(rankItems(rows, "\u0301\u0300")).toEqual([]);
    expect(fuzzyScore('"l’agent"', "L'agent de test")).not.toBeNull();
  });

  it("preserves incomplete, empty and internal quotes", () => {
    for (const term of ['"', '"top', '""', '"  "', 'print("ok")', "«x”"]) {
      expect(searchTerms(term)).toEqual({ term, exact: false });
    }
  });
});

describe("fuzzyScore", () => {
  it("reuses a search across labels and scores characters after an emoji as consecutive", () => {
    const match = fuzzyMatcher("x🌜o");
    expect(match("x-🌜o")).toEqual(match("x🌜-o"));
    expect(match("x-🌜o")).toEqual(fuzzyScore("x🌜o", "x-🌜o"));
    expect(match("x🌜")).toBeNull();
  });
  it("matches letters in order, ignoring case and accents", () => {
    expect(fuzzyScore("cafe", "Café au lait")).not.toBeNull();
    expect(fuzzyScore("stg", "Settings")).not.toBeNull();
    expect(fuzzyScore("gts", "Settings")).toBeNull();
  });

  it("ranks a prefix over a word start over a substring over scattered letters", () => {
    const prefix = fuzzyScore("set", "Settings")!;
    const word = fuzzyScore("set", "Open settings")!;
    const inside = fuzzyScore("set", "Reset")!;
    const scattered = fuzzyScore("set", "Select item")!;
    expect(prefix).toBeGreaterThan(word);
    expect(word).toBeGreaterThan(inside);
    expect(inside).toBeGreaterThan(scattered);
  });
});

describe("rankItems", () => {
  const items = [
    { id: "a", label: "New thread" },
    { id: "b", label: "Settings" },
    { id: "c", label: "Fix login bug", keywords: "yume" },
    { id: "d", label: "Usage" },
  ];

  it("keeps the given order for an empty query", () => {
    expect(rankItems(items, "  ").map((x) => x.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("finds any contender's branch without joining unrelated names", () => {
    const list = [{ id: "c", label: "Compare", keywords: ["Moon", "review/side", "test/fix"] }];
    expect(rankItems(list, "TEST/fix")).toEqual(list);
    expect(rankItems(list, "side/test")).toEqual([]);
    expect(rankItems(list, "moon")).toEqual(list);
  });

  it("puts the best match first and drops the rest", () => {
    expect(rankItems(items, "set").map((x) => x.id)).toEqual(["b"]);
    expect(rankItems(items, "us")[0]!.id).toBe("d");
  });

  it("finds a thread by its project name, below a title match", () => {
    expect(rankItems(items, "yume").map((x) => x.id)).toEqual(["c"]);
    const withTitle = [...items, { id: "e", label: "Yume icons" }];
    expect(rankItems(withTitle, "yume").map((x) => x.id)).toEqual(["e", "c"]);
  });

  it("respects the limit", () => {
    expect(rankItems(items, "e", 2)).toHaveLength(2);
  });
});

describe("moveActive", () => {
  it("wraps around and handles an empty list", () => {
    expect(moveActive(0, 3, "ArrowUp")).toBe(2);
    expect(moveActive(2, 3, "ArrowDown")).toBe(0);
    expect(moveActive(-1, 3, "ArrowDown")).toBe(0);
    expect(moveActive(1, 3, "End")).toBe(2);
    expect(moveActive(0, 0, "ArrowDown")).toBe(-1);
  });
});
