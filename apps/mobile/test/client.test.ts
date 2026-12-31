import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CloseCodes, proofOf as webProofOf, type ClientFrame, type DaemonInfo, type RequestFrame, type ServerFrame } from "@yume/protocol";
import { DaemonClient, giveKeyBack, type ConnectionStatus } from "../src/lib/client.ts";
import { proofOf } from "../src/lib/proof.ts";
import { readJson, readToken, writeDrafts } from "../src/lib/storage.ts";
import { addComputer, boot, call, getState, NEW_DRAFT, set, setDraft, startThread } from "../src/state/store.ts";

const phone = vi.hoisted(() => ({ currentState: "active", addEventListener: vi.fn() }));
vi.mock("react-native", () => ({ AppState: phone }));
vi.mock("expo-crypto", () => ({ getRandomBytes: (n: number) => new Uint8Array(n) }));
vi.mock("../src/lib/storage.ts", () => ({
  readJson: vi.fn(async (_key: string, fallback: unknown) => fallback),
  readToken: vi.fn(async () => KEY),
  writeDrafts: vi.fn(async () => true),
  writeJson: vi.fn(),
  writeToken: vi.fn(),
}));

const KEY = "k".repeat(43);
const HOME = "https://pc.tail1.ts.net";
const AWAY = "https://quiet-moon.trycloudflare.com";

/** What answers at an address: a daemon that knows the phone, one that does not, another program, or nothing. */
type Answer = "daemon" | "stranger" | "impostor" | "silence" | "nothing";
let answers: Record<string, Answer>;
let sockets: FakeSocket[];

class FakeSocket {
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  readonly sent: ClientFrame[] = [];
  closed = false;
  readonly answer: Answer;
  constructor(readonly url: string) {
    sockets.push(this);
    this.answer = answers[url.replace(/^wss/, "https").replace(/\/ws$/, "")] ?? "nothing";
    if (this.answer === "nothing") queueMicrotask(() => this.end(1006));
    else if (this.answer !== "silence") queueMicrotask(() => this.onopen?.());
  }
  end(code: number) {
    this.closed = true;
    this.onclose?.({ code });
  }
  say(frame: ServerFrame) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
  send(data: string) {
    const frame = JSON.parse(data) as ClientFrame;
    this.sent.push(frame);
    if (frame.t === "challenge") {
      if (this.answer === "stranger") return this.end(CloseCodes.unauthorized);
      this.say({ t: "proof", proof: this.answer === "daemon" ? proofOf(KEY, `daemon:${frame.nonce}`) : "0".repeat(64), nonce: "theirs" });
    } else if (frame.t === "auth") this.say({ t: "hello", daemon: { hostname: "pc", sendReceipts: true } as DaemonInfo, protocol: 1 });
    else if (frame.method === "threads.list") this.say({ t: "res", id: frame.id, ok: true, result: [] });
    else if (frame.method === "devices.remove") this.say({ t: "res", id: frame.id, ok: true, result: { ok: true } });
  }
  close() {
    this.closed = true;
  }
}

const start = (urls = [HOME, AWAY]) => {
  const client = new DaemonClient({ urls, deviceId: "dev_1", token: KEY }, { nonce: () => "mine", WebSocket: FakeSocket as unknown as typeof WebSocket });
  const seen: ConnectionStatus["state"][] = [];
  client.onStatus = ({ state }) => seen.push(state);
  client.connect();
  return { client, seen };
};
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  sockets = [];
  answers = {};
});
afterEach(() => vi.useRealTimers());

it("signs like the daemon does", async () => {
  expect(proofOf(KEY, "daemon:é")).toBe(await webProofOf(KEY, "daemon:é"));
});

