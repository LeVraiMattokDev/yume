/** @vitest-environment happy-dom */
import type { UsagePeriod } from "@yume/protocol";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { getState, set } from "../../state/store.ts";
import { UsageScreen } from "./UsageScreen.tsx";

vi.mock("../../state/store.ts", async (original) => {
  const store = await original<typeof import("../../state/store.ts")>();
  return { ...store, loadUsageReport: (period: UsagePeriod) => store.set({ usagePeriod: period, usageReport: { ...store.getState().usageReport!, period } }) };
});

it("keeps Usage over the same thread when switching from 90 days of tokens to Limits", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const before = getState();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const choose = (id: string) => act(async () => host.querySelector<HTMLButtonElement>(`header [data-radio="${id}"]`)!.click());
  try {
    const counts = { turns: 1, inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: null };
    set({
      screen: "usage",
      activeThreadId: "review",
      usageReport: {
        period: "30d", unit: "day", starts: [0], agents: [{ providerId: "cursor", turns: 1 }], pricesAsOf: "2026-12-19",
        models: [{
          ...counts, providerId: "cursor", model: "auto", label: "Auto", source: null, complete: false,
          price: null, savedUsd: null, points: [{ slice: 0, tokens: 15, costUsd: null }],
        }],
      },
      providers: [{
        id: "cursor", label: "Cursor Agent", command: null, enabled: true, models: [], defaultModel: null,
        availability: { state: "ready" }, capabilities: { resume: true, mcp: true, interactiveApproval: true, images: true },
      }],
      usage: [{
        providerId: "cursor", label: "Cursor Agent", status: "unsupported", quota: null, refresh: "none",
        local: { last5h: counts, last7d: counts },
      }],
    });
    await act(async () => root.render(createElement(UsageScreen)));
    await choose("tokens");
    await choose("90d");
    const panel = host.querySelector<HTMLElement>('[role="dialog"]')!;
    const width = panel.style.maxWidth;
    await choose("limits");
    expect(host.querySelector("article h2")?.textContent).toBe("Cursor Agent");
    expect(getState()).toMatchObject({ screen: "usage", activeThreadId: "review", usagePeriod: "90d" });
    // Shrinking the panel puts the backdrop under the pointer for a repeat press.
    expect(panel.style.maxWidth).toBe(width);
    expect(panel.classList.contains("h-full")).toBe(true);
    await choose("tokens");
    expect(host.querySelector('[data-radio="90d"]')?.getAttribute("aria-checked")).toBe("true");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    host.remove();
    set(before);
    localStorage.removeItem("yume.usageView");
  }
});
