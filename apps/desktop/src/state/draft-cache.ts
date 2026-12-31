/** Drafts are shared by all windows connected to a computer. Keep a window's own last versions
 * so that a late acknowledgement never removes or replaces edits saved elsewhere. */
export class DraftCache {
  private known = new Map<string, unknown>();
  private readonly edited = new Map<string, "write" | "remove">();
  private deferred = new Map<string, unknown>();

  constructor(private readonly key: string | null) {}

  private read() {
    const raw = this.key && localStorage.getItem(this.key);
    let value: unknown;
    try {
      value = raw && JSON.parse(raw);
    } catch {
      // A malformed entry must not prevent the next edit from being saved.
      value = null;
    }
    return new Map<string, unknown>(value && typeof value === "object" && !Array.isArray(value) ? Object.entries(value) : []);
  }

  load() {
    try {
      this.known = this.read();
    } catch {
      // The window still works with in-memory drafts if storage is unavailable.
    }
    return [...this.known];
  }

  /** Only deliberate editing can replace a newer draft from another window. */
  edit(id: string) {
    this.edited.set(id, "write");
  }

  /** A deleted thread or comparison no longer owns drafts in any window. */
  remove(id: string) {
    this.edited.set(id, "remove");
  }

  save(updates: [string, unknown][]): boolean {
    if (!this.key) return false;
    const writes = new Map([...this.deferred, ...updates]);
    try {
      const current = this.read();
      const saved = new Map<string, unknown>();
      for (const [id, value] of writes) {
        const previous = this.known.get(id);
        const disk = current.get(id);
        const writing = this.edited.get(id) === (value === undefined ? "remove" : "write");
        if (!writing && disk !== previous && JSON.stringify(disk) !== JSON.stringify(previous)) continue;
        if (value === undefined) current.delete(id);
        else current.set(id, value);
        saved.set(id, value);
      }
      if (saved.size) localStorage.setItem(this.key, JSON.stringify(Object.fromEntries(current)));
      this.deferred.clear();
      for (const [id, value] of saved) {
        if (value === undefined) this.known.delete(id);
        else this.known.set(id, value);
      }
      return updates.every(([key]) => saved.has(key));
    } catch {
      // Retry the latest values next time storage is available, still checking for edits elsewhere.
      this.deferred = writes;
      return false;
    } finally {
      for (const [id] of updates) this.edited.delete(id);
    }
  }
}
