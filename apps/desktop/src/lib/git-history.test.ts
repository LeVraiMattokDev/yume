import { describe, expect, it } from "vitest";
import { findCommits } from "./git-history.ts";

describe("search in commit history", () => {
  const commits = [
    { author: "Chloé", subject: "feat: review panel", hash: "a1b2345d", timestamp: 30 },
    { author: "Joe", subject: "fix: review path", hash: "a1b2345e", timestamp: 20 },
    { author: "Chloé", subject: "", hash: "abc01234", timestamp: 10 },
  ];

  it("keeps history order, allows a full hash and combines search terms", () => {
    expect(findCommits(commits, "  ")).toBe(commits);
    expect(findCommits(commits, " A1B23   review ")).toEqual(commits.slice(0, 2));
    expect(findCommits(commits, "ChloE panel")).toEqual([commits[0]]);
    expect(findCommits(commits, "abc01234")).toEqual([commits[2]]);
    expect(findCommits(commits, "path chloe")).toEqual([]);
  });
});
