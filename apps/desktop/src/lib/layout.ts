/** Sidebar column width: dragged by its right edge, remembered on this computer. */
export const SIDEBAR_DEFAULT = 264;
export const SIDEBAR_MIN = 220;
export const SIDEBAR_RAIL = 56;
export const SIDEBAR_MAX = 420;
export const TOOLS_MIN = 320;
const SIDEBAR_KEY = "yume.sidebarWidth";

// The message box needs 256 px with standard insets. Compact spacing gives it a little more.
const THREAD_MIN = 256 + 2 * 24 + 12;

/** Below the width of all three columns, closing the tools brings the list back. */
export function sidebarLimit(windowWidth: number, withTools: boolean): number {
  if (!withTools) return SIDEBAR_MAX;
  const room = windowWidth - TOOLS_MIN - THREAD_MIN;
  return room < SIDEBAR_MIN ? 0 : Math.min(room, SIDEBAR_MAX);
}

/** Leave a readable conversation beside the tools whenever the window allows it. */
export function toolsLimit(available: number): number {
  return Math.max(TOOLS_MIN, available - 440);
}

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT;
  return Math.round(Math.max(SIDEBAR_MIN, Math.min(width, SIDEBAR_MAX)));
}

export function readSidebarWidth(storage: Pick<Storage, "getItem"> | null = safeStorage()): number {
  try {
    const saved = Number(storage?.getItem(SIDEBAR_KEY));
    return saved > 0 ? clampSidebarWidth(saved) : SIDEBAR_DEFAULT;
  } catch {
    return SIDEBAR_DEFAULT;
  }
}

export function saveSidebarWidth(width: number, storage: Pick<Storage, "setItem"> | null = safeStorage()) {
  try {
    storage?.setItem(SIDEBAR_KEY, String(clampSidebarWidth(width)));
  } catch {
    // storage unavailable: width not remembered
  }
}

const TOOLS_KEY = "yume.toolsWidth";
export const TOOLS_DEFAULT = 440;

/** Width of the tools column. What does not fit the window is cut on screen only. */
export function readToolsWidth(storage: Pick<Storage, "getItem"> | null = safeStorage()): number {
  try {
    const saved = Number(storage?.getItem(TOOLS_KEY));
    return Number.isFinite(saved) && saved > 0 ? saved : TOOLS_DEFAULT;
  } catch {
    return TOOLS_DEFAULT;
  }
}

export function saveToolsWidth(width: number, storage: Pick<Storage, "setItem"> | null = safeStorage()) {
  try {
    storage?.setItem(TOOLS_KEY, String(width));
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
