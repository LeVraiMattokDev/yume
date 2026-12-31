import type { TerminalSession, TerminalSize } from "@yume/protocol";

/** The part of xterm shared by the desktop and headless phone terminals. */
interface Screen {
  readonly cols: number;
  readonly rows: number;
  resize(cols: number, rows: number): void;
  write(text: string, done?: () => void): void;
}

type Frame = { text: string; size?: TerminalSize };

/** Parse both history and live output at the dimensions used by the shared shell. */
export class TerminalOutput {
  private readonly waiting: (Frame | "fit")[] = [];
  private restored = false;
  private parsing = false;
  private stopped = false;

  constructor(
    private readonly screen: Screen,
    private readonly fit: () => void,
    private readonly follow?: (size: TerminalSize) => void,
  ) {}

  get ready() {
    return !this.stopped && this.restored;
  }

  write(text: string, size?: TerminalSize) {
    if (this.stopped) return;
    const last = this.waiting.at(-1);
    // Merge bursts at one size while the previous write is still being parsed.
    if (size && last && last !== "fit" && last.size?.cols === size.cols && last.size.rows === size.rows) {
      last.text += text;
    } else {
      this.waiting.push({ text, size });
    }
    this.drain();
  }

  resize() {
    // The keyboard or panel may change size even before terminal.open answers.
    if (!this.ready || this.waiting.at(-1) === "fit") return;
    this.waiting.push("fit");
    this.drain();
  }

  private drain() {
    if (!this.ready || this.parsing) return;
    while (this.waiting.length) {
      const frame = this.waiting.shift()!;
      if (frame === "fit") {
        this.fit();
        continue;
      }
      const { text, size } = frame;
      if (!size) {
        // A legacy daemon never supplies live dimensions.
        this.screen.write(text);
        continue;
      }
      if (this.screen.cols !== size.cols || this.screen.rows !== size.rows) {
        this.screen.resize(size.cols, size.rows);
        this.follow?.(size);
      }
      if (!text) continue;
      // Resizing before the parser catches up changes the meaning of cursor moves and erases.
      this.parsing = true;
      this.screen.write(text, () => {
        this.parsing = false;
        this.drain();
      });
      return;
    }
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
    this.restored = true;
    this.fit();
    this.drain();
  }

  dispose() {
    this.stopped = true;
    this.waiting.length = 0;
  }
}
