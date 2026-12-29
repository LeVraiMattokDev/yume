import { en } from "../i18n/en.ts";

/**
 * "What's new" after an update: the notes of every version newer than the last one this
 * device has seen. Notes live in the i18n files (`whatsNew.notes`), one entry per version.
 *
 * Reading and remembering are separate on purpose: a version only counts as seen once its notes
 * were dismissed, so a start that cannot show them (another panel open, app closed early) keeps
 * them for the next one.
 */
export const APP_VERSION = __APP_VERSION__;

export const SEEN_KEY = "yume.seenVersion";
/** Fingerprint of the notes seen for that version: a preview build of the same version shows them again. */
export const SEEN_NOTES_KEY = "yume.seenNotes";
/** Settings any previous run leaves behind: their presence means Yume was used before. */
const HISTORY_KEYS = ["yume.theme", "yume.panels", "yume.connection", "yume.locale"];

/** Versions with notes, newest first. Add the new version here and its notes in every language. */
export const RELEASES = ["0.7.1", "0.7.0", "0.6.2", "0.6.1", "0.6.0", "0.5.0", "0.4.3", "0.4.2", "0.4.1", "0.4.0", "0.3.0", "0.2.4", "0.2.3", "0.2.2", "0.2.1", "0.2.0"] as const;
export type Release = (typeof RELEASES)[number];

export interface SeenStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.+-]/).map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(/[.+-]/).map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

const isRelease = (v: string): v is Release => (RELEASES as readonly string[]).includes(v);

/** Short stable hash of a version's English notes ("" for a version without notes). */
export function notesFingerprint(version: string): string {
  if (!isRelease(version)) return "";
  const text = JSON.stringify(en.whatsNew.notes[version]);
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/** Pure rule: releases newer than `seen`, up to `current`. A fresh install (nothing seen, never used) gets none. */
export function unseenReleases(opts: {
  seen: string | null;
  seenNotes?: string | null;
  current: string;
  usedBefore: boolean;
  fingerprint?: (version: string) => string;
}): Release[] {
  const { seen, seenNotes, current, usedBefore, fingerprint = notesFingerprint } = opts;
  if (!seen && !usedBefore) return [];
  const since = seen ?? "0.1.0";
  const list = RELEASES.filter((v) => compareVersions(v, since) > 0 && compareVersions(v, current) <= 0);
  if (!list.length && seen && compareVersions(seen, current) === 0 && isRelease(current) && seenNotes && seenNotes !== fingerprint(current)) {
    return [current];
  }
  return list;
}

/**
 * What to announce at startup, without remembering anything.
 * `hasHistory`: projects or threads on the daemon, null while it has not answered.
 * Returns null when only the daemon can tell a fresh install from an old one.
 */
export function releasesToAnnounce(storage: SeenStorage, hasHistory: boolean | null, current: string = APP_VERSION): Release[] | null {
  const seen = storage.getItem(SEEN_KEY);
  const local = HISTORY_KEYS.some((k) => storage.getItem(k) !== null);
  if (!seen && !local && hasHistory === null) return null;
  return unseenReleases({ seen, seenNotes: storage.getItem(SEEN_NOTES_KEY), current, usedBefore: local || hasHistory === true });
}

/** The notes were dismissed (or there was nothing to show): remember the current version, never a lower one. */
export function markReleasesSeen(storage: SeenStorage, current: string = APP_VERSION) {
  const seen = storage.getItem(SEEN_KEY);
  if (seen && compareVersions(seen, current) > 0) return;
  storage.setItem(SEEN_KEY, current);
  storage.setItem(SEEN_NOTES_KEY, notesFingerprint(current));
}

/** A panel in front of the app (a screen, the MCP window): "What's new" waits for it to close. */
export function panelInFront(s: { screen: string | null; mcpOpen: boolean }): boolean {
  return s.screen !== null || s.mcpOpen;
}

/** Notes held back while a panel is in front, shown once nothing is. */
export class WaitingReleases {
  private releases: Release[] | null = null;

  /** The notes to show now, or null: kept until `next` finds the way clear. */
  offer(releases: Release[], blocked: boolean): Release[] | null {
    if (!blocked) return releases;
    this.releases = releases;
    return null;
  }

  /** After a panel closed: the waiting notes, if nothing is in front anymore. */
  next(blocked: boolean): Release[] | null {
    if (blocked || !this.releases) return null;
    const releases = this.releases;
    this.releases = null;
    return releases;
  }

  /** The notes were seen another way (opened from Settings, dismissed). */
  clear() {
    this.releases = null;
  }
}

/** localStorage, or memory when it is unavailable. */
export function browserStorage(): SeenStorage {
  const memory = new Map<string, string>();
  return {
    getItem(key) {
      try {
        return localStorage.getItem(key);
      } catch {
        return memory.get(key) ?? null;
      }
    },
    setItem(key, value) {
      try {
        localStorage.setItem(key, value);
      } catch {
        memory.set(key, value);
      }
    },
  };
}
