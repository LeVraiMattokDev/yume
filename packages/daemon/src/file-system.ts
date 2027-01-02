import { execFile } from "node:child_process";
import { dirname } from "node:path";
import { promisify } from "node:util";
import { fileType } from "@yume/protocol";
import { RpcError } from "./errors.ts";
import { withView, type AuthorizeFile, type FileRoots } from "./files.ts";
import { childEnv } from "./providers/process.ts";

const run = promisify(execFile);

/** A default handler can execute scripts and installers even without the execute bit.
 * Only known documents may leave the viewer. Reveal remains available for every type. */
export function canOpenDocument(path: string, executable: boolean, platform = process.platform) {
  if (platform !== "win32" && executable) return false;
  const type = fileType(path);
  return Boolean(type && type.kind !== "binary" && type.mime !== "image/svg+xml")
    || /\.(zip|tar|gz|tgz|bz2|xz|zst|7z|rar|txt|md|json|csv|log|toml|ya?ml)$/i.test(path);
}

export function systemCommand(path: string, action: "reveal" | "open", executable: boolean, platform = process.platform) {
  if (action === "reveal") {
    if (platform === "darwin") return ["open", ["-R", path]] as const;
    if (platform === "win32") return ["explorer.exe", [`/select,"${path}"`], { windowsVerbatimArguments: true }] as const;
    return ["xdg-open", [dirname(path)]] as const;
  }
  if (!canOpenDocument(path, executable, platform))
    throw new RpcError("bad_request", "This file cannot be opened with a system app.");
  if (platform === "win32") return ["explorer.exe", [path]] as const;
  if (platform === "darwin") return ["open", [path]] as const;
  return ["gio", ["open", path]] as const;
}

export function systemFile(roots: FileRoots, path: string, action: "reveal" | "open", authorize: AuthorizeFile) {
  return withView(roots, path, authorize, async (at, handle) => {
    const [command, args, options] = systemCommand(at.real, action, Boolean((await handle.stat()).mode & 0o111));
    await run(command, args, { env: childEnv(), windowsHide: true, ...options });
    return { ok: true } as const;
  });
}
