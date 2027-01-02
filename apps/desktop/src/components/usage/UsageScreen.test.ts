/** @vitest-environment happy-dom */
import type { UsagePeriod, UsageReport } from "@yume/protocol";
import { act, createElement } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { formatUsd } from "../../lib/format.ts";
import { summarize } from "../../lib/usage.ts";
import { getState, set } from "../../state/store.ts";
import * as marks from "../AgentMark.tsx";
import { Breakdown } from "./Breakdown.tsx";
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

it("renders a named row per limit and keeps reset times independent of pace", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const before = getState();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    const now = Date.now();
    const counts = { turns: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: null };
    set({
      providers: [{
        id: "codex", label: "Codex", command: null, enabled: true, models: [], defaultModel: null,
        availability: { state: "ready" }, capabilities: { resume: true, mcp: true, interactiveApproval: true, images: true },
      }],
      usage: [{
        providerId: "codex", label: "Codex", status: "ok", refresh: "free", local: { last5h: counts, last7d: counts },
        quota: {
          plan: "Plus", checkedAt: now,
          groups: [{ name: "Models", windows: [
            { kind: "5h", usedFraction: 0.25, resetsAt: now + 3600000 },
            { kind: "other", usedFraction: 0.9, resetsAt: now + 7200000 },
            { kind: "week", usedFraction: 0.5, resetsAt: null },
            { kind: "day", usedFraction: 1, resetsAt: now - 3600000 },
          ] }],
        },
      }],
    });
    await act(async () => root.render(createElement(UsageScreen)));
    await act(async () => host.querySelector<HTMLButtonElement>('[data-radio="limits"]')!.click());
    const rows = [...host.querySelectorAll("[data-limit]")];
    expect(rows).toHaveLength(4);
    const meter = rows[0]!.querySelector('[role="meter"]')!;
    expect(rows[0]!.firstElementChild?.textContent).toBe("Codex · 5 hours");
    expect(rows[2]!.firstElementChild?.textContent).toBe("Codex · Week");
    expect(meter.getAttribute("aria-label")).toBe("Codex, Models, 5 hours");
    expect(meter.getAttribute("aria-valuenow")).toBe("75");
    expect(rows[0]!.querySelector("strong")?.textContent).toBe("75% left");
    expect(rows[1]!.querySelector("time")?.dateTime).toBe(new Date(now + 7200000).toISOString());
    expect(rows[2]!.querySelector("time")).toBeNull();
    expect(rows[3]!.querySelector('[role="meter"]')).toBeNull();
    expect(rows[3]!.querySelector("time")).not.toBeNull();

    // Changing the value, reset time and order keeps the same limit mounted.
    const usage = getState().usage![0]!;
    const quota = usage.quota!;
    const group = quota.groups[0]!;
    const windows = [group.windows[1]!, { ...group.windows[0]!, usedFraction: 0.45, resetsAt: null }];
    await act(async () => set({ usage: [{ ...usage, quota: { ...quota, groups: [{ ...group, windows }] } }] }));
    const refreshed = host.querySelectorAll("[data-limit]");
    expect(refreshed[0]).toBe(rows[1]);
    expect(refreshed[1]).toBe(rows[0]);
    expect(refreshed[1]!.querySelector("time")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    host.remove();
    set(before);
    localStorage.removeItem("yume.usageView");
  }
});

