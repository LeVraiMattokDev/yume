/** @vitest-environment happy-dom */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { DaemonInfo, Thread } from "@yume/protocol";
import { getState, postponeApproval, resumeApprovals, set } from "../state/store.ts";
import { ApprovalCards } from "./ApprovalCards.tsx";

it("releases card clearance as soon as only the waiting count remains", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const before = getState();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const clearance = () => host.style.getPropertyValue("--approval-cards");
  try {
    // A sheet too narrow for cards alongside the text, with two background requests.
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1100);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
      if (this.matches("[aria-expanded]")) return 556;
      return this.childElementCount ? 417 : 532;
    });
    set({
      connection: { state: "open", daemon: {} as DaemonInfo },
      activeThreadId: "here",
      threads: [{ id: "here" } as Thread],
      approvals: ["one", "two"].map((id) => ({
        requestId: id, threadId: id, turnId: id, toolName: "Edit", title: "Edit", createdAt: 1,
      })),
    });
    await act(async () => root.render(createElement(ApprovalCards, { place: "thread" })));
    expect(clearance()).toBe("183px");
    await act(async () => {
      postponeApproval("one");
      postponeApproval("two");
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
