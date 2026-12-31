import { useRef, useState, type RefObject } from "react";
import { cx } from "@yume/ui";

const MIN = 0.15;
const MAX = 0.85;
const STEP = 0.04;

export function clampSplit(value: number): number {
  return Math.min(MAX, Math.max(MIN, value));
}

function read(key: string): number | null {
  try {
    const saved = Number(localStorage.getItem(key));
    return Number.isFinite(saved) && saved > 0 ? clampSplit(saved) : null;
  } catch {
    return null;
  }
}

/** Share of an area given to its first part (top or left), remembered under `key`. */
export function useSplit(key: string, fallback: number) {
  const [saved, setSaved] = useState(() => read(key));
  const [preview, setPreview] = useState<number | null>(null);
  const save = (next: number | null) => {
    const v = next === null ? null : clampSplit(next);
    setSaved(v);
    setPreview(null);
    try {
      if (v === null) localStorage.removeItem(key);
      else localStorage.setItem(key, String(Math.round(v * 1000) / 1000));
    } catch {
      // storage unavailable: the split is not remembered
    }
  };
  return {
    value: preview ?? saved ?? clampSplit(fallback),
    setValue: (v: number) => setPreview(clampSplit(v)),
    cancel: () => setPreview(null),
    save,
    reset: () => save(null),
  };
}

/**
 * Bar between a list and its preview (`axis="y"`), or between two columns (`axis="x"`), same behavior as
 * the tools panel edge: drag it, arrow keys when focused, double click for the default size.
 */
export function SplitHandle({
  container,
  split,
  label,
  axis = "y",
}: {
  container: RefObject<HTMLElement | null>;
  split: ReturnType<typeof useSplit>;
  label: string;
  axis?: "x" | "y";
}) {
  const drag = useRef<{ start: number; length: number; value: number; pointer: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const position = (e: { clientX: number; clientY: number }) => axis === "x" ? e.clientX : e.clientY;
  const cancel = () => {
    drag.current = null;
    split.cancel();
    setDragging(false);
  };

  return (
    <div
      role="separator"
      aria-orientation={axis === "x" ? "vertical" : "horizontal"}
      aria-label={label}
      aria-valuenow={Math.round(split.value * 100)}
      aria-valuemin={MIN * 100}
      aria-valuemax={MAX * 100}
      tabIndex={0}
      title={label}
      onPointerDown={(e) => {
        if (e.button !== 0 || drag.current) return;
        const box = container.current?.getBoundingClientRect();
        if (!box?.height || !box.width) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { start: position(e), length: axis === "x" ? box.width : box.height, value: split.value, pointer: e.pointerId };
        setDragging(true);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d?.pointer === e.pointerId) split.setValue(d.value + (position(e) - d.start) / d.length);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        if (!d || d.pointer !== e.pointerId) return;
        const next = clampSplit(d.value + (position(e) - d.start) / d.length);
        if (next === d.value) return cancel();
        split.save(next);
        drag.current = null;
        setDragging(false);
      }}
      onLostPointerCapture={(e) => { if (drag.current?.pointer === e.pointerId) cancel(); }}
      onDoubleClick={() => split.reset()}
      onKeyDown={(e) => {
        if (e.key === (axis === "x" ? "ArrowLeft" : "ArrowUp")) split.save(split.value - STEP);
        else if (e.key === (axis === "x" ? "ArrowRight" : "ArrowDown")) split.save(split.value + STEP);
        else return;
        e.preventDefault();
      }}
      className={cx("group relative z-20 flex shrink-0 touch-none items-center justify-center outline-none", axis === "x" ? "-mx-1.5 w-3 cursor-col-resize" : "-my-1.5 h-3 cursor-row-resize")}
    >
      <span
        className={cx(
          "rounded-full transition-colors",
          axis === "x" ? "h-12 w-1" : "h-1 w-12",
          dragging ? "bg-sky" : "bg-transparent group-hover:bg-cloud-shade group-focus-visible:bg-glow pointer-coarse:bg-cloud-shade",
        )}
      />
    </div>
  );
}
