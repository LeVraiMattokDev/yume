import { useEffect, useRef, useState } from "react";
import { cx } from "@yume/ui";
import { IconTrash } from "./icons.tsx";

/** Trash button that asks in place: the first click arms it, the second one removes. */
export function RemoveButton({ label, confirm, onRemove }: { label: string; confirm: string; onRemove: () => void }) {
  const [armed, setArmed] = useState(false);
  // A double click arms then would confirm at once: clicks this soon after arming are ignored.
  const armedAt = useRef(0);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <button
      type="button"
      data-armed={armed || undefined}
      onClick={() => {
        if (!armed) {
          armedAt.current = performance.now();
          setArmed(true);
        } else if (performance.now() - armedAt.current >= 400) onRemove();
      }}
      className={cx(
        "yume-press flex h-7 min-w-7 shrink-0 items-center justify-center gap-1.5 rounded-icon text-xs font-medium phone:h-9 phone:min-w-9",
        armed ? "bg-ember px-2 text-white" : "text-ink-mute hover:bg-ember/10 hover:text-ember-ink",
      )}
      aria-label={armed ? confirm : label}
    >
      <IconTrash width={16} height={16} />
      {armed && confirm}
    </button>
  );
}
