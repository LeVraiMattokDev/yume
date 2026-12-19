import { cx } from "./cx.ts";

/**
 * "Typing" indicator: three breathing paint dabs.
 * The app's only permanent animation; disabled when the user prefers reduced motion.
 */
export function StreamingMark({ className, label = "En cours" }: { className?: string; label?: string }) {
  return (
    <span role="status" aria-label={label} className={cx("yume-streaming inline-flex items-center gap-[3px]", className)}>
      <i />
      <i />
      <i />
    </span>
  );
}
