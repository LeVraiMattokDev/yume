/** Follow a visible selection across resizes until the user scrolls away. A row can be virtual. */
export function followSelection(
  view: HTMLElement,
  target: HTMLElement | (() => { top: number; height: number }),
  align: "nearest" | "line" | "row" = "nearest",
) {
  let follow = true;
  let height = view.clientHeight;
  const bounds = () => {
    const rect = typeof target === "function" ? target() : target.getBoundingClientRect();
    return { y: rect.top - view.getBoundingClientRect().top, size: rect.height };
  };
  const remember = () => {
    if (view.clientHeight !== height || !height) return;
    const { y, size } = bounds();
    follow = y + size > 0 && y < height;
  };
  const reveal = () => {
    height = view.clientHeight;
    if (!follow || !height) return;
    const { y, size } = bounds();
    const room = align === "row" ? Math.min(size, Math.max(0, height - size)) : 0;
    if (align === "line") view.scrollTop += y - height / 3;
    else if (y < 0) view.scrollTop += y - room;
    else if (y + size > height) view.scrollTop += y + size + room - height;
  };
  reveal();
  const observer = new ResizeObserver(reveal);
  observer.observe(view);
  view.addEventListener("scroll", remember);
  return () => {
    observer.disconnect();
    view.removeEventListener("scroll", remember);
  };
}
