import { useRef, useState, type RefObject } from "react";
import { cx } from "@yume/ui";

const MIN = 0.15;
const MAX = 0.85;
const STEP = 0.04;

export function clampSplit(value: number): number {
  return Math.min(MAX, Math.max(MIN, value));
}

function read(key: string, fallback: number): number {
  try {
    const saved = Number(localStorage.getItem(key));
    return Number.isFinite(saved) && saved > 0 ? clampSplit(saved) : fallback;
  } catch {
    return fallback;
  }
}

/** Share of an area given to its first part (top or left), remembered under `key`. */
export function useSplit(key: string, fallback: number) {
  const [value, setValue] = useState(() => read(key, fallback));
  const save = (next: number) => {
    const v = clampSplit(next);
    setValue(v);
    try {
      localStorage.setItem(key, String(Math.round(v * 1000) / 1000));
    } catch {
      // storage unavailable: the split is not remembered
    }
  };
  return { value, setValue: (v: number) => setValue(clampSplit(v)), save, reset: () => save(fallback) };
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
  const drag = useRef<{ start: number; length: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const at = (e: { clientX: number; clientY: number }) => (drag.current ? ((axis === "x" ? e.clientX : e.clientY) - drag.current.start) / drag.current.length : split.value);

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
        const box = container.current?.getBoundingClientRect();
        if (!box?.height || !box.width) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = axis === "x" ? { start: box.left, length: box.width } : { start: box.top, length: box.height };
        setDragging(true);
      }}
      onPointerMove={(e) => {
        if (drag.current) split.setValue(at(e));
      }}
      onPointerUp={(e) => {
        if (!drag.current) return;
        split.save(at(e));
        drag.current = null;
        setDragging(false);
      }}
      onLostPointerCapture={() => {
        drag.current = null;
        setDragging(false);
      }}
      onDoubleClick={() => split.reset()}
      onKeyDown={(e) => {
        if (e.key === (axis === "x" ? "ArrowLeft" : "ArrowUp")) split.save(split.value - STEP);
        else if (e.key === (axis === "x" ? "ArrowRight" : "ArrowDown")) split.save(split.value + STEP);
        else return;
        e.preventDefault();
      }}
      className={cx("group relative z-20 flex shrink-0 items-center justify-center outline-none", axis === "x" ? "-mx-1.5 w-3 cursor-col-resize" : "-my-1.5 h-3 cursor-row-resize")}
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
