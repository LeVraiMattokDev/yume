import { cx } from "@yume/ui";

/** The lit part of the moon, from the first contender to the fourth: crescent, half, gibbous, full. */
const LIT = [
  "M10 2.5a7.5 7.5 0 0 1 0 15 4 7.5 0 0 0 0-15Z",
  "M10 2.5a7.5 7.5 0 0 1 0 15Z",
  "M10 2.5a7.5 7.5 0 0 1 0 15 4 7.5 0 0 1 0-15Z",
  "M10 2.5a7.5 7.5 0 0 1 0 15 7.5 7.5 0 0 1 0-15Z",
];

/**
 * A contender's mark: its own phase of the moon, the same in every place that shows the comparison.
 * Painted in the current color; always next to the agent's name, so it says nothing to a screen reader.
 */
export function Phase({ place, size = 20, className }: { place: number; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className={cx("shrink-0", className)}>
      <circle cx="10" cy="10" r="7.5" opacity="0.25" />
      <path d={LIT[place]} />
    </svg>
  );
}
