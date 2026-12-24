import { useEffect, useState } from "react";

type Highlighter = typeof import("./highlight.ts");
let loaded: Highlighter | undefined;
let loading: Promise<Highlighter | undefined> | undefined;

/** Loads syntax colors on demand. Views can always start with readable plain text. */
export function useHighlighter(enabled: boolean): Highlighter | undefined {
  const [highlighter, setHighlighter] = useState(() => loaded);
  useEffect(() => {
    if (!enabled || highlighter) return;
    let live = true;
    loading ??= import("./highlight.ts").then(
      (module) => (loaded = module),
      () => {
        loading = undefined;
        return undefined;
      },
    );
    void loading.then((module) => {
      if (live && module) setHighlighter(module);
    });
    return () => {
      live = false;
    };
  }, [enabled, highlighter]);
  return enabled ? highlighter : undefined;
}
