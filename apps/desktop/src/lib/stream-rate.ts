import type { DaemonEvent } from "@yume/protocol";

const WINDOW_MS = 2_000;
const WARMUP_MS = 400;

/** Estimate from streamed text only. The first chunk has no known start time. */
export class StreamRate {
  private samples: { at: number; chars: number }[] = [];

  add(text: string, at: number) {
    if (!text) return;
    const last = this.samples.at(-1);
    if (last && at - last.at >= WINDOW_MS) this.reset();
    const chars = (this.samples.at(-1)?.chars ?? 0) + Array.from(text).length;
    this.samples.push({ at, chars });
    while (this.samples.length > 1 && this.samples[0]!.at < at - WINDOW_MS) this.samples.shift();
  }

  reset() {
    this.samples = [];
  }

  read(now: number): number | null {
    const first = this.samples[0];
    const last = this.samples.at(-1);
    if (!first || !last || now - last.at >= WINDOW_MS) return null;
    const elapsed = last.at - first.at;
    if (elapsed < WARMUP_MS) return null;
    // Roughly four characters per token. Never used for billing or context.
    return ((last.chars - first.chars) / 4) * (1000 / elapsed);
  }
}

type Subscribe = (listener: (event: DaemonEvent) => void) => () => void;

/** Keep the subscription independent of React so each client uses its own runtime. */
export function watchReply(messageId: string, subscribe: Subscribe, update: (rate: number | null) => void) {
  const stream = new StreamRate();
  const unsubscribe = subscribe((e) => {
    if (!("messageId" in e) || e.messageId !== messageId) return;
    if (e.type === "message.delta") stream.add(e.text, performance.now());
    if (e.type === "message.part" && e.part.kind === "tool") {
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
