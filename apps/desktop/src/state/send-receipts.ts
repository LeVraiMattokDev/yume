import { newNonce, type RpcParams, type SendResult } from "@yume/protocol";
import { getT } from "../i18n/index.ts";
import { TransportError, type ConnectionStatus } from "../lib/daemon-client.ts";

type Proof = RpcParams<"threads.receipt">;
interface ReceiptSource {
  call(method: "threads.receipt", params: Proof, timeoutMs: number): Promise<SendResult | null>;
}

/** Anything other than an explicit null or a valid acknowledgement leaves delivery uncertain. */
export async function readReceipt(source: ReceiptSource, { threadId, requestId }: Proof) {
  const receipt = await source.call("threads.receipt", { threadId, requestId }, 120_000);
  if (receipt !== null && receipt?.status !== "started" && receipt?.status !== "queued") throw new Error(getT().connection.daemonError);
  return receipt;
}

export interface SendAction {
  /** An independent control in this thread, such as a particular interactive answer block. */
  key: string;
  /** Only a fixed message or a particular form revision can identify the same action again. */
  intent?: string | symbol;
  current?: () => boolean;
}

interface Attempt {
  requestId: string;
  intent?: SendAction["intent"];
  running?: { connection: ConnectionStatus; intent?: SendAction["intent"]; result: Promise<SendResult> };
}

interface Submission {
  source: ReceiptSource;
  connection: ConnectionStatus;
  connected: () => boolean;
  threadId: string;
  action: SendAction;
  deliver: (requestId?: string) => Promise<SendResult>;
}

/** One computer's actions outside the composer. Retain only IDs, never the submitted content. */
export class ActionReceipts {
  private readonly attempts = new Map<string, Attempt>();

  async send({ source, connection, connected, threadId, action, deliver }: Submission): Promise<SendResult> {
    if (action.current && !action.current()) throw new Error(getT().composer.draftChanged);
    const key = JSON.stringify([threadId, action.key]);
    const previous = this.attempts.get(key);
    if (previous?.running?.connection === connection) {
      if (action.intent !== undefined && action.intent === previous.running.intent) return previous.running.result;
      throw new Error(getT().composer.stashPending);
    }
    if (connection.state !== "open" || !connection.daemon.sendReceipts) {
      if (previous) throw new Error(getT().composer.receiptUnavailable);
      return deliver().catch((error) => {
        if (error instanceof TransportError || !connected()) throw new Error(getT().composer.checkSend);
        throw error;
      });
    }

    const attempt: Attempt = previous
      ? { requestId: previous.requestId, intent: previous.intent }
      : { requestId: newNonce().slice(0, 32), intent: action.intent };
    this.attempts.set(key, attempt);
    const active = () => connected() && this.attempts.get(key) === attempt;
    const check = () => readReceipt(source, { threadId, requestId: attempt.requestId }).catch(() => undefined);
    const verified = (receipt: SendResult | null | undefined) => {
      if (receipt === undefined || !active()) throw new Error(getT().composer.checkSend);
      return receipt;
    };
    const run = async () => {
      if (previous) {
        const receipt = verified(await check());
        const same = action.intent !== undefined && action.intent === previous.intent;
        if (receipt) {
          this.attempts.delete(key);
          if (same) return receipt;
          // A different choice in a form must neither disappear nor be submitted as a retry.
          throw new Error(getT().composer.previousSent);
        }
        if (action.current && !action.current()) {
          this.attempts.delete(key);
          throw new Error(getT().composer.draftChanged);
        }
        if (!same) {
          attempt.requestId = newNonce().slice(0, 32);
          attempt.intent = action.intent;
        }
      }

      try {
        const sent = await deliver(attempt.requestId);
        if (active()) this.attempts.delete(key);
        return sent;
      } catch (error) {
        if (!active()) throw new Error(getT().composer.checkSend);
        if (!(error instanceof TransportError)) {
          this.attempts.delete(key);
          throw error;
        }
        const receipt = verified(await check());
        if (!receipt) throw new Error(getT().composer.notReceived);
        this.attempts.delete(key);
        return receipt;
      }
    };
    const result = run();
    attempt.running = { connection, intent: action.intent, result };
    try {
      return await result;
    } finally {
      delete attempt.running;
    }
  }
}
