import { posix, win32 } from "node:path";

/**
 * Finding and launching agent CLIs, as pure functions (platform, env and file system injected).
 *
 * Windows is the hard case: the desktop app may start the daemon with a partial PATH, npm installs
 * three shims per CLI (`claude`, a sh script, `claude.cmd` and `claude.ps1`), and Node refuses to
 * spawn `.cmd`/`.bat` files without a shell (CVE-2024-27980).
 */
export interface ResolveContext {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  /** True if the path is an existing regular file. */
  isFile: (path: string) => boolean;
  /** Home directory used when the env does not give one. */
  home?: string;
  /** `where.exe <name>` stdout (Windows fallback), null if it fails. */
  where?: (name: string) => string | null;
}

/** Extensions that can be launched on Windows, in order of preference. */
export const WIN_EXTS = [".exe", ".cmd", ".bat", ".com"];

const pathApi = (platform: NodeJS.Platform) => (platform === "win32" ? win32 : posix);

/** Reads an env var; names are case-insensitive on Windows (`Path`, `PATH`). */
export function envValue(env: NodeJS.ProcessEnv, name: string, platform: NodeJS.Platform): string | undefined {
  if (platform !== "win32") return env[name];
  if (env[name] !== undefined) return env[name];
  const key = Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? env[key] : undefined;
}

/** The key holding PATH in this env (`Path` is common on Windows). */
export function pathKey(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string {
  if (platform !== "win32") return "PATH";
  return Object.keys(env).find((k) => k.toLowerCase() === "path") ?? "Path";
}

/** Expands `%VAR%` references; unknown variables are left as they are. */
export function expandWinVars(value: string, env: NodeJS.ProcessEnv): string {
  return value.replace(/%([^%;]+)%/g, (whole, name: string) => envValue(env, name, "win32") ?? whole);
}

/** The values of `reg query <key> /v Path`, for one key or several. */
export function parseRegPaths(stdout: string): string[] {
  return [...stdout.matchAll(/^\s+Path\s+REG_(?:EXPAND_)?SZ\s+(.*)$/gim)].map((m) => m[1]!.trim());
}

/** Joins PATH lists, keeping the first occurrence of each directory (case-insensitive on Windows). */
export function mergePathLists(lists: (string | undefined | null)[], platform: NodeJS.Platform): string {
  const p = pathApi(platform);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const raw of (list ?? "").split(p.delimiter)) {
      const dir = raw.trim().replace(/^"(.*)"$/, "$1");
      if (!dir) continue;
      let key = dir.replace(/[\\/]+$/, "") || dir;
      if (platform === "win32") key = key.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(dir);
    }
  }
  return out.join(p.delimiter);
}

/** Editors of macOS whose command waits in the app until the user asks for it in the PATH. */
const MAC_EDITORS: Record<string, string> = { code: "Visual Studio Code", cursor: "Cursor" };

