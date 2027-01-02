import { execFile } from "node:child_process";
import { dirname } from "node:path";
import { promisify } from "node:util";
import { fileType } from "@yume/protocol";
import { RpcError } from "./errors.ts";
import { withView, type FileRoots } from "./files.ts";
import { childEnv } from "./providers/process.ts";

const run = promisify(execFile);

/** On systems where the default handler can run scripts, use an editor or app chooser
 * for unknown types. All arguments are passed directly to the OS utility. */
export function systemCommand(path: string, action: "reveal" | "open", executable: boolean, platform = process.platform) {
  if (action === "reveal") {
    if (platform === "darwin") return ["open", ["-R", path]] as const;
    if (platform === "win32") return ["explorer.exe", ["/select,", path]] as const;
    return ["xdg-open", [dirname(path)]] as const;
  }
  const type = fileType(path);
  const passive = (type && type.kind !== "binary") || /\.(zip|tar|gz|tgz|bz2|xz|zst|7z|rar|dmg|txt|md|json|csv|log|toml|ya?ml)$/i.test(path);
  if (platform === "win32") return [passive ? "explorer.exe" : "OpenWith.exe", [path]] as const;
  if (platform === "darwin") return ["open", passive && !executable ? [path] : ["-t", path]] as const;
  if (executable || /\.(desktop|service|sh|bash|zsh|fish|run|appimage)$/i.test(path))
    throw new RpcError("bad_request", "Use an editor to open executable files.");
  // GIO dispatches a document to a registered application without running the file.
  return ["gio", ["open", path]] as const;
}

export function systemFile(roots: FileRoots, path: string, action: "reveal" | "open") {
  return withView(roots, path, async (at, handle) => {
    const [command, args] = systemCommand(at.real, action, Boolean((await handle.stat()).mode & 0o111));
    await run(command, args, { env: childEnv(), windowsHide: true });
    return { ok: true } as const;
  });
}
