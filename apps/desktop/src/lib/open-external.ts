import { isTauri } from "./connection.ts";

/** Opens a web address in the system browser (a new tab outside the desktop app). */
export async function openExternal(url: string): Promise<void> {
  if (isTauri()) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

/** For actions that must distinguish a blocked popup from a successful handoff. */
export async function openExternalChecked(url: string): Promise<void> {
  if (isTauri()) return openExternal(url);
  // With noopener, window.open returns null even on success. Disconnect the blank
  // tab before navigating and suppress the referrer on the link itself.
  const tab = window.open("about:blank", "_blank");
  if (!tab || tab.closed) throw new Error("Popup blocked");
  tab.opener = null;
  const link = tab.document.createElement("a");
  link.href = url;
  link.rel = "noreferrer";
  link.click();
}
