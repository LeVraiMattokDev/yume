/** Gathers what comes in a burst and hands it over at most once per `everyMs`. */
export function batcher<T>(flush: (items: T[]) => void, everyMs = 60) {
  let waiting: T[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    push(item: T) {
      waiting.push(item);
      timer ??= setTimeout(() => {
        timer = undefined;
        const items = waiting;
        waiting = [];
        if (items.length) flush(items);
      }, everyMs);
    },
    /** Forgets those that wait and are no longer wanted. */
    drop(unwanted: (item: T) => boolean) {
      waiting = waiting.filter((item) => !unwanted(item));
    },
  };
}
