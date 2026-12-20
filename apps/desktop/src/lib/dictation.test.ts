import { describe, expect, it } from "vitest";
import { concat, resample } from "./dictation.ts";

describe("dictation audio", () => {
  it("joins chunks in order", () => {
    expect([...concat([new Float32Array([1, 2]), new Float32Array([]), new Float32Array([3])])]).toEqual([1, 2, 3]);
  });

  it("downsamples 48 kHz to 16 kHz by averaging", () => {
    const input = new Float32Array([0, 0.3, 0.6, 1, 1, 1, -1, -1, -1]);
    const out = resample(input, 48_000, 16_000);
    expect(out).toHaveLength(3);
    expect(out[0]).toBeCloseTo(0.3);
    expect(out[1]).toBeCloseTo(1);
    expect(out[2]).toBeCloseTo(-1);
  });

  it("keeps the length in time for 44.1 kHz", () => {
    const second = new Float32Array(44_100).fill(0.5);
    const out = resample(second, 44_100, 16_000);
    expect(out.length).toBe(16_000);
    expect(out.every((v) => Math.abs(v - 0.5) < 1e-6)).toBe(true);
  });

  it("upsamples by interpolation, and leaves 16 kHz alone", () => {
    expect([...resample(new Float32Array([0, 1]), 8_000, 16_000)]).toEqual([0, 0.5, 1, 1]);
    const same = new Float32Array([1, 2, 3]);
    expect(resample(same, 16_000, 16_000)).toBe(same);
  });
});
