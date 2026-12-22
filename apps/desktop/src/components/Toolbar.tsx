import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";

/**
 * A toolbar that stays on one line: its labels give way one after the other, in the order of
 * `steps`, until everything fits. `data-tight` lists the steps taken, for the classes of each label
 * (`group-data-[tight~=effort]/bar:hidden`). Measured rather than tied to widths: the room the labels
 * take depends on the language, the agent and the size of the text.
 */
export function Toolbar({ steps, children }: { steps: readonly string[]; children: ReactNode }) {
  const bar = useRef<HTMLDivElement>(null);
  const order = useRef(steps);
  order.current = steps;

  useLayoutEffect(() => fit(bar.current!, steps));
  useEffect(() => {
    const el = bar.current!;
    // Its width follows the window; its height tells when something inside grew and wrapped.
    const observer = new ResizeObserver(() => fit(el, order.current));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={bar} className="group/bar flex flex-wrap items-center gap-1 px-3 pb-3">
      {children}
    </div>
  );
}

function fit(bar: HTMLElement, steps: readonly string[]) {
  bar.style.flexWrap = "";
  for (let taken = 0; taken <= steps.length; taken++) {
    bar.dataset.tight = steps.slice(0, taken).join(" ");
    if (!wraps(bar)) return;
  }
  // Nothing left to drop: names are cut short instead.
  bar.style.flexWrap = "nowrap";
}

function wraps(bar: HTMLElement): boolean {
  const shown = [...bar.children].filter((child): child is HTMLElement => child instanceof HTMLElement && child.offsetHeight > 0);
  const [first, last] = [shown[0], shown.at(-1)];
  return first !== undefined && last !== undefined && last.offsetTop >= first.offsetTop + first.offsetHeight;
}
