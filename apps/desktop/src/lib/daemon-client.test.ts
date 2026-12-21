import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DaemonClient } from "./daemon-client.ts";

/** A daemon that is down: every connection closes right away. */
class DeadSocket {
  static opened = 0;
  onclose: ((e: { code: number }) => void) | null = null;
  constructor() {
    DeadSocket.opened++;
    setTimeout(() => this.onclose?.({ code: 1006 }), 5);
  }
  close() {}
}

beforeEach(() => {
  DeadSocket.opened = 0;
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", DeadSocket);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("DaemonClient", () => {
  it("keeps trying while the daemon is down", () => {
    const client = new DaemonClient({ url: "ws://127.0.0.1:1/ws", token: "t" });
    client.connect();
    vi.advanceTimersByTime(60_000);
    expect(DeadSocket.opened).toBeGreaterThan(3);
    client.close();
  });

  it("stops for good when a status listener closes it", () => {
    const client = new DaemonClient({ url: "ws://127.0.0.1:1/ws", token: "t" });
    client.onStatus((s) => s.state === "closed" && client.close());
    client.connect();
    vi.advanceTimersByTime(60_000);
    expect(DeadSocket.opened).toBe(1);
  });
});
