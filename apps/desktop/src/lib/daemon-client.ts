import {
  CloseCodes,
  newNonce,
  PROTOCOL_VERSION,
  proofOf,
  type DaemonEvent,
  type DaemonInfo,
  type ProofFrame,
  type RpcMethod,
  type RpcParams,
  type RpcResult,
  type ServerFrame,
} from "@yume/protocol";
import { getT } from "../i18n/index.ts";

export type ConnectionStatus =
  | { state: "idle" }
  | { state: "connecting"; attempt: number }
  | { state: "open"; daemon: DaemonInfo }
  | { state: "closed"; reason: string; retryInMs: number | null };

export interface ConnectionTarget {
  url: string;
  token: string;
}

/** A request left this client but its reply never arrived. The daemon may have applied it. */
export class TransportError extends Error {
  override name = "TransportError";
}

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

/**
 * Daemon WebSocket client: auth (the token is never sent, both sides prove they know it), typed RPC, events, reconnect with backoff.
 * Same for local (Tauri / browser) and remote (wss://) daemons.
 */
export class DaemonClient {
  private ws: WebSocket | null = null;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private attempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private eventListeners = new Set<(e: DaemonEvent) => void>();
  private statusListeners = new Set<(s: ConnectionStatus) => void>();
  private openListeners = new Set<() => void>();
  status: ConnectionStatus = { state: "idle" };

  constructor(private target: ConnectionTarget) {}

  connect() {
    this.stopped = false;
    this.open();
  }

  close() {
    if (this.stopped) return;
    this.stopped = true;
    this.retireSocket();
    if (this.status.state !== "closed" || this.status.retryInMs !== null) {
      this.setStatus({ state: "closed", reason: getT().connection.disconnected, retryInMs: null });
    }
  }

  /** A phone back from the background: retries now, and drops a socket that no longer answers. */
  wake(patience = 4000) {
    if (this.stopped) return;
    if (this.status.state === "open") {
      const ws = this.ws;
      this.call("daemon.info", {}, patience).catch(() => {
        // A close or another wake check may already have retired this socket.
        if (this.ws === ws && this.status.state === "open") this.reopen();
      });
      return;
    }
    // A try made before the network was back can hang for a minute.
    if (this.status.state === "connecting" || (this.status.state === "closed" && this.status.retryInMs !== null)) this.reopen();
  }

  /** A computer that falls asleep closes nothing: a connection that waits for no answer is asked for one. */
  check() {
    if (this.pending.size === 0) this.wake(10_000);
  }

  private reopen() {
    if (this.stopped) return;
    this.retireSocket();
    this.attempt = 0;
    this.open();
  }

  private retireSocket() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    const stale = this.ws;
    this.ws = null;
    // A dead socket can take minutes to say it closed: it is not waited for.
    if (stale) {
      stale.onopen = stale.onmessage = stale.onclose = null;
      stale.close();
    }
    this.dropPending();
  }

  private dropPending() {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new TransportError(getT().connection.closed));
    }
    this.pending.clear();
  }

  onEvent(fn: (e: DaemonEvent) => void) {
    this.eventListeners.add(fn);
    return () => this.eventListeners.delete(fn);
  }

  onStatus(fn: (s: ConnectionStatus) => void) {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  /** Called on every authenticated (re)connection: the app reloads its state. */
  onOpen(fn: () => void) {
    this.openListeners.add(fn);
    return () => this.openListeners.delete(fn);
  }

  call<M extends RpcMethod>(method: M, params: RpcParams<M>, timeoutMs = 30_000): Promise<RpcResult<M>> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN || this.status.state !== "open") {
      return Promise.reject(new Error(getT().connection.notConnected));
    }
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new TransportError(getT().connection.timedOut(method)));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      try {
        ws.send(JSON.stringify({ t: "req", id, method, params }));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  private setStatus(s: ConnectionStatus) {
    this.status = s;
    for (const fn of this.statusListeners) fn(s);
  }

  private open() {
    this.attempt++;
    this.setStatus({ state: "connecting", attempt: this.attempt });
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.target.url);
    } catch (err) {
      this.scheduleRetry(String(err));
      return;
    }
    this.ws = ws;

    const nonce = newNonce();
    /** Null until the daemon has answered, false when it does not know the token. */
    let proven: boolean | null = null;
    ws.onopen = () => ws.send(JSON.stringify({ t: "challenge", nonce }));
    const signIn = async (frame: ProofFrame) => {
      const { token } = this.target;
      proven = frame.proof === (await proofOf(token, `daemon:${nonce}`));
      if (!proven) return ws.close();
      ws.send(JSON.stringify({ t: "auth", proof: await proofOf(token, `client:${nonce}:${frame.nonce}`), client: "yume-desktop", protocol: PROTOCOL_VERSION }));
    };
    ws.onmessage = (msg) => {
      let frame: ServerFrame;
      try {
        frame = JSON.parse(String(msg.data)) as ServerFrame;
      } catch {
        return;
      }
      if (frame.t === "proof") {
        signIn(frame).catch(() => ws.close());
      } else if (!proven) {
        return;
      } else if (frame.t === "hello") {
        this.attempt = 0;
        this.setStatus({ state: "open", daemon: frame.daemon });
        for (const fn of this.openListeners) fn();
      } else if (frame.t === "res") {
        const p = this.pending.get(frame.id);
        if (!p) return;
        this.pending.delete(frame.id);
        clearTimeout(p.timer);
        if (frame.ok) p.resolve(frame.result);
        else p.reject(new Error(frame.error?.message ?? getT().connection.daemonError));
      } else if (frame.t === "evt") {
        for (const fn of this.eventListeners) fn(frame.event);
      }
    };
    ws.onclose = (ev) => {
      this.dropPending();
      if (this.stopped) {
        this.setStatus({ state: "closed", reason: getT().connection.disconnected, retryInMs: null });
        return;
      }
      // An older daemon refuses the challenge: it wants the token itself.
      if (proven === null && ev.code === CloseCodes.unauthorized) {
        this.setStatus({ state: "closed", reason: getT().connection.incompatible, retryInMs: null });
        return;
      }
      if (proven === false || ev.code === CloseCodes.unauthorized) {
        this.setStatus({ state: "closed", reason: getT().connection.tokenRejected, retryInMs: null });
        return;
      }
      if (ev.code === CloseCodes.protocolMismatch) {
        this.setStatus({ state: "closed", reason: getT().connection.incompatible, retryInMs: null });
        return;
      }
      this.scheduleRetry(getT().connection.unreachable);
    };
  }

  private scheduleRetry(reason: string) {
    const delay = Math.min(10_000, 500 * 2 ** Math.min(this.attempt, 5));
    // Armed first: a listener may close the client for good.
    this.retryTimer = setTimeout(() => this.open(), delay);
    this.setStatus({ state: "closed", reason, retryInMs: delay });
  }
}

/** Whether a call failed because the daemon is older than the app and does not know it. */
export function unknownMethod(error: unknown): boolean {
  return /unknown method/i.test(error instanceof Error ? error.message : String(error));
}
