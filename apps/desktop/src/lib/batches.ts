/**
 * Takes items one by one and hands them over together. `handOver` returns how long to rest after it, in
 * milliseconds: what comes meanwhile waits, and what comes later goes at once.
 */
export function inBatches<T>(handOver: (items: T[]) => number) {
  let items: T[] = [];
  let ready = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (!items.length) return;
    const batch = items;
    items = [];
    ready = Date.now() + handOver(batch);
  };
  const add = (item: T) => {
    items.push(item);
    const wait = ready - Date.now();
    if (wait <= 0) flush();
    else timer ??= setTimeout(flush, wait);
  };
  return { add, flush };
}
