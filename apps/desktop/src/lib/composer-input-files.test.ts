import { afterEach, describe, expect, it, vi } from "vitest";
import type { FileEntry } from "@yume/protocol";
import { completionKey, mentionFiles, mentionLookup } from "./composer-input-files.ts";

const file = (path: string): FileEntry => ({ path, name: path.split("/").at(-1)!, kind: "file" });

function listing() {
  let resolve!: (entries: FileEntry[]) => void;
  const promise = new Promise<FileEntry[]>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("file mention lookups", () => {
  afterEach(() => vi.useRealTimers());

  it("does not keep results from a retired lookup, even for an identical query", async () => {
    const first = listing();
    const second = listing();
    const old = mentionLookup(() => first.promise);
    const current = mentionLookup(() => second.promise);
    const notify = vi.fn();
    const close = old.subscribe(notify);
    close();
    current.subscribe(notify);
    second.resolve([file("new/app.ts")]);
    await vi.waitFor(() => expect(current.read()).toEqual([file("new/app.ts")]));
    first.resolve([file("old/app.ts")]);
    await first.promise;
    await Promise.resolve();
    expect(old.read()).toBeUndefined();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(current.read()).toEqual([file("new/app.ts")]);
  });

  it("cancels the whole-project search while typing and counts the delay as pending", async () => {
    vi.useFakeTimers();
    const load = vi.fn(async () => [file("src/app.ts")]);
    const earlier = mentionLookup(load, 80);
    const close = earlier.subscribe(vi.fn());
    await vi.advanceTimersByTimeAsync(70);
    close();
    const latest = mentionLookup(load, 80);
    latest.subscribe(vi.fn());
    await vi.advanceTimersByTimeAsync(79);
    expect(latest.read()).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(load).toHaveBeenCalledTimes(1);
    expect(latest.read()).toEqual([file("src/app.ts")]);
  });

  it("shares a single folder listing on resubscribe and treats a failed lookup as settled", async () => {
    const load = vi.fn(async () => { throw new Error("unavailable"); });
    const folder = mentionLookup(load);
    folder.subscribe(vi.fn())();
    folder.subscribe(vi.fn());
    await vi.waitFor(() => expect(folder.read()).toEqual([]));
    expect(load).toHaveBeenCalledTimes(1);
    expect(mentionLookup(null).read()).toEqual([]);
  });

  it("keeps local matches first, hides duplicates and waits for both sources", () => {
    const local = [file("app.ts"), file("ignore.md")];
    const nested = [file("app.ts"), file("src/app.ts")];
    expect(mentionFiles(local, undefined, "app")).toEqual({ entries: [file("app.ts")], pending: true });
    expect(mentionFiles(undefined, nested, "app")).toEqual({ entries: nested, pending: true });
    expect(mentionFiles(local, nested, "app")).toEqual({ entries: nested, pending: false });
    expect(mentionFiles([], [], "app")).toEqual({ entries: [], pending: false });
  });
});

describe("composer completion keys", () => {
  const enter = { key: "Enter", shiftKey: false, altKey: false, ctrlKey: false, metaKey: false };
  const tab = { ...enter, key: "Tab" };

  it("blocks an unintentional send during a search and lets an empty result through", () => {
    expect(completionKey(enter, false, true)).toBe("wait");
    expect(completionKey(enter, false, false)).toBeNull();
    expect(completionKey(enter, true, true)).toBe("pick");
    expect(completionKey({ ...enter, shiftKey: true }, true, true)).toBeNull();
  });

  it("accepts plain Tab only and keeps focus traversal available", () => {
    expect(completionKey(tab, true, false)).toBe("pick");
    expect(completionKey(tab, false, true)).toBeNull();
    for (const modifier of ["shiftKey", "altKey", "ctrlKey", "metaKey"]) {
      expect(completionKey({ ...tab, [modifier]: true }, true, false)).toBeNull();
    }
  });
});
