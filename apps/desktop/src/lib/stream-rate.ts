import type { DaemonEvent } from "@yume/protocol";

const WINDOW_MS = 3_000;
const IDLE_MS = 2_000;
const WARMUP_MS = 400;

/** Lightweight approximation checked against o200k_base on prose and source code.
 * Count runs over the joined window, so transport chunk boundaries never split words. */
export function estimateTokens(text: string) {
  const count = (pattern: RegExp) => text.match(pattern)?.length ?? 0;
  return count(/[a-z]/gi) * 0.2 + count(/[^\x00-\x7f]/gu) * 0.55
    + count(/[0-9]/g) / 3 + count(/[0-9]+/g) * 0.35
    + count(/[!-/:-@[-`{-~]/g) * 0.6 + count(/\s+/g) * 0.25
    + count(/\n/g) * 0.25 + count(/[a-z][A-Z]/g) * 0.2;
}

/** Estimate from streamed text only. The first chunk has no known start time. */
export class StreamRate {
  private samples: { at: number; text: string }[] = [];

  add(text: string, at: number) {
    if (!text) return;
    const last = this.samples.at(-1);
    if (last && at - last.at >= IDLE_MS) this.reset();
    if (last && last.at === at) last.text += text;
    else this.samples.push({ at, text });
    while (this.samples.length > 1 && this.samples[0]!.at < at - WINDOW_MS) this.samples.shift();
  }

  reset() {
    this.samples = [];
  }

  read(now: number): number | null {
    const first = this.samples[0];
    const last = this.samples.at(-1);
    if (!first || !last || now - last.at >= IDLE_MS) return null;
    const elapsed = last.at - first.at;
    if (elapsed < WARMUP_MS) return null;
    const text = this.samples.slice(1).map((sample) => sample.text).join("");
    return estimateTokens(text) * (1000 / elapsed);
  }
}

type Subscribe = (listener: (event: DaemonEvent) => void) => () => void;

/** Keep the subscription independent of React so each client uses its own runtime. */
export function watchReply(messageId: string, subscribe: Subscribe, update: (rate: number | null) => void) {
  const stream = new StreamRate();
  const unsubscribe = subscribe((e) => {
    if (!("messageId" in e) || e.messageId !== messageId) return;
    if (e.type === "message.delta") stream.add(e.text, performance.now());
    if (e.type === "message.part" && (e.part.kind === "tool" || e.part.kind === "approval")) {
      stream.reset();
      update(null);
    }
  });
  const timer = setInterval(() => update(stream.read(performance.now())), 250);
  return () => {
    unsubscribe();
    clearInterval(timer);
  };
}
