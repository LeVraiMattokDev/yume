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

/** Share of a column given to its top part, remembered under `key`. */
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
 * Horizontal bar between a list and its preview, same behavior as the tools panel edge: drag it,
 * arrow keys when focused, double click for the default size.
 */
export function SplitHandle({
  container,
  split,
  label,
}: {
  container: RefObject<HTMLElement | null>;
  split: ReturnType<typeof useSplit>;
  label: string;
}) {
  const drag = useRef<{ top: number; height: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const at = (clientY: number) => (drag.current ? (clientY - drag.current.top) / drag.current.height : split.value);

  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label={label}
      aria-valuenow={Math.round(split.value * 100)}
      aria-valuemin={MIN * 100}
      aria-valuemax={MAX * 100}
      tabIndex={0}
      title={label}
      onPointerDown={(e) => {
        const box = container.current?.getBoundingClientRect();
        if (!box?.height) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { top: box.top, height: box.height };
        setDragging(true);
      }}
      onPointerMove={(e) => {
        if (drag.current) split.setValue(at(e.clientY));
      }}
      onPointerUp={(e) => {
        if (!drag.current) return;
        split.save(at(e.clientY));
        drag.current = null;
        setDragging(false);
      }}
      onLostPointerCapture={() => {
        drag.current = null;
        setDragging(false);
      }}
      onDoubleClick={() => split.reset()}
      onKeyDown={(e) => {
        if (e.key === "ArrowUp") split.save(split.value - STEP);
        else if (e.key === "ArrowDown") split.save(split.value + STEP);
        else return;
        e.preventDefault();
      }}
      className="group relative z-10 -my-1.5 flex h-3 shrink-0 cursor-row-resize items-center justify-center outline-none"
    >
      <span
        className={cx(
          "h-1 w-12 rounded-full transition-colors",
          dragging ? "bg-sky" : "bg-transparent group-hover:bg-cloud-shade group-focus-visible:bg-glow",
        )}
      />
    </div>
  );
}
