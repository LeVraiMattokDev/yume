import { createHash } from "node:crypto";
import type { RpcParams, SendResult } from "@yume/protocol";
import { RpcError } from "./errors.ts";
import type { Store } from "./store.ts";

export interface SendReceipt {
  requestId: string;
  fingerprint: string;
}

type Send = RpcParams<"threads.send">;

/** Delivery can change from auto to steer precisely because the first attempt was accepted. */
function fingerprint({ requestId, text, design, answerTo, filesOf, attachments }: Send) {
  const hash = createHash("sha256").update(JSON.stringify([requestId, text, design, answerTo, filesOf]));
  for (const { name, mime, dataBase64 } of attachments ?? []) {
    // Avoid stringifying another copy of a potentially large attachment.
    hash.update(JSON.stringify([name, mime, dataBase64.length])).update(dataBase64);
  }
  return hash.digest("hex");
}

/** Cover the asynchronous worktree restore too. After acceptance SQLite holds the receipt. */
export class SendReceipts {
  private pending = new Map<string, { fingerprint: string; result: Promise<SendResult> }>();

  constructor(private readonly store: Store) {}

  async read({ threadId, requestId }: RpcParams<"threads.receipt">) {
    const current = this.pending.get(requestId + threadId);
    if (current) await current.result.catch(() => {});
    return this.store.receipt(threadId, requestId)?.result ?? null;
  }

  async send(params: Send, accept: (receipt?: SendReceipt) => Promise<SendResult>): Promise<SendResult> {
    const { requestId, threadId } = params;
    if (!requestId) return accept();
    // Request IDs have a fixed length. A thread can be imported with an arbitrary id.
    const key = requestId + threadId;
    const digest = fingerprint(params);
    const previous = this.pending.get(key) ?? this.store.receipt(threadId, requestId);
    if (previous) {
      if (previous.fingerprint !== digest) throw new RpcError("conflict", "This request id was used for a different message");
      return previous.result;
    }
    const result = accept({ requestId, fingerprint: digest });
    this.pending.set(key, { fingerprint: digest, result });
    try {
      return await result;
    } finally {
      this.pending.delete(key);
    }
  }
}
