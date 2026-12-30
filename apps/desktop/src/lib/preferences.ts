/** Keep session preferences usable if browser storage is blocked, read-only or full. */
const memory = new Map<string, string>();

export const preferences: Pick<Storage, "getItem" | "setItem"> = {
  getItem(key) {
    if (memory.has(key)) return memory.get(key)!;
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem(key, value) {
    try {
      localStorage.setItem(key, value);
      memory.delete(key);
    } catch {
      memory.set(key, value);
    }
  },
};
