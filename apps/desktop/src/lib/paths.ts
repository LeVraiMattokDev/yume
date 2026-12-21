import { getT } from "../i18n/index.ts";
import { formatFixed } from "./format.ts";

/** Shortens the daemon home directory to "~" (display only). */
export function displayPath(path: string | undefined, homeDir: string | undefined): string {
  if (!path) return "";
  if (!homeDir) return path;
  const home = homeDir.replace(/[\\/]+$/, "");
  if (path === home) return "~";
  for (const sep of ["/", "\\"]) if (path.startsWith(home + sep)) return "~" + sep + path.slice(home.length + 1);
  return path;
}

/** Strips the working directory from a path (display relative to the thread). */
export function relativeTo(path: string, cwd: string | undefined): string {
  if (!cwd) return path;
  const root = cwd.replace(/[\\/]+$/, "");
  return path.split(root + "/").join("").split(root + "\\").join("");
}

export function formatBytes(n: number): string {
  const u = getT().units;
  if (n < 1024) return `${n} ${u.b}`;
  if (n < 1024 * 1024) return `${formatFixed(n / 1024, n < 10 * 1024 ? 1 : 0)} ${u.kb}`;
  return `${formatFixed(n / 1024 / 1024, 1)} ${u.mb}`;
}
