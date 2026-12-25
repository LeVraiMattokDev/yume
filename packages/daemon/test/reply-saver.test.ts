import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReplySaver } from "../src/reply-saver.ts";

describe("ReplySaver", () => {
  let saves: number[];
  /** Milliseconds one save takes. */
  let cost: number;
  let saver: ReplySaver;

  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000, toFake: ["Date", "setTimeout", "clearTimeout"] });
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    saves = [];
    cost = 0;
    saver = new ReplySaver(() => {
      saves.push(Date.now() - 1_000_000);
      clock += cost;
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("saves the words twice a second, the last ones included, and a call at once", () => {
    saver.save(false);
    vi.advanceTimersByTime(100);
    saver.save(false);
    saver.save(false);
    vi.advanceTimersByTime(2000);
    expect(saves).toEqual([0, 500]);
    saver.save(true);
    saver.save(true);
    expect(saves).toEqual([0, 500, 2100, 2100]);
  });

  it("saves a heavy reply less often, but no later than 15 seconds", () => {
    cost = 20;
    saver.save(true);
    vi.advanceTimersByTime(1000);
    saver.save(true);
    saver.save(true);
    vi.advanceTimersByTime(4999);
    expect(saves).toEqual([0]);
    cost = 400;
    vi.advanceTimersByTime(1);
    saver.save(true);
    vi.advanceTimersByTime(15_000);
    expect(saves).toEqual([0, 6000, 21_000]);
  });

  it("leaves an error of the database to the turn", () => {
    let full = false;
    saver = new ReplySaver(() => {
      if (full) throw new Error("disk full");
    });
    saver.save(false);
    saver.save(false);
    full = true;
    expect(() => vi.advanceTimersByTime(500)).not.toThrow();
    expect(() => saver.save(false)).toThrow("disk full");
  });

  it("saves nothing more once stopped", () => {
    saver.save(false);
    saver.save(false);
    saver.stop();
    vi.advanceTimersByTime(20_000);
    expect(saves).toEqual([0]);
  });
});
