import { normalize } from "node:path";

/** Set by the AppImage runtime or its launch scripts, without a path to recognize them by. */
const APPIMAGE_ONLY = ["APPDIR", "APPIMAGE", "ARGV0", "OWD", "PYTHONDONTWRITEBYTECODE", "GTK_THEME"];

/** Folder of a mounted or extracted AppImage: after an update, the app also inherits paths of the one it replaced. */
const APPIMAGE_FOLDER = /\/(?:\.mount_|appimage_extracted_)[^/]*(?:\/|$)/;

/**
 * Removes what the AppImage of the desktop app added to the environment (PYTHONHOME, LD_LIBRARY_PATH,
 * entries of PATH...), and keeps what the user had. Agents and terminals run programs of the system: with
 * the libraries and the Python home of the AppImage, `python3` does not even start.
 *
 * Done here and not by the desktop app: the bundled Node finds libatomic through LD_LIBRARY_PATH, which
 * the system reads once, when the process starts.
 */
export function cleanAppImageEnv(env: NodeJS.ProcessEnv = process.env, platform = process.platform) {
  if (platform !== "linux" || !env.APPDIR) return;
  const root = normalize(`${env.APPDIR}/`);
  if (root === "/" || !root.startsWith("/")) return;
  const added = (entry: string) => {
    const path = normalize(`${entry}/`);
    return path.startsWith(root) || APPIMAGE_FOLDER.test(path);
  };
  for (const name of APPIMAGE_ONLY) delete env[name];
  for (const [name, value] of Object.entries(env)) {
    const entries = value?.split(":") ?? [];
    if (!entries.some(added)) continue;
    // The launch script also leaves empty entries, which mean the current folder to some programs.
    const kept = entries.filter((entry) => entry && !added(entry));
    if (kept.length > 0) env[name] = kept.join(":");
    else delete env[name];
  }
}
