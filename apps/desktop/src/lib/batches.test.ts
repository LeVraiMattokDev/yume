import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inBatches } from "./batches.ts";

describe("inBatches", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("hands over the first item at once, then what comes during the rest together", () => {
    const seen: string[] = [];
    const { add } = inBatches<string>((items) => {
      seen.push(items.join(""));
      return 100;
    });
    add("a");
    add("b");
    vi.advanceTimersByTime(60);
    add("c");
    expect(seen).toEqual(["a"]);
    vi.advanceTimersByTime(40);
    expect(seen).toEqual(["a", "bc"]);
    vi.advanceTimersByTime(300);
    add("d");
    expect(seen).toEqual(["a", "bc", "d"]);
  });

  it("waits for nothing when there is no rest", () => {
    const handOver = vi.fn(() => 0);
    const { add } = inBatches<string>(handOver);
    add("a");
    add("b");
    expect(handOver).toHaveBeenCalledTimes(2);
  });

  it("hands over what waits when asked, once", () => {
    const seen: string[] = [];
    const { add, flush } = inBatches<string>((items) => {
      seen.push(items.join(""));
      return 100;
    });
    add("a");
    add("b");
    flush();
    flush();
    vi.advanceTimersByTime(300);
    expect(seen).toEqual(["a", "b"]);
  });
});
