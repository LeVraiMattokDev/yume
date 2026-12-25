import { describe, expect, it, vi } from "vitest";
import { concat, downloading, downloadModel, Recorder, resample } from "./dictation.ts";

const { invoke, listen } = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));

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

describe("Recorder", () => {
  it("closes a microphone that opens after the recording was dropped", async () => {
    const track = { stop: vi.fn() };
    let open = (_: unknown) => {};
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: () => new Promise((resolve) => (open = resolve)) } });
    const recorder = new Recorder();
    const started = recorder.start();
    await recorder.cancel();
    open({ getTracks: () => [track] });
    await started;
    expect(track.stop).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });
});

describe("dictation models", () => {
  it("follows a download already under way instead of asking for a second one", async () => {
    let finish = () => {};
    invoke.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    const first = downloadModel("base", () => {});
    await vi.waitFor(() => expect(downloading("base")).toBe(true));
    const again = downloadModel("base", () => {});
    await vi.waitFor(() => expect(listen).toHaveBeenCalledTimes(2));
    finish();
    await Promise.all([first, again]);
    expect(invoke).toHaveBeenCalledOnce();
    expect(downloading("base")).toBe(false);
  });
});
