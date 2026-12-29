import { compareVersions, type SeenStorage } from "./whats-new.ts";

export const REPOSITORY = "https://github.com/LeVraiMattokDev/yume";
const KEY = "yume.githubStar";

export function stopAsking(storage: SeenStorage) {
  storage.setItem(KEY, "done");
}

/** Consume the opportunity before checking GitHub, even if the window closes mid-request. */
export function recordPrompt(storage: SeenStorage, version: string): boolean {
  const raw = storage.getItem(KEY);
  if (raw === "done") return false;
  let count = 0;
  if (raw) {
    try {
      const previous = JSON.parse(raw);
      const change = compareVersions(version, previous.version);
      if (change < 0) return false;
      if (!change && Number.isSafeInteger(previous.count)) count = previous.count;
    } catch {
      // Start fresh if the stored counter is damaged.
    }
  }
  storage.setItem(KEY, JSON.stringify({ version, count: count + 1 }));
  return count === 2;
}

export async function starProject(star: () => Promise<boolean>, open: (url: string) => Promise<void>) {
  try {
    if (await star()) return "success";
  } catch {
    // Older daemons and disconnected sessions can still use the browser.
  }
  try {
    await open(REPOSITORY);
    return "browser";
  } catch {
    return "failed";
  }
}
