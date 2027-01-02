import { normalize } from "node:path";

/** Set by the AppImage runtime or its launch scripts, without a path to recognize them by. */
const APPIMAGE_ONLY = ["APPDIR", "APPIMAGE", "ARGV0", "OWD", "PYTHONDONTWRITEBYTECODE", "GTK_THEME"];

/** Variables whose value is a list of folders separated by ":". Only these are split. */
const PATH_LISTS = new Set([
  "PATH",
  "LD_LIBRARY_PATH",
  "PYTHONPATH",
  "PERLLIB",
  "PERL5LIB",
  "XDG_DATA_DIRS",
  "XDG_CONFIG_DIRS",
  "GTK_PATH",
  "GTK_EXE_PREFIX",
  "GTK_DATA_PREFIX",
  "GTK_IM_MODULE_FILE",
  "GIO_EXTRA_MODULES",
  "GI_TYPELIB_PATH",
  "GDK_PIXBUF_MODULE_FILE",
  "GSETTINGS_SCHEMA_DIR",
  "QT_PLUGIN_PATH",
  "QML2_IMPORT_PATH",
]);

/** Variables whose value is a single folder or file of the AppImage. */
const SINGLE_PATHS = ["PYTHONHOME", "GDK_PIXBUF_MODULEDIR", "GCONV_PATH", "LOCPATH"];

/** Folder of a mounted or extracted AppImage: after an update, the app also inherits paths of the one it replaced. */
const APPIMAGE_FOLDER = /\/(?:\.mount_Yume|appimage_extracted_)[^/]*(?:\/|$)/;

/**
 * Removes what the AppImage of the desktop app added to the environment (PYTHONHOME, LD_LIBRARY_PATH,
 * entries of PATH...), and keeps what the user had. Agents and terminals run programs of the system: with
 * the libraries and the Python home of the AppImage, `python3` does not even start.
 *
 * Only known path variables are touched: other variables may contain ":" without being a list of
 * folders (DOCKER_HOST, API_URL...), and must keep their value.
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
  for (const name of SINGLE_PATHS) {
    const value = env[name];
    if (value && added(value)) delete env[name];
  }
  for (const name of PATH_LISTS) {
    const value = env[name];
    if (value === undefined) continue;
    const entries = value.split(":");
    if (!entries.some(added)) continue;
    // The launch script also leaves empty entries, which mean the current folder to some programs.
    const kept = entries.filter((entry) => entry && !added(entry));
    if (kept.length > 0) env[name] = kept.join(":");
    else delete env[name];
  }
}
