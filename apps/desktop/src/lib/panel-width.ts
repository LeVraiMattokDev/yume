import { useRef, useState, type HTMLAttributes } from "react";

/** A temporary limit or an interrupted drag does not change the user's preferred width. */
export function usePanelWidth(options: {
  side: "left" | "right";
  read: () => number;
  save: (width: number) => void;
  defaultWidth: number;
  min: number;
  max: number;
}) {
  const { side, read, save, defaultWidth, min, max } = options;
  const [preferred, setPreferred] = useState(read);
  const [preview, setPreview] = useState<number | null>(null);
  const drag = useRef<{ start: number; width: number; pointer: number } | null>(null);
  const direction = side === "left" ? 1 : -1;
  const clamp = (value: number) => Math.min(max, Math.max(min, Math.round(value)));
  const width = clamp(preview ?? preferred);
  const commit = (value: number) => {
    setPreferred(value);
    save(value);
  };
  function end() {
    drag.current = null;
    setPreview(null);
  }
  const separator: HTMLAttributes<HTMLDivElement> = {
    role: "separator",
    "aria-orientation": "vertical",
    "aria-valuenow": width,
    "aria-valuemin": min,
    "aria-valuemax": max,
    tabIndex: 0,
    onPointerDown(e) {
      if (e.button !== 0 || drag.current) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { start: e.clientX, width, pointer: e.pointerId };
      setPreview(width);
    },
    onPointerMove(e) {
      const d = drag.current;
      if (d?.pointer === e.pointerId) setPreview(clamp(d.width + direction * (e.clientX - d.start)));
    },
    onPointerUp(e) {
      const d = drag.current;
      if (d?.pointer !== e.pointerId) return;
      const next = clamp(d.width + direction * (e.clientX - d.start));
      if (next !== d.width) commit(next);
      end();
    },
    onPointerCancel: end,
    onLostPointerCapture: end,
    onDoubleClick: () => commit(defaultWidth),
    onKeyDown(e) {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      const next = clamp(width + direction * (e.key === "ArrowLeft" ? -24 : 24));
      if (next !== width) commit(next);
    },
  };
  return { width, dragging: preview !== null, separator };
}
