import { proofOf } from "@yume/protocol";
import type { ConnectionTarget } from "../lib/daemon-client.ts";

/** Two computers can share an address through a tunnel, or import the same thread ids. */
export async function draftStorageKey({ url, token }: ConnectionTarget) {
  return `yume.drafts.${await proofOf(token, `drafts:${url}`)}`;
}

/**
 * The old file had no owner. Only the computer found at startup can inherit it, even
 * when that computer is offline and the user connects to another one manually.
 * Keep an ambiguous copy separate so newer drafts remain intact.
 */
export function migrateDrafts(key: string | null) {
  try {
    const previous = localStorage.getItem("yume.drafts");
    if (previous === null) return;
    const destination = key && localStorage.getItem(key) === null ? key : "yume.drafts.unassigned";
    if (localStorage.getItem(destination) !== null) return;
    localStorage.setItem(destination, previous);
    localStorage.removeItem("yume.drafts");
  } catch {
    // Keep the original if storage is full or unavailable.
  }
}
