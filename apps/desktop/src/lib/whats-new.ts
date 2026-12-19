/**
 * "What's new" after an update: the notes of every version newer than the last one this
 * device has seen. Notes live in the i18n files (`whatsNew.notes`), one entry per version.
 */
export const APP_VERSION = __APP_VERSION__;

const SEEN_KEY = "yume.seenVersion";

/** Versions with notes, newest first. Add the new version here and its notes in every language. */
export const RELEASES = ["0.2.1", "0.2.0"] as const;
export type Release = (typeof RELEASES)[number];

export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.+-]/).map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(/[.+-]/).map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * Releases to announce at startup, then remembers the current version.
 * A fresh install sees nothing; a device that already ran Yume (settings in storage, or threads
 * and projects on its daemon) does.
 */
export function takeUnseenReleases(hasHistory: boolean): Release[] {
  const seen = read(SEEN_KEY);
  const usedBefore = hasHistory || ["yume.theme", "yume.panels", "yume.connection", "yume.locale"].some((k) => read(k) !== null);
  try {
    localStorage.setItem(SEEN_KEY, APP_VERSION);
  } catch {
    // storage unavailable: nothing to remember
  }
  if (!seen && !usedBefore) return [];
  const since = seen ?? "0.1.0";
  return RELEASES.filter((v) => compareVersions(v, since) > 0 && compareVersions(v, APP_VERSION) <= 0);
}