/** Directories where CLIs are commonly installed but that a partial PATH may miss. */
export function extraDirs(ctx: ResolveContext, name?: string): string[] {
  const p = pathApi(ctx.platform);
  const get = (n: string) => envValue(ctx.env, n, ctx.platform) || undefined;
  const dirs: (string | undefined)[] = [];
  const under = (base: string | undefined, ...parts: string[]) => (base ? p.join(base, ...parts) : undefined);

  if (ctx.platform === "win32") {
    const home = get("USERPROFILE") ?? ctx.home;
    const local = get("LOCALAPPDATA") ?? under(home, "AppData", "Local");
    const roaming = get("APPDATA") ?? under(home, "AppData", "Roaming");
    dirs.push(
      under(home, ".local", "bin"),
      under(home, ".claude", "local"),
      under(roaming, "npm"),
      get("PNPM_HOME"),
      under(local, "pnpm"),
      get("NVM_SYMLINK"),
      get("NVM_HOME"),
      get("FNM_MULTISHELL_PATH"),
      under(get("VOLTA_HOME"), "bin"),
      under(local, "Volta", "bin"),
      under(get("SCOOP"), "shims"),
      under(home, "scoop", "shims"),
      under(home, ".bun", "bin"),
      under(local, "Yarn", "bin"),
      under(local, "Microsoft", "WinGet", "Links"),
      under(local, "cursor-agent"),
      under(local, "agy", "bin"),
      under(local, "Programs", "cursor", "resources", "app", "bin"),
      under(local, "Programs", "Antigravity", "bin"),
      under(local, "Programs", "Antigravity"),
    );
    if (name && /^[\w.-]+$/.test(name)) {
      // The last two: cloudflared, whose installer changes a PATH this process does not see.
      dirs.push(under(local, "Programs", name), under(local, "Programs", name, "bin"), under(get("ProgramFiles"), name), under(get("ProgramFiles(x86)"), name));
    }
  } else {
    const home = get("HOME") ?? ctx.home;
    dirs.push(
      under(home, ".local", "bin"),
      under(home, ".claude", "local"),
      "/opt/homebrew/bin",
      "/usr/local/bin",
      under(home, ".bun", "bin"),
      under(get("VOLTA_HOME"), "bin"),
      under(home, ".volta", "bin"),
      get("PNPM_HOME"),
      ctx.platform === "darwin" ? under(home, "Library", "pnpm") : under(home, ".local", "share", "pnpm"),
      under(home, ".npm-global", "bin"),
    );
    const app = ctx.platform === "darwin" && name && MAC_EDITORS[name];
    if (app) dirs.push(...["/Applications", under(home, "Applications")].map((apps) => under(apps, `${app}.app`, "Contents", "Resources", "app", "bin")));
  }
  return [...new Set(dirs.filter((d): d is string => !!d))];
}

/** Paths listed by `where.exe`, keeping only launchable files (no extensionless sh shims). */
export function parseWhereOutput(stdout: string): string[] {
  const found = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && WIN_EXTS.includes(win32.extname(l).toLowerCase()));
  // Same preference as the PATH lookup: .exe, then .cmd, .bat, .com.
  return found.sort((a, b) => WIN_EXTS.indexOf(win32.extname(a).toLowerCase()) - WIN_EXTS.indexOf(win32.extname(b).toLowerCase()));
}

/**
 * Finds a command: absolute or relative path, then PATH, then the extra directories, then
 * `where.exe` on Windows. On Windows, only `.exe`, `.cmd`, `.bat` and `.com` files are returned
 * (in that order within a directory): the extensionless npm shim is a sh script.
 */
export function findCommand(command: string, ctx: ResolveContext): string | null {
  if (!command) return null;
  const win = ctx.platform === "win32";
  const p = pathApi(ctx.platform);
  const candidates = (base: string) => {
    if (!win) return [base];
    const ext = p.extname(base).toLowerCase();
    return WIN_EXTS.includes(ext) ? [base] : WIN_EXTS.map((e) => base + e);
  };
  const inDir = (dir: string) => candidates(p.join(dir, command)).find(ctx.isFile) ?? null;

  if (p.isAbsolute(command) || command.includes("/") || (win && command.includes("\\"))) {
    // cmd.exe would take what follows a slash for an option.
    return candidates(win ? command.replaceAll("/", "\\") : command).find(ctx.isFile) ?? null;
  }
  const dirs = (envValue(ctx.env, "PATH", ctx.platform) ?? "").split(p.delimiter).map((d) => d.trim().replace(/^"(.*)"$/, "$1"));
  for (const dir of [...dirs, ...extraDirs(ctx, command)]) {
    if (!p.isAbsolute(dir)) continue;
    const found = inDir(dir);
    if (found) return found;
  }
  if (win && ctx.where) {
    const out = ctx.where(command);
    if (out) return parseWhereOutput(out).find(ctx.isFile) ?? null;
  }
  return null;
}

