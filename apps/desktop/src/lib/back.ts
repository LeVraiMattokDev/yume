import { useEffect, useRef } from "react";
import { isPhone, touchOnly } from "./phone.ts";

/** What stands over the list of threads on a phone, from the open thread to the menu in front: how each closes. */
const layers: (() => void)[] = [];

/** From a step back of our own to its event. */
let stepping = false;

/** Layers that were open at the current entry of the history. */
const depth = () => (window.history.state as { layers?: number } | null)?.layers ?? 0;

/** Leaves one entry per layer. Never at once: what closes often opens something else, which takes its entry over. */
function settle() {
  if (stepping) return;
  const extra = depth() - layers.length;
  if (extra > 0) {
    stepping = true;
    window.history.go(-extra);
  }
  for (let at = depth(); at < layers.length; at++) window.history.pushState({ layers: at + 1 }, "");
}

function onBack() {
  if (stepping) stepping = false;
  else for (const close of layers.slice(depth()).reverse()) close();
  // What asks before it closes is still there: it gets its entry back.
  setTimeout(settle);
}

/** Something came in front: the back gesture closes it. Returns what to call once it is gone. */
export function cover(close: () => void) {
  window.addEventListener("popstate", onBack);
  layers.push(close);
  setTimeout(settle);
  return () => {
    layers.splice(layers.indexOf(close), 1);
    setTimeout(settle);
  };
}

/** On a phone or a tablet, the back gesture (or button) closes this while it is open, before what it covers. */
export function useBack(open: boolean, close: () => void) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (open && (isPhone() || touchOnly())) return cover(() => latest.current());
  }, [open]);
}