describe("the connection of a phone", () => {
  it("proves the key without sending it", async () => {
    answers = { [HOME]: "daemon" };
    const { client } = start();
    await tick();
    expect(client.status).toMatchObject({ state: "open", url: HOME });
    expect(sockets[0]!.sent[0]).toEqual({ t: "challenge", nonce: "mine", device: "dev_1" });
    expect(sockets[0]!.sent[1]).toMatchObject({ t: "auth", proof: proofOf(KEY, "client:mine:theirs") });
    expect(JSON.stringify(sockets[0]!.sent)).not.toContain(KEY);
    await expect(client.call("threads.list", {})).resolves.toEqual([]);
  });

  it("goes to the next address when one is away, silent, or not the computer", async () => {
    for (const first of ["nothing", "silence", "impostor", "stranger"] as const) {
      sockets = [];
      answers = { [HOME]: first, [AWAY]: "daemon" };
      const { client } = start();
      await tick(6000);
      expect(client.status, first).toMatchObject({ state: "open", url: AWAY });
      expect(sockets[0]!.sent.some((f) => f.t === "auth"), first).toBe(false);
      client.close();
    }
  });

  it("waits longer and longer while nothing answers, and comes back at once when asked", async () => {
    const { client } = start([HOME]);
    await tick();
    expect(client.status).toEqual({ state: "waiting", retryInMs: 1000 });
    await tick(1000);
    expect(client.status).toEqual({ state: "waiting", retryInMs: 2000 });
    answers = { [HOME]: "daemon" };
    client.resume();
    await tick();
    expect(client.status.state).toBe("open");
  });

  it("says that it was removed, and stops there", async () => {
    answers = { [HOME]: "daemon" };
    const { client, seen } = start();
    await tick();
    sockets[0]!.end(CloseCodes.unauthorized);
    await tick(60_000);
    expect(client.status.state).toBe("refused");
    expect(sockets).toHaveLength(1);
    expect(seen).toEqual(["connecting", "open", "refused"]);

    answers = { [HOME]: "stranger" };
    const other = start();
    await tick();
    expect(other.client.status.state).toBe("refused");
  });

  it("leaves with the app and comes back with it", async () => {
    answers = { [HOME]: "daemon" };
    const { client } = start();
    await tick();
    client.pause();
    expect(client.status.state).toBe("paused");
    expect(sockets[0]!.closed).toBe(true);
    await tick(60_000);
    expect(sockets).toHaveLength(1);
    client.resume();
    await tick();
    expect(client.status.state).toBe("open");
  });

  it("leaves once what it asked is answered, and what that leads to", async () => {
    answers = { [HOME]: "daemon" };
    const { client } = start();
    await tick();
    const [socket] = sockets as [FakeSocket];
    const answer = () => socket.say({ t: "res", id: (socket.sent.at(-1) as RequestFrame).id, ok: true, result: {} });
    const sent = client.call("threads.create", { projectId: "p", providerId: "mock" }).then(() => client.call("threads.send", { threadId: "t", text: "Hello" }));
    client.pause();
    answer();
    await tick();
    expect(socket.sent.at(-1)).toMatchObject({ method: "threads.send" });
    expect(socket.closed).toBe(false);
    answer();
    await sent;
    expect(client.status.state).toBe("paused");
    expect(socket.closed).toBe(true);
  });

  it("does not look for the computer from the background", async () => {
    answers = { [HOME]: "daemon" };
    const { client } = start();
    await tick();
    const lost = client.call("daemon.info", {});
    client.pause();
    sockets[0]!.end(1006);
    await expect(lost).rejects.toMatchObject({ code: "offline" });
    expect(client.status.state).toBe("paused");
    expect(sockets).toHaveLength(1);
  });

  it("leaves when the last unanswered call times out in the background", async () => {
    answers = { [HOME]: "daemon" };
    const { client } = start();
    await tick();
    const sent = client.call("threads.send", { threadId: "t", text: "Hello" }, 1000);
    const timedOut = expect(sent).rejects.toMatchObject({ code: "timeout" });
    client.pause();
    await tick(1000);
    await timedOut;
    expect(client.status.state).toBe("paused");
    expect(sockets[0]!.closed).toBe(true);
  });

  it("does not reconnect when a health check expires after the phone locks", async () => {
    answers = { [HOME]: "daemon" };
    const { client } = start();
    await tick();
    client.check();
    client.pause();
    await tick(10_000);
    expect(sockets).toHaveLength(1);
    expect(client.status.state).toBe("paused");
    client.resume();
    await tick();
    expect(client.status.state).toBe("open");
  });

  it("does not keep a failed send pending when the socket throws", async () => {
    answers = { [HOME]: "daemon" };
    const { client } = start();
    await tick();
    sockets[0]!.send = () => { throw new Error("Cannot write"); };
    await expect(client.call("threads.list", {})).rejects.toThrow("Cannot write");
    client.pause();
    expect(client.status.state).toBe("paused");
  });

  it("drops a connection that died in its sleep", async () => {
    answers = { [HOME]: "daemon" };
    const { client } = start();
    await tick();
    // `daemon.info` is never answered here.
    client.resume();
    await tick(4000);
    expect(sockets).toHaveLength(2);
    expect(client.status.state).toBe("open");
  });

  it("asks a connection that waits for nothing whether the computer is still there", async () => {
    answers = { [HOME]: "daemon" };
    const { client } = start();
    await tick();
    const [socket] = sockets as [FakeSocket];
    const sent = client.call("threads.send", { threadId: "t", text: "Hello" });
    client.check();
    expect(socket.sent.at(-1)).toMatchObject({ method: "threads.send" });
    socket.say({ t: "res", id: 1, ok: true, result: {} });
    await sent;
    client.check();
    expect(socket.sent.at(-1)).toMatchObject({ method: "daemon.info" });
    await tick(10_000);
    expect(socket.closed).toBe(true);
    expect(sockets).toHaveLength(2);
    expect(client.status.state).toBe("open");
  });

  it("keeps the address in use first when it learns the others", async () => {
    answers = { [AWAY]: "daemon" };
    const { client } = start([AWAY]);
    await tick();
    client.setUrls([HOME, AWAY]);
    answers = { [HOME]: "daemon" };
    sockets[0]!.end(1006);
    await tick();
    expect(client.status).toMatchObject({ state: "open", url: HOME });
  });
});

