import { describe, expect, it } from "vitest";
import { StreamRate } from "./stream-rate.ts";

describe("stream rate", () => {
  it("waits for a timed stream and excludes the initial burst", () => {
    const rate = new StreamRate();
    expect(rate.read(0)).toBeNull();
    rate.add("a".repeat(500), 0);
    rate.add("abcd", 50);
    expect(rate.read(500)).toBeNull();
    rate.add("abcd", 500);
    expect(rate.read(500)).toBe(4);
  });

  it("smooths uneven chunks and expires old bursts", () => {
    const rate = new StreamRate();
    rate.add("start", 0);
    rate.add("x".repeat(40), 500);
    rate.add("abcd", 1000);
    expect(rate.read(1000)).toBe(11);
    rate.add("abcd", 2000);
    expect(rate.read(2000)).toBe(6);
    rate.add("abcd", 3000);
    expect(rate.read(3000)).toBe(1);
  });

  it("hides stale samples and starts fresh after a pause or tool", () => {
    const rate = new StreamRate();
    rate.add("first", 0);
    rate.add("next", 500);
    expect(rate.read(2500)).toBeNull();
    rate.add("restart", 3000);
    expect(rate.read(3000)).toBeNull();
    rate.add("more", 3500);
    rate.reset();
    expect(rate.read(3500)).toBeNull();
  });
});
