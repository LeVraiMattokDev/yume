import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { PiecesContext } from "../lib/pieces.ts";

/**
 * A piece of a conversation, drawn once the reader comes near it. `now`, or anywhere else: right away.
 * Until then it is `height` pixels tall, about, and the search looks for its words in `text`.
 */
export function WhenNear({ className, now, text, height, children }: { className?: string; now: boolean; text: () => string; height: () => number; children: ReactNode }) {
  const pieces = useContext(PiecesContext);
  const [atOnce] = useState(now || !pieces);
  const [drawn, setDrawn] = useState(atOnce);
  const block = useRef<HTMLDivElement>(null);
  const latest = useRef(text);
  latest.current = text;
  useLayoutEffect(() => pieces?.add({ block: block.current!, text: () => latest.current(), drawn: atOnce, draw: () => setDrawn(true) }), [pieces, atOnce]);
  return (
    <div ref={block} className={className} style={drawn ? undefined : { height: height() }}>
      {drawn && children}
    </div>
  );
}
