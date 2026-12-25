import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cover } from "./back.ts";

/** The history of a browser: a step back says so a moment later. */
let entries: unknown[];
let at: number;
let listener: () => void;
const go = vi.fn((by: number) => {
  setTimeout(() => {
    at += by;
    listener();
  }, 5);
});
const history = {
  get state() {
    return entries[at];
  },
  pushState: (state: unknown) => void entries.splice(++at, Infinity, state),
  go,
};
/** The gesture of the user, and what it leads to. */
const back = () => {
  go(-1);
  vi.runAllTimers();
};

/** Opens `name` until it closes, by the gesture or by the function returned. */
let open: string[];
const layer = (name: string) => {
  const uncover = cover(() => close());
  const close = () => {
    open.splice(open.indexOf(name), 1);
    uncover();
  };
  open.push(name);
  return close;
};

beforeEach(() => {
  vi.useFakeTimers();
  entries = [null];
  at = 0;
  open = [];
  go.mockClear();
  vi.stubGlobal("window", { history, addEventListener: (_: string, fn: () => void) => (listener = fn) });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("closes what came in front last, one at a time", () => {
  layer("thread");
  vi.runAllTimers();
  layer("settings");
  vi.runAllTimers();
  back();
  expect(open).toEqual(["thread"]);
  back();
  expect(open).toEqual([]);
  expect(at).toBe(0);
});

it("forgets what was closed by its own button", () => {
  layer("thread");
  const close = layer("settings");
  vi.runAllTimers();
  close();
  vi.runAllTimers();
  expect(at).toBe(1);
  back();
  expect(open).toEqual([]);
});

it("hands the place of what closes to what opens with it", () => {
  const close = layer("search");
  vi.runAllTimers();
  close();
  layer("thread");
  vi.runAllTimers();
  expect(go).not.toHaveBeenCalled();
  back();
  expect(open).toEqual([]);
});

it("keeps what opens while it steps back", () => {
  const close = layer("search");
  vi.runAllTimers();
  close();
  vi.advanceTimersByTime(2);
  layer("settings");
  vi.runAllTimers();
  expect(open).toEqual(["settings"]);
  back();
  expect(open).toEqual([]);
});

it("asks again when a form did not close", () => {
  const ask = vi.fn();
  const uncover = cover(ask);
  vi.runAllTimers();
  back();
  back();
  expect(ask).toHaveBeenCalledTimes(2);
  uncover();
  vi.runAllTimers();
  expect(at).toBe(0);
});
