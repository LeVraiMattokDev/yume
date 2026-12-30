import type { IBufferCell, Terminal } from "@xterm/headless";

/** A run of characters that look the same. */
export interface Run {
  text: string;
  /** Null: the color of the theme. */
  color: string | null;
  background: string | null;
  bold: boolean;
  dim: boolean;
  underline: boolean;
}

/** The colors of the desktop terminal: gouache on a night sky. */
const ANSI = ["#0b1d45", "#e0705c", "#79b98e", "#e8b14a", "#7fa6e6", "#b99ad8", "#7cc3cf", "#d7e1f4", "#5d74a6", "#f08c78", "#97d1a9", "#f5c25a", "#a3c0f0", "#cdb3e6", "#9fd6df", "#ffffff"];
const LEVELS = [0, 95, 135, 175, 215, 255];
const hex = (r: number, g: number, b: number) => `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;

/** Color of the 256 color palette. */
export function paletteColor(n: number): string {
  if (n < 16) return ANSI[n]!;
  if (n >= 232) return hex(8 + (n - 232) * 10, 8 + (n - 232) * 10, 8 + (n - 232) * 10);
  const i = n - 16;
  return hex(LEVELS[Math.floor(i / 36)]!, LEVELS[Math.floor(i / 6) % 6]!, LEVELS[i % 6]!);
}

const rgb = (n: number) => `#${n.toString(16).padStart(6, "0")}`;
const colorOf = (n: number, isRgb: boolean, isPalette: boolean) => (isRgb ? rgb(n) : isPalette ? paletteColor(n) : null);

const same = (a: Run, b: Run) => a.color === b.color && a.background === b.background && a.bold === b.bold && a.dim === b.dim && a.underline === b.underline;

/** `night` and `ink`: background and text of the theme, swapped where the program asks for reversed colors. */
export function runsOf(term: Terminal, row: number, { night, ink, cursor }: { night: string; ink: string; cursor: string }): Run[] {
  const buffer = term.buffer.active;
  const line = buffer.getLine(row);
  if (!line) return [];
  const cursorAt = row === buffer.baseY + buffer.cursorY ? buffer.cursorX : -1;
  const runs: Run[] = [];
  let cell: IBufferCell | undefined;
  for (let x = 0; x < line.length; x++) {
    cell = line.getCell(x, cell);
    // The second half of a wide character.
    if (!cell || cell.getWidth() === 0) continue;
    let color = colorOf(cell.getFgColor(), cell.isFgRGB(), cell.isFgPalette());
    let background = colorOf(cell.getBgColor(), cell.isBgRGB(), cell.isBgPalette());
    if (cell.isInverse()) [color, background] = [background ?? night, color ?? ink];
    if (x === cursorAt) [color, background] = [night, cursor];
    const run: Run = { text: cell.isInvisible() ? " " : cell.getChars() || " ", color, background, bold: Boolean(cell.isBold()), dim: Boolean(cell.isDim()), underline: Boolean(cell.isUnderline()) };
    const last = runs.at(-1);
    if (last && same(last, run)) last.text += run.text;
    else runs.push(run);
  }
  // The empty end of the line, unless it is colored.
  const last = runs.at(-1);
  if (last && !last.background) {
    last.text = last.text.trimEnd();
    if (!last.text) runs.pop();
  }
  return runs;
}

/** Keys a phone keyboard does not have, as a terminal sends them. */
export const KEYS = { escape: "\x1b", tab: "\t", ctrlC: "\x03", ctrlD: "\x04", up: "\x1b[A", down: "\x1b[B", right: "\x1b[C", left: "\x1b[D", enter: "\r" } as const;

export const EMPTY_INPUT = { typed: "", ready: false, pending: false };

/** Enter and Tab take the current line. Only the shell that accepted it can clear the field. */
export class TerminalInput {
  private state = EMPTY_INPUT;
  private write: ((data: string) => Promise<unknown>) | null = null;

  constructor(
    private readonly update: (next: typeof EMPTY_INPUT) => void,
    private readonly failed: (error: unknown) => void,
  ) {}

  private patch(changes: Partial<typeof EMPTY_INPUT>) {
    this.state = { ...this.state, ...changes };
    this.update(this.state);
  }

  connect(write: ((data: string) => Promise<unknown>) | null) {
    this.write = write;
    this.patch({ ready: !!write, pending: false });
  }

  type(typed: string) {
    this.patch({ typed });
  }

  async press(key: keyof typeof KEYS) {
    const write = this.write;
    const { typed, pending } = this.state;
    const line = key === "enter" || key === "tab";
    // Control keys, especially Ctrl+C, still work during a slow send.
    if (!write || (line && pending)) return;
    if (line) this.patch({ pending: true });
    try {
      await write((line ? typed : "") + KEYS[key]);
      if (this.write === write && line && this.state.typed === typed) this.patch({ typed: "" });
    } catch (error) {
      if (this.write === write) this.failed(error);
    } finally {
      if (this.write === write && line) this.patch({ pending: false });
    }
  }
}
