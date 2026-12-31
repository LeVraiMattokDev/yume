import {
  CloseCodes,
  PROTOCOL_VERSION,
  type ChallengeFrame,
  type DaemonEvent,
  type DaemonInfo,
  type RpcErrorCode,
  type RpcMethod,
  type RpcParams,
  type RpcResult,
  type ServerFrame,
} from "@yume/protocol";
import { proofOf } from "./proof.ts";

/**
 * - paused: the app is in the background, the computer sends notifications instead;
 * - refused: this phone was removed, it has to pair again;
 * - incompatible: the app and Yume on the computer are too far apart.
 */
export type ConnectionStatus =
  | { state: "connecting" }
  | { state: "open"; daemon: DaemonInfo; url: string }
  | { state: "waiting"; retryInMs: number }
  | { state: "paused" }
  | { state: "refused" }
  | { state: "incompatible" };

export interface ClientTarget {
  /** Origins that lead to the same computer, the last one that worked first. */
  urls: string[];
  deviceId: string;
  token: string;
}

export interface ClientOptions {
  nonce: () => string;
  WebSocket?: typeof WebSocket;
  /** Time for one address to answer, before the next one is tried. */
  addressMs?: number;
}

/** The daemon answered with an error. `code` tells which kind. */
export class DaemonError extends Error {
  constructor(
    readonly code: RpcErrorCode | "offline" | "timeout",
    message: string,
  ) {
    super(message);
  }
}

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

const ADDRESS_MS = 6000;
const CALL_MS = 30_000;
const MAX_WAIT_MS = 10_000;

export const socketUrl = (origin: string) => `${origin.replace(/^http/, "ws")}/ws`;

/**
 * WebSocket client of a paired phone. Both sides prove that they know the key of this phone, which
 * is never sent. It goes through the addresses of the computer until one answers, so that the
 * phone moves from the tailnet to the tunnel and back without being told.
 */
export class DaemonClient {
  private ws: WebSocket | null = null;
  private urls: string[];
  private at = 0;
  /** Addresses tried in vain since the last connection. */
  private failures = 0;
  /** One of them answered that it does not know this phone. */
  private unknown = false;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  private leaving = false;
  private holds = 0;
  status: ConnectionStatus = { state: "connecting" };
  onStatus: (status: ConnectionStatus) => void = () => {};
  onEvent: (event: DaemonEvent) => void = () => {};

  constructor(
    private readonly target: ClientTarget,
    private readonly opts: ClientOptions,
  ) {
    this.urls = target.urls;
  }

  connect() {
    if (this.closed || this.ws) return;
    clearTimeout(this.timer);
    this.set({ state: "connecting" });
    this.open();
  }

  /** The app goes to the background: the computer has to know at once, to send notifications from then on. */
  pause() {
    if (this.closed) return;
    this.leaving = true;
    this.leave();
  }

  /** Keep a background connection across the gap between two related requests. Release in finally. */
  holdOpen() {
    this.holds++;
    return () => {
      this.holds--;
      this.leave();
    };
  }

  /** Not before what was asked is answered: the message sent just before the phone is locked would come back as lost. */
  private leave() {
    if (this.closed || !this.leaving || this.holds || this.pending.size || this.status.state === "paused") return;
    this.drop();
    this.set({ state: "paused" });
  }

  /** The app is back, or the user asks to try again now. */
  resume() {
    if (this.closed) return;
    this.leaving = false;
    // The connection may be dead without knowing. The pictures of a message on its way make the answer wait.
    if (this.status.state === "open") return this.knock(this.pending.size ? CALL_MS : 4000);
    if (this.ws) return;
    this.failures = 0;
    this.unknown = false;
    this.connect();
  }

  /** A computer that falls asleep closes nothing: a connection that waits for no answer is asked for one. */
  check() {
    if (this.status.state === "open" && !this.leaving && !this.pending.size) this.knock(10_000);
  }

  private knock(patience: number) {
    const ws = this.ws;
    this.call("daemon.info", {}, patience).catch(() => {
      if (this.closed || this.leaving || this.ws !== ws || this.status.state !== "open") return;
      this.drop();
      this.connect();
    });
  }

  close() {
    this.closed = true;
    this.drop();
  }

  /** The computer said where else it can be reached. The one in use stays first. */
  setUrls(urls: string[]) {
    const current = this.urls[this.at];
    this.urls = current ? [current, ...urls.filter((u) => u !== current)] : urls;
    this.at = 0;
  }

