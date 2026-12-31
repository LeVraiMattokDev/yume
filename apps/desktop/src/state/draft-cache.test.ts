import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DraftCache } from "./draft-cache.ts";

const proof = { text: "original", requestId: "a".repeat(32), length: 8, hadFiles: false };

describe("drafts shared by two windows", () => {
  const data = new Map<string, string>();
  beforeEach(() => {
    data.clear();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([undefined, "original", { ...proof, requestId: "b".repeat(32) }])("leaves a later edit or receipt intact after an automatic update %j", (result) => {
    const sending = new DraftCache("shared");
    const writing = new DraftCache("shared");
    sending.load();
    writing.load();
    expect(sending.save([["thread", proof]])).toBe(true);
    writing.edit("thread");
    expect(writing.save([["thread", "newer"], ["other", "untouched"]])).toBe(true);
    expect(sending.save([["thread", result]])).toBe(false);
    expect(new DraftCache("shared").load()).toEqual([["thread", "newer"], ["other", "untouched"]]);
    sending.edit("thread");
    expect(sending.save([["thread", "a deliberate edit"]])).toBe(true);
    expect(new DraftCache("shared").load()).toEqual([["thread", "a deliberate edit"], ["other", "untouched"]]);
  });

  it("compares the receipt even when the words match, including after reload", () => {
    const first = new DraftCache("shared");
    first.save([["thread", proof]]);
    const another = new DraftCache("shared");
    another.load();
    another.save([["thread", { ...proof, requestId: "b".repeat(32) }]]);
    expect(first.save([["thread", undefined]])).toBe(false);
    expect(another.save([["thread", undefined]])).toBe(true);
    expect(new DraftCache("shared").load()).toEqual([]);
  });

  it("retries a failed first prompt move without overriding edits from another window", () => {
    const first = new DraftCache("shared");
    first.save([["home", "previous"], ["other", "old"]]);
    vi.spyOn(localStorage, "setItem").mockImplementationOnce(() => { throw new Error("quota"); });
    expect(first.save([["home", undefined], ["thread", proof], ["other", "new"]])).toBe(false);
    const second = new DraftCache("shared");
    second.load();
    second.save([["other", "elsewhere"]]);
    expect(first.save([["thread", "unsent"]])).toBe(true);
    expect(new DraftCache("shared").load()).toEqual([["other", "elsewhere"], ["thread", "unsent"]]);
  });

  it("can replace a malformed value but never overwrites the store if a read fails", () => {
    data.set("shared", "{");
    const first = new DraftCache("shared");
    expect(first.load()).toEqual([]);
    expect(first.save([["thread", "repaired"]])).toBe(true);
    vi.spyOn(localStorage, "getItem").mockImplementation(() => { throw new Error("unavailable"); });
    expect(first.save([["thread", "new"]])).toBe(false);
    expect(data.get("shared")).toEqual('{"thread":"repaired"}');
  });

  it("does not revive a draft another window cleared or treat a failed write as durable", () => {
    const first = new DraftCache("shared");
    first.save([["thread", "old"]]);
    const second = new DraftCache("shared");
    second.load();
    second.save([["thread", undefined]]);
    expect(first.save([["thread", proof]])).toBe(false);
    expect(new DraftCache("shared").load()).toEqual([]);
    vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("quota"); });
    expect(second.save([["thread", "unwritten"]])).toBe(false);
    expect(new DraftCache(null).save([["thread", proof]])).toBe(false);
  });
});
