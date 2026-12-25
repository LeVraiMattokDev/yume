/** Time between two saves of a reply that only gets words. */
const EVERY_MS = 500;
/** A reply is written whole each time, and that of a long turn weighs megabytes: saving takes a few thousandths of the time, not more. */
const REST_PER_SAVE = 300;
const MAX_REST_MS = 15_000;

/** Keeps the database close behind a reply being written. */
export class ReplySaver {
  private savedAt = 0;
  /** What the last save asks for before the next one. */
  private rest = 0;
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly write: () => void) {}

  /** `step`: a call started or ended, which is worth saving at once. */
  save(step: boolean) {
    const wait = this.savedAt + Math.max(this.rest, step ? 0 : EVERY_MS) - Date.now();
    if (wait <= 0) this.run();
    else this.timer ??= setTimeout(() => this.runLater(), wait);
  }

  stop() {
    clearTimeout(this.timer);
  }

  private runLater() {
    try {
      this.run();
    } catch {
      // An error in a timer would stop the daemon. The next save meets it inside the turn, which reports it.
    }
  }

  private run() {
    clearTimeout(this.timer);
    this.timer = undefined;
    const start = performance.now();
    this.write();
    this.rest = Math.min((performance.now() - start) * REST_PER_SAVE, MAX_REST_MS);
    this.savedAt = Date.now();
  }
}
