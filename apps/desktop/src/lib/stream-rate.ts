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
