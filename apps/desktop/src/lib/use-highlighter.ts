import { optionalModule } from "./use-optional-module.ts";

/** Loads syntax colors on demand. Views can always start with readable plain text. */
export const useHighlighter = optionalModule(() => import("./highlight.ts"));