it.each(["cost", "tokens"])("opens only the clicked model in %s and releases Usage on dismissal", async (metric) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const before = getState();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const escape = () => act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });
  try {
    const model = (id: string, label: string, inputTokens: number, costUsd: number) => ({
      providerId: "cursor", model: id, label, turns: 1, inputTokens, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
      costUsd, source: null, complete: true, price: null, savedUsd: null, points: [{ slice: 0, tokens: inputTokens, costUsd }],
    });
    const astra = model("astra", "GPT-6.3 Astra", 123, 9);
    const grok = model("grok", "Grok", 456, 2);
    set({
      screen: "usage",
      usageReport: {
        period: "30d", unit: "day", starts: [0], agents: [{ providerId: "cursor", turns: 2 }], pricesAsOf: "2026-12-19",
        models: [grok, astra],
      },
    });
    await act(async () => root.render(createElement(UsageScreen)));
    await act(async () => host.querySelector<HTMLButtonElement>(`header [data-radio="${metric}"]`)!.click());
    const rows = host.querySelectorAll<HTMLButtonElement>("tbody button");
    const expected = metric === "cost" ? [astra, grok] : [grok, astra];
    for (const [index, dismiss] of ["close", "outside", "escape"].entries()) {
      const trigger = rows[index % 2]!;
      const selected = expected[index % 2]!;
      expect(trigger.title).toBe(selected.model);
      // Include the numeric cells in the row target, without stretching a button over other controls.
      const target = dismiss === "outside" ? trigger.closest("tr")!.querySelector<HTMLElement>("td:last-child")! : trigger;
      await act(async () => target.click());
      const detail = document.querySelector<HTMLElement>(`[role="dialog"][aria-label="${selected.label}"]`);
      if (!detail) throw new Error(`Missing usage dialog for ${selected.label}`);
      expect(detail.textContent).toContain(formatUsd(selected.costUsd));
      expect(detail.contains(document.activeElement)).toBe(true);
      expect(detail.querySelector("tbody td")?.textContent).toBe(String(selected.inputTokens));
      const chart = detail.querySelector<HTMLElement>('[role="slider"]')!;
      expect(chart.getAttribute("aria-label")).toContain(selected.label);
      await act(async () => {
        chart.focus();
        chart.click();
      });
      expect(document.activeElement).toBe(chart);
      expect(detail.isConnected).toBe(true);
      if (dismiss === "escape") await escape();
      else if (dismiss === "outside") {
        await act(async () => {
          detail.parentElement!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
        });
      } else await act(async () => detail.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(detail.isConnected).toBe(false);
      expect(document.querySelectorAll('[role="dialog"][aria-modal="true"]')).toHaveLength(1);
      expect(host.querySelector('tbody button[aria-expanded="true"]')).toBeNull();
      expect(document.activeElement).toBe(trigger);
      expect(getState().screen).toBe("usage");
      const agents = host.querySelector<HTMLButtonElement>('header button[aria-haspopup="dialog"]')!;
      await act(async () => agents.click());
      expect(document.querySelector('[role="listbox"]')).toBeTruthy();
      await escape();
      expect(agents.getAttribute("aria-expanded")).toBe("false");
      expect(getState().screen).toBe("usage");
    }
    await escape();
    expect(getState().screen).toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    host.remove();
    set(before);
    localStorage.removeItem("yume.usageView");
  }
});

it("ignores clicks from a portal owned by a row without blocking document listeners", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const outside = document.body.appendChild(document.createElement("div"));
  // The details portal is a sibling of the row. Exercise a portal nested inside the row too.
  const mark = vi.spyOn(marks, "AgentMark").mockImplementation(() => createPortal(createElement("button"), outside));
  const listener = vi.fn();
  document.addEventListener("click", listener);
  try {
    const report: UsageReport = {
      period: "30d", unit: "day", starts: [0], agents: [{ providerId: "codex", turns: 1 }], pricesAsOf: "2026-12-19",
      models: [{
        providerId: "codex", model: "astra", label: "Astra", turns: 1, inputTokens: 10, outputTokens: 0, cacheReadTokens: 0,
        cacheWriteTokens: 0, costUsd: null, source: null, complete: false, price: null, savedUsd: null,
        points: [{ slice: 0, tokens: 10, costUsd: null }],
      }],
    };
    await act(async () => root.render(createElement(Breakdown, {
      report, summary: summarize(report, []), metric: "cost", agentName: (id) => id,
    })));
    const button = outside.querySelector("button")!;
    button.focus();
    await act(async () => button.click());
    expect(listener).toHaveBeenCalledOnce();
    expect(host.querySelector("tbody button")?.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(button);
  } finally {
    document.removeEventListener("click", listener);
    await act(async () => root.unmount());
    mark.mockRestore();
    outside.remove();
    host.remove();
    vi.unstubAllGlobals();
  }
});
