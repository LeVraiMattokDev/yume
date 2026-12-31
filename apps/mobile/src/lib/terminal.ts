import type { IBufferCell, Terminal } from "@xterm/headless";
import { terminalTarget, type TerminalTarget } from "@yume/desktop/src/lib/terminal-sessions.ts";
import { resumeTerminal } from "@yume/desktop/src/lib/terminal-tabs.ts";
import type { DaemonEvent, TerminalSize, TerminalSummary } from "@yume/protocol";

export function discoverTerminal(live: TerminalSummary[] | null, previous: TerminalTarget | null) {
  return previous ? resumeTerminal(live, previous) : terminalTarget(live, null);
}

/** Skip the tab bar for a single shell. A downgrade needs an explicit choice to return to slot one. */
export function terminalChoices(live: TerminalSummary[] | null, slot: number, exited: boolean) {
  if (!live) return exited && slot !== 1 ? [{ slot: 1, terminalId: null, shell: "" }] : [];
  return live.some((item) => item.slot !== slot) || exited ? live : [];
}

/** Output before the open reply is in the backlog. An exit before that reply still counts. */
export class TerminalEvents {
  private opening: Set<string> | null = new Set();
  private id: string | null = null;

  constructor(
    private readonly threadId: string,
    private readonly write: (text: string, size?: TerminalSize) => void,
    private readonly exit: () => void,
  ) {}

  get terminalId() {
    return this.id;
  }

  attach(id: string) {
    if (!this.opening) return false;
    const exited = this.opening.has(id);
    this.opening = null;
    if (exited) this.exit();
    else this.id = id;
    return !exited;
  }

  detach() {
    this.opening = null;
    this.id = null;
  }

  receive(event: DaemonEvent) {
    if ((event.type !== "terminal.data" && event.type !== "terminal.exit") || event.threadId !== this.threadId) return;
    if (event.type === "terminal.exit") this.opening?.add(event.terminalId);
    if (event.terminalId !== this.id) return;
    if (event.type === "terminal.data") this.write(event.data, event.size);
    else {
      this.detach();
      this.exit();
    }
  }
}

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
  private generation = 0;
  private slot = 1;
  private readonly drafts = new Map<number, string>();
  private readonly shells = new Map<number, string>();

  constructor(
    private readonly update: (next: typeof EMPTY_INPUT) => void,
    private readonly failed: (error: unknown) => void,
  ) {}

  private patch(changes: Partial<typeof EMPTY_INPUT>) {
    this.state = { ...this.state, ...changes };
    this.update(this.state);
  }

  connect(write: ((data: string) => Promise<unknown>) | null, terminalId?: string, confirmed = false) {
    this.generation++;
    if (write && terminalId) {
      // The line may have changed while the shell was opening. Never silently change its owner.
      if (!confirmed && this.shells.has(this.slot) && this.needsConfirmation(this.slot, terminalId)) {
        this.write = null;
        this.patch({ ready: false, pending: false });
        return false;
      }
      this.shells.set(this.slot, terminalId);
    }
    this.write = write;
    this.patch({ ready: !!write, pending: false });
    return true;
  }

  /** Unsent lines never follow a tab switch. Nothing is written to storage or sent on reconnect. */
  select(slot: number) {
    this.generation++;
    this.write = null;
    this.drafts.set(this.slot, this.state.typed);
    this.slot = slot;
    this.patch({ typed: this.drafts.get(slot) ?? "", ready: false, pending: false });
  }

  /** A replacement can have the same number without being the shell the line was typed for. */
  needsConfirmation(slot: number, terminalId: string | null) {
    const text = this.slot === slot ? this.state.typed : this.drafts.get(slot);
    return Boolean(text && this.shells.get(slot) !== terminalId);
  }

  type(typed: string) {
    this.patch({ typed });
  }

  async press(key: keyof typeof KEYS) {
    const write = this.write;
    const generation = this.generation;
    const { typed, pending } = this.state;
    const line = key === "enter" || key === "tab";
    // Control keys, especially Ctrl+C, still work during a slow send.
    if (!write || (line && pending)) return;
    if (line) this.patch({ pending: true });
    try {
      await write((line ? typed : "") + KEYS[key]);
      if (this.generation === generation && line && this.state.typed === typed) this.patch({ typed: "" });
    } catch (error) {
      if (this.generation === generation) this.failed(error);
    } finally {
      if (this.generation === generation && line) this.patch({ pending: false });
    }
  }
}
