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

/** The file of a folder that a link of a reply leads to, relative to it, with the line agents often add. Null for a web address or a place outside. */
export function fileIn(href: string, cwd: string): { path: string; line?: number } | null {
  let path = href;
  try {
    path = decodeURIComponent(href);
  } catch {
    // A "%" in the name of a file.
  }
  const at = /#L?(\d+).*$|:(\d+)(:\d+)*$/i.exec(path);
  path = path
    .slice(0, at?.index)
    .replace(/^file:\/\//i, "")
    .replaceAll("\\", "/")
    .replace(/^\/(?=[a-z]:\/)/i, "");
  const root = `${cwd.replaceAll("\\", "/").replace(/\/+$/, "")}/`;
  const drive = /^[a-z]:\//i.test(path);
  if (drive || path.startsWith("/")) {
    if (!(drive ? path.toLowerCase().startsWith(root.toLowerCase()) : path.startsWith(root))) return null;
    path = path.slice(root.length);
  } else if (/^([a-z][a-z\d+-]*:|#)/i.test(path)) return null;
  path = path.replace(/^(\.\/)+/, "");
  return !path || path.endsWith("/") || path.split("/").includes("..") ? null : { path, line: at ? Number(at[1] ?? at[2]) : undefined };
}

export function formatBytes(n: number): string {
  const u = getT().units;
  if (n < 1024) return `${n} ${u.b}`;
  if (n < 1024 * 1024) return `${formatFixed(n / 1024, n < 10 * 1024 ? 1 : 0)} ${u.kb}`;
  return `${formatFixed(n / 1024 / 1024, 1)} ${u.mb}`;
}
