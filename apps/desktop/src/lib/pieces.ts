import { createContext, useEffect, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { distanceToView, mayHold, NEAR_PX, scrollToRange } from "./find.ts";
import { isPhone } from "./phone.ts";

/** Nothing moved for this long: the reader has stopped. */
const STILL_MS = 120;
/** Pieces drawn in a row for a search: the page answers in between. */
const AT_ONCE = 15;

interface Piece {
  block: HTMLElement;
  /** What can be found in it. */
  text: () => string;
  drawn: boolean;
  draw: () => void;
}

/**
 * What a conversation is made of, from top to bottom. A piece nobody came near yet is not drawn: all at
 * once, those of a long thread take seconds. The browser skips the ones the reader left: thousands of
 * lines would weigh on everything that moves.
 */
export class Pieces {
  private readonly pieces = new Set<Piece>();
  /** How much taller what is above the view became. A margin hides it until the box stands still: moving the box stops its scrolling. */
  private grown = 0;

  /** `box`: what scrolls, around one element. */
  constructor(private readonly box: RefObject<HTMLElement | null>) {}

  add(piece: Piece) {
    this.pieces.add(piece);
    return () => void this.pieces.delete(piece);
  }

  /** Draws what is around the view. */
  drawAround() {
    // Pieces can turn out much shorter than expected: the next ones come near then.
    for (let near = this.undrawn(NEAR_PX); near.length; near = this.undrawn(NEAR_PX)) this.draw(near);
    this.land();
  }

  /** Draws what may hold these words in a message. */
  drawIn(message: HTMLElement, words: string) {
    this.draw(this.undrawn().filter(({ block, text }) => message.contains(block) && mayHold(text(), words)));
    this.land();
  }

  /** Draws the closest pieces that may hold these words. True while others are left. */
  drawMatches(words: string): boolean {
    const found = this.undrawn().filter(({ text }) => mayHold(text(), words));
    const closest = new Set(found.toSorted((a, b) => distanceToView(a.block) - distanceToView(b.block)).slice(0, AT_ONCE));
    this.draw(found.filter((piece) => closest.has(piece)));
    this.sortOut();
    return found.length > AT_ONCE;
  }

  /** Brings a match to the middle of the view, among drawn pieces. */
  show(match: Range, behavior?: ScrollBehavior) {
    this.drawAround();
    scrollToRange(match, behavior);
    this.drawAround();
  }

  /** Follows the reader, and what opens or closes in the conversation. */
  watch() {
    const box = this.box.current!;
    let last = box.scrollTop;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      timer ??= setTimeout(() => {
        timer = undefined;
        this.drawAround();
        this.sortOut();
        this.land();
      }, STILL_MS);
    };
    const onScroll = () => {
      const moved = Math.abs(box.scrollTop - last);
      last = box.scrollTop;
      clearTimeout(timer);
      timer = undefined;
      soon();
      // On the way to the other end of the thread, nobody reads.
      if (moved < box.clientHeight / 2) this.draw(this.undrawn(0));
    };
    const resized = new ResizeObserver(soon);
    resized.observe(box);
    resized.observe(box.firstElementChild!);
    box.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      clearTimeout(timer);
      resized.disconnect();
      box.removeEventListener("scroll", onScroll);
    };
  }

  private undrawn = (within = Infinity) => [...this.pieces].filter(({ drawn, block }) => !drawn && distanceToView(block) <= within);

  private draw(pieces: Piece[]) {
    if (!pieces.length) return;
    this.keepView(pieces, () =>
      flushSync(() => {
        for (const piece of pieces) {
          piece.drawn = true;
          piece.draw();
        }
      }),
    );
  }

  /** Far from the view, a piece keeps its height and the browser skips it. Not near it: what sticks out of the piece would be cut. */
  private sortOut() {
    const moving = [...this.pieces].flatMap((piece) => {
      const { block, drawn } = piece;
      const far = distanceToView(block) > NEAR_PX;
      return drawn && far !== (block.style.contentVisibility === "auto") ? [{ block, far, height: block.getBoundingClientRect().height }] : [];
    });
    if (!moving.length) return;
    this.keepView(moving, () => {
      for (const { block, far, height } of moving) {
        block.style.contentVisibility = far ? "auto" : "";
        block.style.containIntrinsicHeight = far ? `auto ${height}px` : "";
      }
    });
  }

  /** What the reader sees stays in place: only what is above the lowest of these pieces moves. */
  private keepView(pieces: { block: HTMLElement }[], change: () => void) {
    const { top } = this.box.current!.getBoundingClientRect();
    const above = pieces.findLast(({ block }) => block.getBoundingClientRect().top < top)?.block;
    const end = above?.getBoundingClientRect().bottom ?? 0;
    change();
    if (!above) return;
    this.grown += above.getBoundingClientRect().bottom - end;
    this.setMargin(-this.grown);
  }

  private setMargin(px: number) {
    (this.box.current!.firstElementChild as HTMLElement).style.marginTop = px ? `${px}px` : "";
  }

  /** The box takes over from the margin. */
  private land() {
    const box = this.box.current;
    if (!box || !this.grown) return;
    this.setMargin(0);
    // Who went all the way up stays there.
    if (box.scrollTop > 0) box.scrollTop += this.grown;
    this.grown = 0;
  }
}

/** Around the messages whose pieces can wait. */
export const PiecesContext = createContext<Pieces | null>(null);

export function usePieces(box: RefObject<HTMLElement | null>): Pieces {
  const [pieces] = useState(() => new Pieces(box));
  useEffect(() => pieces.watch(), [pieces]);
  return pieces;
}

/** About how tall a text is once drawn: its long lines wrap. */
export function textHeight(text: string): number {
  const perLine = isPhone() ? 45 : 95;
  return text.split("\n").reduce((height, line) => height + (line.trim() ? Math.ceil(line.length / perLine) * 25 : 10), 0);
}
