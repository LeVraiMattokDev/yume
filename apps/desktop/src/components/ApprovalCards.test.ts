/** @vitest-environment happy-dom */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { DaemonInfo, Thread } from "@yume/protocol";
import { getState, postponeApproval, resumeApprovals, set } from "../state/store.ts";
import { ApprovalCards } from "./ApprovalCards.tsx";

it("updates approval clearance on folding, panel changes, resize and dismissal", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const before = getState();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const clearance = () => host.style.getPropertyValue("--approval-cards");
  try {
    // Deliver resize notifications explicitly so a delayed observer cannot hide stale clearance.
    const observers = new Map<Element, () => void>();
    vi.stubGlobal("ResizeObserver", class {
      constructor(private notify: () => void) {}
      observe(element: Element) { observers.set(element, this.notify); }
      disconnect() {
        for (const [el, notify] of observers) if (notify === this.notify) observers.delete(el);
      }
    });
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1100);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
      if (this.matches("[aria-expanded]")) return 556;
      if (this.childElementCount === 4) return 23;
      return this.childElementCount ? 417 : 532;
    });
    set({
      connection: { state: "open", daemon: {} as DaemonInfo },
      activeThreadId: "here",
      threads: [{ id: "here" } as Thread],
      approvals: ["one", "two", "three", "four"].map((id) => ({
        requestId: id, threadId: id, turnId: id, toolName: "Edit", title: "Edit", createdAt: 1,
      })),
    });
    await act(async () => root.render(createElement(ApprovalCards, { place: "thread" })));
    expect(clearance()).toBe("183px");
    const toggle = () => act(async () => host.querySelector<HTMLButtonElement>("button[aria-expanded]")!.click());
    await toggle();
    observers.get(host.querySelector('[role="region"]')!)!();
    await new Promise(requestAnimationFrame);
    expect(clearance()).toBe("577px");
    await toggle();
    expect(clearance()).toBe("183px");
    await toggle();
    // An already queued measurement must not put the padding back after the panel takes over.
    observers.get(host.querySelector('[role="region"]')!)!();
    await act(async () => set({ screen: "usage" }));
    await new Promise(requestAnimationFrame);
    expect(clearance()).toBe("");
    await act(async () => set({ screen: null }));
    expect(clearance()).toBe("183px");
    const resize = (px: number) => act(async () => {
      width.mockReturnValue(px);
      observers.get(host.firstElementChild!)!();
    });
    await toggle();
    expect(clearance()).toBe("577px");
    await resize(1600);
    expect(clearance()).toBe("");
    await resize(1100);
    expect(clearance()).toBe("577px");
    await toggle();
    expect(clearance()).toBe("183px");
    await act(async () => {
      for (const a of getState().approvals) postponeApproval(a.requestId);
    });
    expect(host.querySelector("[data-card]")).toBeNull();
    expect(clearance()).toBe("44px");
    await act(async () => resumeApprovals());
    expect(clearance()).toBe("183px");
    await act(async () => set({ approvals: [] }));
    expect(clearance()).toBe("");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    set(before);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
