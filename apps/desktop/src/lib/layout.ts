/** Sidebar column width: dragged by its right edge, remembered on this computer. */
export const SIDEBAR_DEFAULT = 264;
export const SIDEBAR_MIN = 220;
export const SIDEBAR_MAX = 420;
const SIDEBAR_KEY = "yume.sidebarWidth";

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT;
  return Math.round(Math.max(SIDEBAR_MIN, Math.min(width, SIDEBAR_MAX)));
}

export function readSidebarWidth(storage: Pick<Storage, "getItem"> | null = safeStorage()): number {
  const saved = Number(storage?.getItem(SIDEBAR_KEY));
  return saved > 0 ? clampSidebarWidth(saved) : SIDEBAR_DEFAULT;
}

export function saveSidebarWidth(width: number, storage: Pick<Storage, "setItem"> | null = safeStorage()) {
  try {
    storage?.setItem(SIDEBAR_KEY, String(clampSidebarWidth(width)));
  } catch {
    // storage unavailable: width not remembered
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}