  call<M extends RpcMethod>(method: M, params: RpcParams<M>, timeoutMs = CALL_MS): Promise<RpcResult<M>> {
    const { ws } = this;
    if (!ws || this.status.state !== "open") return Promise.reject(new DaemonError("offline", "Not connected"));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const fail = (error: unknown) => {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
        queueMicrotask(() => this.leave());
      };
      const timer = setTimeout(() => fail(new DaemonError("timeout", `Timed out: ${method}`)), timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      try {
        ws.send(JSON.stringify({ t: "req", id, method, params }));
      } catch (error) {
        fail(error);
      }
    });
  }

  private set(status: ConnectionStatus) {
    this.status = status;
    this.onStatus(status);
  }

  /** Lets go of the socket without waiting for it to say that it closed: a dead one can take minutes. */
  private drop() {
    clearTimeout(this.timer);
    const { ws } = this;
    this.ws = null;
    if (ws) {
      ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
      ws.close();
    }
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new DaemonError("offline", "Connection closed"));
    }
    this.pending.clear();
  }

  private open() {
    const url = this.urls[this.at];
    if (!url) return this.set({ state: "refused" });
    const { deviceId, token } = this.target;
    const nonce = this.opts.nonce();
    let proven = false;
    const ws = new (this.opts.WebSocket ?? WebSocket)(socketUrl(url));
    this.ws = ws;
    this.timer = setTimeout(() => this.next(), this.opts.addressMs ?? ADDRESS_MS);

    ws.onopen = () => ws.send(JSON.stringify({ t: "challenge", nonce, device: deviceId } satisfies ChallengeFrame));
    ws.onmessage = ({ data }) => {
      let frame: ServerFrame;
      try {
        frame = JSON.parse(String(data)) as ServerFrame;
      } catch {
        return;
      }
      if (frame.t === "proof") {
        // Another program on that address: nothing is said to it, and the next one is tried.
        if (frame.proof !== proofOf(token, `daemon:${nonce}`)) return this.next();
        proven = true;
        ws.send(JSON.stringify({ t: "auth", proof: proofOf(token, `client:${nonce}:${frame.nonce}`), client: "yume-mobile", protocol: PROTOCOL_VERSION }));
      } else if (!proven) return;
      else if (frame.t === "hello") {
        clearTimeout(this.timer);
        this.failures = 0;
        this.unknown = false;
        this.set({ state: "open", daemon: frame.daemon, url });
      } else if (frame.t === "evt") this.onEvent(frame.event);
      else if (frame.t === "res") {
        const call = this.pending.get(frame.id);
        if (!call) return;
        this.pending.delete(frame.id);
        clearTimeout(call.timer);
        if (frame.ok) call.resolve(frame.result);
        else call.reject(new DaemonError(frame.error?.code ?? "internal", frame.error?.message ?? "Error"));
        // Let the caller handle the answer before disconnecting.
        queueMicrotask(() => this.leave());
      }
    };
    ws.onerror = () => {};
    ws.onclose = ({ code }) => {
      if (code === CloseCodes.unauthorized) {
        // Removed while it was connected. Otherwise it may be the old address of a tunnel, which now leads to somebody else.
        if (this.status.state === "open") {
          this.drop();
          return this.set({ state: "refused" });
        }
        this.unknown = true;
        return this.next();
      }
      if (code === CloseCodes.protocolMismatch) {
        this.drop();
        return this.set({ state: "incompatible" });
      }
      // It worked until now: the same address first.
      if (this.status.state === "open") {
        this.drop();
        if (this.leaving) return this.leave();
        this.set({ state: "connecting" });
        return this.open();
      }
      this.next();
    };
  }

  /** This address does not answer: the next one, after a pause once they were all tried. */
  private next() {
    this.drop();
    this.at = (this.at + 1) % this.urls.length;
    this.failures++;
    if (this.failures % this.urls.length) return this.open();
    if (this.unknown) return this.set({ state: "refused" });
    const rounds = this.failures / this.urls.length;
    const retryInMs = Math.min(MAX_WAIT_MS, 500 * 2 ** Math.min(rounds, 5));
    this.timer = setTimeout(() => this.connect(), retryInMs);
    this.set({ state: "waiting", retryInMs });
  }
}

/**
 * Gives a key back that this phone no longer uses: with it, a phone can only remove itself. Best
 * effort: the computer may be off, and then the key stays in its list until somebody removes it there.
 */
export function giveKeyBack(target: ClientTarget, opts: ClientOptions, forMs = 15_000): Promise<void> {
  return new Promise((resolve) => {
    const client = new DaemonClient(target, opts);
    const end = () => {
      clearTimeout(timer);
      client.close();
      resolve();
    };
    const timer = setTimeout(end, forMs);
    client.onStatus = ({ state }) => {
      if (state === "open") client.call("devices.remove", { deviceId: target.deviceId }).then(end, end);
      else if (state === "refused") end();
    };
    client.connect();
  });
}
