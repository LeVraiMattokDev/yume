import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";

interface Snapshot {
  steps: readonly string[];
  childCount: number;
  hiddenMask: string;
  textContent: string | null;
}

function takeSnapshot(bar: HTMLElement, steps: readonly string[]): Snapshot {
  let hiddenMask = "";
  for (let i = 0; i < bar.children.length; i++) {
    hiddenMask += (bar.children[i] as HTMLElement).hidden ? "0" : "1";
  }
  return {
    steps,
    childCount: bar.childElementCount,
    hiddenMask,
    textContent: bar.textContent,
  };
}

function sameSnapshot(a: Snapshot | null, b: Snapshot): boolean {
  return (
    a !== null &&
    a.steps === b.steps &&
    a.childCount === b.childCount &&
    a.hiddenMask === b.hiddenMask &&
    a.textContent === b.textContent
  );
}

/**
 * A toolbar that stays on one line: its labels give way one after the other, in the order of
 * `steps`, until everything fits. `data-tight` lists the steps taken, for the classes of each label
 * (`group-data-[tight~=effort]/bar:hidden`). Measured rather than tied to widths: the room the labels
 * take depends on the language, the agent and the size of the text.
 */
export function Toolbar({ steps, children }: { steps: readonly string[]; children: ReactNode }) {
  const bar = useRef<HTMLDivElement>(null);
  const order = useRef(steps);
  const lastRef = useRef<Snapshot | null>(null);
  order.current = steps;

  useLayoutEffect(() => {
    const el = bar.current!;
    const next = takeSnapshot(el, steps);
    if (sameSnapshot(lastRef.current, next)) return;
    fit(el, steps);
    lastRef.current = takeSnapshot(el, steps);
  });
  useEffect(() => {
    const el = bar.current!;
    const measure = () => {
      fit(el, order.current);
      lastRef.current = takeSnapshot(el, order.current);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    document.fonts.addEventListener("loadingdone", measure);
    return () => {
      observer.disconnect();
      document.fonts.removeEventListener("loadingdone", measure);
    };
  }, []);

  return (
    <div ref={bar} className="group/bar flex items-center gap-1 px-3 pb-3">
      {children}
    </div>
  );
}

function fit(bar: HTMLElement, steps: readonly string[]) {
  // Only wrap while measuring. A resize must not change the height observed by the browser.
  bar.style.flexWrap = "wrap";
  for (let taken = 0; taken <= steps.length; taken++) {
    bar.dataset.tight = steps.slice(0, taken).join(" ");
    if (!wraps(bar)) break;
  }
  // Nothing left to drop: names are cut short instead.
  bar.style.flexWrap = "";
}

function wraps(bar: HTMLElement): boolean {
  const shown = [...bar.children].filter((child): child is HTMLElement => child instanceof HTMLElement && child.offsetHeight > 0);
  const [first, last] = [shown[0], shown.at(-1)];
  return first !== undefined && last !== undefined && last.offsetTop >= first.offsetTop + first.offsetHeight;
}
