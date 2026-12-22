import { describe, expect, it } from "vitest";
import { prunePins, splitPinned, toggleId } from "./sidebar.ts";

const thread = (id: string, archivedAt: number | null = null) => ({ id, archivedAt });

describe("toggleId", () => {
  it("adds new ids first and removes present ones", () => {
    expect(toggleId(["a"], "b")).toEqual(["b", "a"]);
    expect(toggleId(["a", "b"], "a")).toEqual(["b"]);
  });

  it("forces one way without duplicates", () => {
    expect(toggleId(["a"], "a", true)).toEqual(["a"]);
    expect(toggleId(["a"], "b", false)).toEqual(["a"]);
  });
});

describe("splitPinned", () => {
  const threads = [thread("1"), thread("2"), thread("3"), thread("4", 10)];

  it("lists pinned threads in pin order and keeps the others in place", () => {
    const { pinned, rest } = splitPinned(threads, ["3", "1"]);
    expect(pinned.map((t) => t.id)).toEqual(["3", "1"]);
    expect(rest.map((t) => t.id)).toEqual(["2", "4"]);
  });

  it("ignores pins of missing or archived threads", () => {
    const { pinned, rest } = splitPinned(threads, ["gone", "4", "2"]);
    expect(pinned.map((t) => t.id)).toEqual(["2"]);
    expect(rest.map((t) => t.id)).toEqual(["1", "3", "4"]);
  });

  it("leaves a pinned contender in its comparison too", () => {
    const { pinned, rest } = splitPinned(threads, ["2"], (id) => id === "2");
    expect(pinned.map((t) => t.id)).toEqual(["2"]);
    expect(rest.map((t) => t.id)).toEqual(["1", "2", "3", "4"]);
  });

  it("prunes pins of deleted threads", () => {
    expect(prunePins(["a", "b", "c"], ["c", "a"])).toEqual(["a", "c"]);
  });
});
