/** Opens the system folder picker; null when cancelled. */
export async function pickFolder(title: string, defaultPath?: string): Promise<string | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  // Only an absolute path is a useful starting point ("~/..." means nothing to the system dialog).
  const start = defaultPath && /^(\/|[A-Za-z]:[\\/]|\\\\)/.test(defaultPath) ? defaultPath : undefined;
  const picked = await open({ directory: true, multiple: false, title, defaultPath: start });
  return typeof picked === "string" ? picked : null;
}
