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
  private readonly waiting: (Frame | "fit" | (() => void))[] = [];
  private liveSize = false;
  private opening = true;
  private firstFit?: Promise<void>;
  private restored = false;
  private parsing = false;
  private stopped = false;

  constructor(
    private readonly screen: Screen,
    private readonly fit: (opening: boolean) => void | Promise<void>,
    private readonly follow?: (size: TerminalSize) => void,
  ) {}

  get ready() {
    return !this.stopped && this.restored && !this.opening;
  }

  write(text: string, size?: TerminalSize) {
    if (this.stopped) return;
    if (size) this.liveSize = true;
    const last = this.waiting.at(-1);
    // Merge bursts at one size while the previous write is still being parsed.
    if (typeof last === "object" && last.size?.cols === size?.cols && last.size?.rows === size?.rows) {
      last.text += text;
    } else {
      this.waiting.push({ text, size });
    }
    this.drain();
  }

  /** Wait for the output preceding a resize reply, including the actual grid sent by the daemon. */
  confirmSize(size: TerminalSize): Promise<void> {
    if (this.stopped) return Promise.resolve();
    // Older daemons only return an acknowledgement. Newer ones also broadcast each
    // change, so replaying the requested size could undo another viewer's resize.
    if (!this.liveSize) this.waiting.push({ text: "", size });
    return new Promise<void>((done) => {
      this.waiting.push(done);
      this.drain();
    });
  }

  resize() {
    // The keyboard or panel may change size even before terminal.open answers.
    if (!this.restored || this.stopped || this.waiting.at(-1) === "fit") return;
    this.waiting.push("fit");
    this.drain();
  }

  private fitScreen() {
    const change = this.fit(this.opening);
    if (this.opening && change) this.firstFit = change;
  }

  private drain() {
    if (!this.restored || this.stopped || this.parsing) return;
    while (this.waiting.length) {
      const frame = this.waiting.shift()!;
      if (typeof frame === "function") {
        frame();
        continue;
      }
      if (frame === "fit") {
        this.fitScreen();
        continue;
      }
      const { text, size } = frame;
      if (size && (this.screen.cols !== size.cols || this.screen.rows !== size.rows)) {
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
    this.fitScreen();
    this.drain();
    // Keep input disabled if the viewport changed before terminal.open answered.
    while (this.firstFit && !this.stopped) {
      const change = this.firstFit;
      this.firstFit = undefined;
      await change;
    }
    this.opening = false;
  }

  dispose() {
    this.stopped = true;
    for (const frame of this.waiting) if (typeof frame === "function") frame();
    this.waiting.length = 0;
  }
}
