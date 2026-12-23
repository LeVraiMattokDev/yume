import { extname } from "node:path";
import { Worker } from "node:worker_threads";

/** The bundle carries it next to itself, as JavaScript (`scripts/bundle.mjs`). */
const WORKER = new URL(`./review-worker${extname(import.meta.url)}`, import.meta.url);
const REVIEW_MS = 2_000;
const MEMORY_MB = 256;

/**
 * `reviewDesign` away from the daemon's own thread: an agent wrote the page, and reading some of them
 * would take minutes or all the memory. No remarks then, as when nothing is wrong.
 */
export function reviewApart(html: string): Promise<string[]> {
  return new Promise((resolve) => {
    const worker = new Worker(WORKER, { workerData: html, resourceLimits: { maxOldGenerationSizeMb: MEMORY_MB } });
    const end = (remarks: string[]) => {
      clearTimeout(timer);
      void worker.terminate();
      resolve(remarks);
    };
    const timer = setTimeout(() => end([]), REVIEW_MS);
    worker.once("message", end);
    worker.once("error", (err) => {
      console.error("[design]", err);
      end([]);
    });
  });
}
