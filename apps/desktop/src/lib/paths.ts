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

/** Map a path as printed by the tool to a file in the thread. Only Windows treats backslashes as separators. */
export function pathIn(name: string, cwd: string): string | null {
  const windows = /^[a-z]:[\\/]|^\\\\/i.test(cwd);
  const local = (s: string) => windows ? s.replaceAll("\\", "/").replace(/^\/(?=[a-z]:\/)/i, "") : s;
  let path = local(name);
  const root = local(cwd).replace(/\/+$/, "") + "/";
  if (/^[a-z]:[\\/]/i.test(path) || path.startsWith("/")) {
    if (!(windows ? path.toLowerCase().startsWith(root.toLowerCase()) : path.startsWith(root))) return null;
    path = path.slice(root.length);
  } else if (/^[a-z][a-z\d+.-]*:/i.test(path)) return null;
  if (path.endsWith("/") || path.startsWith("\\") || path.includes("\0") || path.split(/[\\/]/).includes("..")) return null;
  return path.split("/").filter((part) => part && part !== ".").join("/") || null;
}

/** Decode the path after taking off the link's line or fragment, so a literal %23L7 stays in the filename. */
export function fileLink(href: string): { path: string; line?: number } | null {
  href = href.replace(/^workspace:\/{1,3}/i, "");
  const hash = href.indexOf("#");
  const at = hash < 0 ? /:(\d+)(?::\d+)?$/.exec(href) : /^#L?(\d+)(?:-L?\d+)?$/i.exec(href.slice(hash));
  let name = href.slice(0, hash < 0 ? at?.index : hash);
  if (/^file:\/\//i.test(name)) {
    name = name.slice(7).replace(/^localhost(?=\/)/i, "");
    if (!/^(?:\/|[a-z]:[\\/])/i.test(name)) return null;
  }
  try {
    name = decodeURIComponent(name);
  } catch {
    // A "%" in the name of a file.
  }
  if (!name || name.startsWith("//") || name.endsWith("/") || name.includes("\0") || name.split(/[/\\]/).includes("..")) return null;
  if (/^[a-z][a-z0-9+.\-]*:/i.test(name) && !/^[a-z]:[/\\]/i.test(name)) return null;
  const line = Number(at?.[1]);
  return { path: name, line: Number.isSafeInteger(line) && line > 0 ? line : undefined };
}

export function fileIn(href: string, cwd: string): { path: string; line?: number } | null {
  const file = fileLink(href);
  const path = file && pathIn(file.path, cwd);
  return path ? { path, line: file?.line } : null;
}

/** HTTPS previews stay on the selected daemon, without wildcard media permissions.
 * Web pages also delegate PDF objects to that isolated document. */
export function streamSource(daemon: string, ticket: string, pdf: boolean, tauri: boolean) {
  if (!/^[a-f0-9]{64}$/.test(ticket)) throw new Error("Invalid file ticket");
  const base = new URL(daemon);
  const framed = base.protocol === "wss:" || base.protocol === "https:" || (pdf && !tauri);
  const route = framed ? "file/frame/" : pdf ? "file/pdf/" : "file/";
  const url = new URL(route + ticket, base);
  url.protocol = url.protocol === "wss:" || url.protocol === "https:" ? "https:" : "http:";
  return { src: url.href, framed };
}

export function formatBytes(n: number): string {
  const u = getT().units;
  if (n < 1024) return `${n} ${u.b}`;
  if (n < 1024 * 1024) return `${formatFixed(n / 1024, n < 10 * 1024 ? 1 : 0)} ${u.kb}`;
  return `${formatFixed(n / 1024 / 1024, 1)} ${u.mb}`;
}
