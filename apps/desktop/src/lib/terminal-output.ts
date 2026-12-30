import type { TerminalSession } from "@yume/protocol";

/** The part of xterm shared by the desktop and headless phone terminals. */
interface Screen {
  readonly cols: number;
  readonly rows: number;
  resize(cols: number, rows: number): void;
  write(text: string, done?: () => void): void;
}

/** Replay output at the sizes the shell saw, then fit the current viewport and resume live output. */
export class TerminalOutput {
  private waiting: string[] | null = [];
  private stopped = false;

  constructor(private readonly screen: Screen, private readonly fit: () => void) {}

  get ready() {
    return !this.stopped && !this.waiting;
  }

  write(text: string) {
    if (this.stopped) return;
    if (this.waiting) this.waiting.push(text);
    else this.screen.write(text);
  }

  resize() {
    // The keyboard or panel may change size even before terminal.open answers.
    if (this.ready) this.fit();
  }

  async restore({ backlog, sizes }: Pick<TerminalSession, "backlog" | "sizes">) {
    const screen = this.screen;
    let from = 0;
    for (const { cols, rows, length } of sizes ?? [{ cols: screen.cols, rows: screen.rows, length: backlog.length }]) {
      if (this.stopped) return;
      screen.resize(cols, rows);
      if (!length) continue;
      const part = backlog.slice(from, from + length);
      from += length;
      // xterm parses asynchronously. Resizing earlier would reflow the previous part at the wrong width.
      await new Promise<void>((done) => screen.write(part, done));
    }
    if (this.stopped) return;
    const waiting = this.waiting;
    this.waiting = null;
    this.fit();
    for (const part of waiting ?? []) screen.write(part);
  }

  dispose() {
    this.stopped = true;
    this.waiting = null;
  }
}