describe("locking the phone while reading a pairing key", () => {
  const home = { id: "home", name: "Desktop", deviceId: "dev_1", addresses: [{ kind: null, url: HOME }] };
  beforeEach(() => {
    phone.currentState = "active";
    phone.addEventListener.mockClear();
    vi.stubGlobal("WebSocket", FakeSocket);
    answers[HOME] = "daemon";
    answers[AWAY] = "daemon";
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("stays paused when launched in the background without any state change event", async () => {
    phone.currentState = "background";
    vi.mocked(readJson).mockResolvedValueOnce([home]);
    await boot();
    await tick(60_000);
    expect(sockets).toHaveLength(0);
    expect(getState().connection.state).toBe("paused");
  });

  it.each(["initial launch", "computer switch"] as const)("keeps the socket closed through a delayed %s until the phone wakes", async (when) => {
    if (when === "computer switch") {
      await boot();
      await addComputer({ computer: { ...home, id: "away", addresses: [{ kind: null, url: AWAY }] }, token: KEY });
      await tick();
      expect(sockets[0]?.closed).toBe(false);
    } else vi.mocked(readJson).mockResolvedValueOnce([home]);
    const key = Promise.withResolvers<string>();
    vi.mocked(readToken).mockReturnValueOnce(key.promise);
    const opening = when === "initial launch" ? boot() : addComputer({ computer: home, token: KEY });
    await tick();
    const count = sockets.length;
    expect(getState().connection.state).toBe("connecting");
    phone.currentState = "background";
    phone.addEventListener.mock.calls.at(-1)?.[1]("background");
    key.resolve(KEY);
    await opening;
    await tick(60_000);
    expect(sockets).toHaveLength(count);
    expect(sockets.every((s) => s.closed)).toBe(true);
    expect(getState().connection.state).toBe("paused");
    phone.currentState = "active";
    phone.addEventListener.mock.calls.at(-1)![1]("active");
    await tick();
    expect(sockets).toHaveLength(count + 1);
    expect(getState().connection).toMatchObject({ state: "open", url: HOME });
  });
});

describe("locking the phone while starting a thread", () => {
  beforeEach(async () => {
    phone.currentState = "active";
    vi.stubGlobal("WebSocket", FakeSocket);
    answers[HOME] = "daemon";
    await boot();
    await addComputer({ computer: { id: "pc", name: "Desktop", deviceId: "dev_1", addresses: [{ kind: null, url: HOME }] }, token: KEY });
    await tick();
    const socket = sockets[0]!;
    // Let all the startup requests finish before testing the lifetime of the send.
    for (const frame of socket.sent) {
      if (frame.t !== "req" || frame.method === "threads.list") continue;
      const result = frame.method === "remote.addresses" ? null : frame.method === "bakus.list" ? { bakus: [] } : [];
      socket.say({ t: "res", id: frame.id, ok: true, result });
    }
    await tick();
    set({ next: { ...getState().next, providerId: "mock" } });
    setDraft(NEW_DRAFT, { text: "Hello" });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  const change = (state: "active" | "background") => {
    phone.currentState = state;
    phone.addEventListener.mock.calls.at(-1)![1](state);
  };
  const lock = () => change("background");
  const last = () => sockets[0]!.sent.at(-1) as RequestFrame;

  it("sends the first message before pausing and waits for confirmation", async () => {
    const socket = sockets[0]!;
    const started = startThread();
    expect(last().method).toBe("threads.create");
    lock();
    socket.say({ t: "res", id: last().id, ok: true, result: { id: "t" } });
    expect(await started).toBe("t");
    await tick();
    expect(last()).toMatchObject({ method: "threads.send", params: { threadId: "t", text: "Hello" } });
    expect(socket.closed).toBe(false);
    socket.say({ t: "res", id: last().id, ok: true, result: {} });
    await tick();
    expect(getState().drafts.t).toMatchObject({ text: "", sending: false });
    expect(getState().connection.state).toBe("paused");
    expect(socket.closed).toBe(true);
    await tick(60_000);
    expect(sockets).toHaveLength(1);
  });

  it("holds the connection while locked until the first message's receipt marker is safe", async () => {
    const socket = sockets[0]!;
    const started = startThread();
    const written = Promise.withResolvers<boolean>();
    vi.mocked(writeDrafts).mockReturnValueOnce(written.promise);
    lock();
    socket.say({ t: "res", id: last().id, ok: true, result: { id: "made" } });
    expect(await started).toBe("made");
    await tick(5000);
    const before = last().method;
    expect(socket.closed).toBe(false);
    written.resolve(true);
    await tick();
    expect(before).toBe("threads.create");
    expect(last()).toMatchObject({ method: "threads.send", params: { threadId: "made", text: "Hello" } });
    socket.say({ t: "res", id: last().id, ok: true, result: {} });
    await tick();
    expect(getState().connection.state).toBe("paused");
    expect(socket.closed).toBe(true);
  });

  it("releases the paused connection and keeps the first draft when its marker cannot be saved", async () => {
    const socket = sockets[0]!;
    const started = startThread();
    vi.mocked(writeDrafts).mockResolvedValueOnce(false);
    lock();
    socket.say({ t: "res", id: last().id, ok: true, result: { id: "made" } });
    expect(await started).toBe("made");
    await tick();
    expect(socket.sent.some((f) => f.t === "req" && f.method === "threads.send")).toBe(false);
    expect(getState().drafts.made).toMatchObject({ text: "Hello", sending: false, error: { kind: "storage" } });
    expect(getState().connection.state).toBe("paused");
    expect(socket.closed).toBe(true);
  });

  it("still pauses and restores the message if creation times out", async () => {
    const started = startThread();
    lock();
    await tick(120_000);
    expect(await started).toBeNull();
    expect(getState().drafts[NEW_DRAFT]).toMatchObject({ text: "Hello", sending: false });
    expect(getState().connection.state).toBe("paused");
    expect(sockets[0]!.closed).toBe(true);
    expect(sockets).toHaveLength(1);
  });

  it("releases the connection if the first send fails after creation", async () => {
    const socket = sockets[0]!;
    const started = startThread();
    lock();
    socket.say({ t: "res", id: last().id, ok: true, result: { id: "made" } });
    expect(await started).toBe("made");
    expect(last().method).toBe("threads.send");
    socket.end(1006);
    await tick();
    expect(getState().drafts.made).toMatchObject({ text: "Hello", sending: false, error: "Connection closed" });
    expect(getState().connection.state).toBe("paused");
    expect(sockets).toHaveLength(1);
  });

  it("finds the first send after losing its reply while locked, without sending it again", async () => {
    const socket = sockets[0]!;
    const started = startThread();
    lock();
    socket.say({ t: "res", id: last().id, ok: true, result: { id: "made" } });
    expect(await started).toBe("made");
    const requestId = (last().params as { requestId: string }).requestId;
    setDraft("made", { text: "Next" });
    socket.end(1006);
    await tick();
    expect(getState().connection.state).toBe("paused");
    expect(sockets).toHaveLength(1);
    change("active");
    await tick();
    const resumed = sockets[1]!;
    const check = resumed.sent.find((f): f is RequestFrame => f.t === "req" && f.method === "threads.receipt");
    expect(check?.params).toEqual({ threadId: "made", requestId });
    expect(requestId).toMatch(/^[a-f0-9]{32}$/);
    resumed.say({ t: "res", id: check!.id, ok: true, result: { status: "started", turnId: "turn", messageId: "msg" } });
    await tick();
    expect(getState().drafts.made).toMatchObject({ text: "Next", sending: false });
    expect(getState().drafts.made?.error).toBeUndefined();
    expect(resumed.sent.some((f) => f.t === "req" && f.method === "threads.send")).toBe(false);
  });

  it("checks a send that timed out while another request kept the sleeping phone connected", async () => {
    const socket = sockets[0]!;
    const other = call("threads.messages", { threadId: "other" }, 150_000);
    const otherId = last().id;
    const started = startThread();
    socket.say({ t: "res", id: last().id, ok: true, result: { id: "made" } });
    expect(await started).toBe("made");
    const requestId = (last().params as { requestId: string }).requestId;
    lock();
    await tick(120_000);
    expect(socket.closed).toBe(false);
    expect(getState().drafts.made).toMatchObject({ text: "Hello", error: "Timed out: threads.send" });
    expect(socket.sent.some((f) => f.t === "req" && f.method === "threads.receipt")).toBe(false);
    change("active");
    await tick();
    const check = socket.sent.find((f): f is RequestFrame => f.t === "req" && f.method === "threads.receipt");
    expect(check?.params).toEqual({ threadId: "made", requestId });
    socket.say({ t: "res", id: check!.id, ok: true, result: { status: "started", turnId: "turn", messageId: "msg" } });
    socket.say({ t: "res", id: otherId, ok: true, result: [] });
    await other;
    await tick();
    expect(getState().drafts.made?.text).toBe("");
    expect(getState().drafts.made?.error).toBeUndefined();
    expect(sockets).toHaveLength(1);
  });
});

describe("a key given back", () => {
  const target = { urls: [HOME], deviceId: "dev_old", token: KEY };
  const opts = { nonce: () => "mine", WebSocket: FakeSocket as unknown as typeof WebSocket };

  it("removes the phone it belonged to, and leaves", async () => {
    answers = { [HOME]: "daemon" };
    await giveKeyBack(target, opts);
    expect(sockets[0]!.sent.at(-1)).toMatchObject({ method: "devices.remove", params: { deviceId: "dev_old" } });
    expect(sockets[0]!.closed).toBe(true);
  });

  it("does not insist when the computer is off, or already forgot it", async () => {
    const done = giveKeyBack(target, opts);
    await tick(15_000);
    await done;
    const tried = sockets.length;
    await tick(60_000);
    expect(sockets).toHaveLength(tried);
    answers = { [HOME]: "stranger" };
    await giveKeyBack(target, opts);
  });
});
