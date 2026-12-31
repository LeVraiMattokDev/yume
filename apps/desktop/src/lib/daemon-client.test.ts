import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ClientFrame, proofOf, type ServerFrame } from "@yume/protocol";
import { en } from "../i18n/en.ts";
import { DaemonClient, TransportError } from "./daemon-client.ts";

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

  it("does not wait for a try that hangs once the phone is back", () => {
    const client = new DaemonClient({ url: "ws://127.0.0.1:1/ws", token: "t" });
    client.connect();
    client.wake();
    expect(DeadSocket.opened).toBe(2);
    client.close();
  });
});

describe("signing in", () => {
  const token = "secret-token";
  /** What answers at the address of the daemon, and all that it was sent. */
  const listen = (answer: (frame: ClientFrame, send: (frame: ServerFrame) => void, close: (code: number) => void) => unknown, delayClose = false) => {
    const sent: string[] = [];
    vi.useRealTimers();
    vi.stubGlobal(
      "WebSocket",
      class {
        onopen?: () => void;
        onmessage?: (e: { data: string }) => void;
        onclose?: (e: { code: number }) => void;
        constructor() {
          setTimeout(() => this.onopen?.());
        }
        send(raw: string) {
          sent.push(raw);
          void answer(JSON.parse(raw), (frame) => this.onmessage?.({ data: JSON.stringify(frame) }), (code) => this.onclose?.({ code }));
        }
        close() {
          if (!delayClose) this.onclose?.({ code: 1005 });
        }
      },
    );
    const client = new DaemonClient({ url: "ws://127.0.0.1:1/ws", token });
    client.connect();
    return { client, sent };
  };

  it("never shows the token, not even to the daemon", async () => {
    const { client, sent } = listen(async (frame, send) => {
      if (frame.t === "challenge") send({ t: "proof", proof: await proofOf(token, `daemon:${frame.nonce}`), nonce: "theirs" });
      else send({ t: "hello", daemon: {} as never, protocol: 1 });
    });
    await vi.waitFor(() => expect(client.status.state).toBe("open"));
    const { nonce } = JSON.parse(sent[0]!);
    expect(JSON.parse(sent[1]!)).toMatchObject({ t: "auth", proof: await proofOf(token, `client:${nonce}:theirs`) });
    expect(sent.join()).not.toContain(token);
  });

  it("says nothing more to a program that took the port", async () => {
    const { client, sent } = listen((_, send) => {
      send({ t: "hello", daemon: {} as never, protocol: 1 });
      send({ t: "proof", proof: "0".repeat(64), nonce: "theirs" });
    });
    await vi.waitFor(() => expect(client.status).toMatchObject({ state: "closed", reason: en.connection.tokenRejected, retryInMs: null }));
    expect(sent).toHaveLength(1);
  });

  it("tells an older daemon from a wrong token", async () => {
    const { client } = listen((_, _send, close) => close(4401));
    await vi.waitFor(() => expect(client.status).toMatchObject({ state: "closed", reason: en.connection.incompatible }));
  });

  describe("then the computer falls asleep", () => {
    const silent = async (delayClose = false) => {
      const { client, sent } = listen(async (frame, send) => {
        if (frame.t === "challenge") send({ t: "proof", proof: await proofOf(token, `daemon:${frame.nonce}`), nonce: "theirs" });
        else if (frame.t === "auth") send({ t: "hello", daemon: {} as never, protocol: 1 });
      }, delayClose);
      await vi.waitFor(() => expect(client.status.state).toBe("open"));
      vi.useFakeTimers();
      return { client, sent };
    };

    it("notices it, and tries again", async () => {
      const { client } = await silent();
      client.check();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(client.status.state).toBe("connecting");
    });

    it("releases pending calls on manual close even when the network does not respond", async () => {
      const { client } = await silent(true);
      const failed = vi.fn();
      const pending = client.call("threads.list", {}, 60_000).catch(failed);
      client.close();
      await vi.advanceTimersByTimeAsync(0);
      expect(failed).toHaveBeenCalledTimes(1);
      expect(failed).toHaveBeenCalledWith(expect.any(TransportError));
      expect(vi.getTimerCount()).toBe(0);
      expect(client.status.state).toBe("closed");
      await pending;
    });

    it("marks the missing answer to a sent request as a transport failure on timeout", async () => {
      const { client } = await silent();
      const pending = client.call("threads.dequeue", { threadId: "thr_1", queueId: "q_1" }, 60_000).catch((error: Error) => error);
      await vi.advanceTimersByTimeAsync(60_000);
      const failure = await pending;
      expect(failure).toBeInstanceOf(TransportError);
      expect(failure).toMatchObject({ message: en.connection.timedOut("threads.dequeue") });
      expect(vi.getTimerCount()).toBe(0);
      client.close();
    });

    it("cleans up a request if the socket throws while sending", async () => {
      const { client } = await silent();
      vi.spyOn(WebSocket.prototype, "send").mockImplementationOnce(() => { throw new Error("Send failed"); });
      await expect(client.call("daemon.info", {})).rejects.toThrow("Send failed");
      expect(vi.getTimerCount()).toBe(0);
      client.check();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(client.status.state).toBe("connecting");
      client.close();
    });

    it("reconnects only once when two wake checks lose the same socket", async () => {
      const { client } = await silent();
      const attempts = vi.fn();
      client.onStatus(attempts);
      client.wake();
      client.wake();
      await vi.advanceTimersByTimeAsync(4000);
      expect(attempts).toHaveBeenCalledTimes(1);
      expect(client.status.state).toBe("connecting");
      client.close();
    });

    it("leaves a permanent disconnect alone when a wake check was in flight", async () => {
      const { client } = listen(async (frame, send, close) => {
        if (frame.t === "challenge") send({ t: "proof", proof: await proofOf(token, `daemon:${frame.nonce}`), nonce: "theirs" });
        else if (frame.t === "auth") send({ t: "hello", daemon: {} as never, protocol: 1 });
        else close(4401);
      });
      await vi.waitFor(() => expect(client.status.state).toBe("open"));
      client.wake();
      await Promise.resolve();
      expect(client.status).toMatchObject({ state: "closed", retryInMs: null });
      client.close();
    });

    it("leaves a heavy answer the time to arrive", async () => {
      const { client, sent } = await silent();
      client.call("threads.list", {}, 60_000).catch(() => {});
      const before = sent.length;
      client.check();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(sent).toHaveLength(before);
      expect(client.status.state).toBe("open");
    });
  });
});
