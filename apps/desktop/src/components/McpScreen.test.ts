/** @vitest-environment happy-dom */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { en } from "../i18n/en.ts";
import { RemoteAccess } from "./McpScreen.tsx";

const { call, copyText } = vi.hoisted(() => ({ call: vi.fn(), copyText: vi.fn(async (_text: string) => {}) }));
vi.mock("../lib/clipboard.ts", () => ({ copyText }));
vi.mock("../i18n/index.ts", () => ({ useT: () => en }));
vi.mock("../state/store.ts", () => {
  const state = { daemon: { hostname: "box", port: 17421 }, target: { token: "demo" } };
  return { call, useApp: (select: (s: typeof state) => unknown) => select(state) };
});

it.each([
  ["renamed.tail123.ts.net", "renamed.tail123.ts.net"],
  [null, "box.<tailnet>.ts.net"],
])("shows and copies the Tailscale guide for host %s", async (detected, expected) => {
  call.mockReset().mockResolvedValue(detected);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(RemoteAccess)));
    expect(call).not.toHaveBeenCalled();
    await act(async () => host.querySelector("button")!.click());
    expect(call).toHaveBeenCalledWith("remote.tailnetHost", {});

    const env = `YUME_PUBLIC_URL=https://${expected}`;
    const url = `https://${expected}/mcp`;
    for (const value of [env, url]) {
      const field = Array.from(host.querySelectorAll("pre, code")).find((el) => el.textContent === value);
      expect(field).toBeDefined();
      await act(async () => field!.parentElement!.querySelector("button")!.click());
      expect(copyText).toHaveBeenLastCalledWith(value);
    }
    const config = Array.from(host.querySelectorAll("button")).find((el) => el.textContent === en.mcp.copyConfig);
    await act(async () => config!.click());
    expect(JSON.parse(copyText.mock.calls.at(-1)![0])).toEqual({
      mcpServers: { yume: { url, headers: { Authorization: "Bearer demo" } } },
    });
  } finally {
    await act(async () => root.unmount());
  }
});