/** What to hand to `child_process.spawn` to launch a resolved command. */
export interface SpawnPlan {
  command: string;
  args: string[];
  /** Arguments already quoted for cmd.exe. */
  verbatim: boolean;
}

export interface PlanContext {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  isFile: (path: string) => boolean;
  /** Reads a `.cmd` file to unwrap npm shims; omitted, every `.cmd` goes through cmd.exe. */
  readFile?: (path: string) => string | null;
  /** Locates `node` when an npm shim does not sit next to a node.exe. */
  findNode?: () => string | null;
}

/** cmd.exe metacharacters, escaped with a caret. */
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;

/** Quotes one argument for `cmd.exe /d /s /c` running a batch file (same rules as cross-spawn). */
export function quoteCmdArg(arg: string, doubleEscape = true): string {
  // Backslashes before a quote or at the end are doubled, quotes are escaped (MSVCRT rules).
  let s = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1");
  s = `"${s}"`.replace(CMD_META, "^$1");
  // A batch file re-parses its arguments when it forwards them (`%*`): escape twice.
  return doubleEscape ? s.replace(CMD_META, "^$1") : s;
}

/**
 * The target of an npm/pnpm `.cmd` shim (`"%dp0%\node_modules\pkg\cli.js" %*`), as an absolute path.
 * Null when the file does not look like a shim.
 */
export function parseCmdShim(content: string, shimPath: string): string | null {
  const m = /"%~?dp0%?\\([^"]+)"\s+%\*/i.exec(content);
  if (!m) return null;
  return win32.resolve(win32.dirname(shimPath), m[1]!);
}

/**
 * How to spawn a resolved command without ENOENT or EINVAL on Windows:
 * - `.exe`/`.com`: directly;
 * - npm shim `.cmd` pointing at a JS file: `node <script>` directly (no cmd.exe, so prompts with
 *   quotes, `%` or newlines pass untouched); pointing at an `.exe`: that `.exe`;
 * - any other `.cmd`/`.bat`: `cmd.exe /d /s /c "<quoted command line>"` with verbatim arguments.
 */
export function planSpawn(file: string, args: string[], ctx: PlanContext): SpawnPlan {
  if (ctx.platform !== "win32") return { command: file, args, verbatim: false };
  const ext = win32.extname(file).toLowerCase();
  if (ext !== ".cmd" && ext !== ".bat") return { command: file, args, verbatim: false };

  const content = ctx.readFile?.(file);
  const target = content ? parseCmdShim(content, file) : null;
  if (target) {
    const targetExt = win32.extname(target).toLowerCase();
    if ((targetExt === ".exe" || targetExt === ".com") && ctx.isFile(target)) return { command: target, args, verbatim: false };
    if ([".js", ".cjs", ".mjs"].includes(targetExt) && ctx.isFile(target)) {
      const local = win32.join(win32.dirname(file), "node.exe");
      const node = ctx.isFile(local) ? local : (ctx.findNode?.() ?? null);
      if (node) return { command: node, args: [target, ...args], verbatim: false };
    }
  }

  const comspec = envValue(ctx.env, "ComSpec", "win32") || win32.join(envValue(ctx.env, "SystemRoot", "win32") || "C:\\Windows", "System32", "cmd.exe");
  // The path is plainly quoted (spaces in the user name); the arguments use caret escapes.
  const line = [`"${file}"`, ...args.map((a) => quoteCmdArg(a))].join(" ");
  return { command: comspec, args: ["/d", "/s", "/c", `"${line}"`], verbatim: true };
}

/** A Windows system tool by absolute path (`reg`, `where`, `taskkill`), so a partial PATH does not matter. */
export function systemTool(name: string, env: NodeJS.ProcessEnv): string {
  return win32.join(envValue(env, "SystemRoot", "win32") || "C:\\Windows", "System32", name);
}
