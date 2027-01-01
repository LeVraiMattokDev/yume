/** @vitest-environment happy-dom */
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { queuedReadWanted, useLive } from "./use-live.ts";

describe("queuedReadWanted", () => {
  it("starts a queued read only while the window is still allowed to ask", () => {
    expect(queuedReadWanted(true, true)).toBe(true);
    expect(queuedReadWanted(false, true)).toBe(false);
    expect(queuedReadWanted(true, false)).toBe(false);
    expect(queuedReadWanted(false, false)).toBe(false);
  });
});

describe("useLive", () => {
  let root: Root | undefined;
  let host: HTMLDivElement | undefined;
  afterEach(() => {
    root?.unmount();
    host?.remove();
    root = undefined;
    host = undefined;
  });

  it("does not start a queued read after the window is hidden, until it is shown again", async () => {
    let resolveFirst: (value: string) => void = () => {};
    const first = new Promise<string>((resolve) => {
      resolveFirst = resolve;
    });
    let calls = 0;
    const load = () => {
      calls += 1;
      return calls === 1 ? first : Promise.resolve(`n${calls}`);
    };
    let setTick: (n: number) => void = () => {};
    let setEnabled: (on: boolean) => void = () => {};
    function Probe() {
      const [tick, set] = useState(0);
      const [enabled, setOn] = useState(true);
      setTick = set;
      setEnabled = setOn;
      useLive("scope", tick, load, enabled);
      return null;
    }
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(createElement(Probe));
    });
    expect(calls).toBe(1);
    await act(async () => {
      setTick(1);
    });
    expect(calls).toBe(1);
    await act(async () => {
      setEnabled(false);
    });
    await act(async () => {
      resolveFirst("one");
      await first;
    });
    expect(calls).toBe(1);
    await act(async () => {
      setEnabled(true);
    });
    expect(calls).toBe(2);
  });
});
