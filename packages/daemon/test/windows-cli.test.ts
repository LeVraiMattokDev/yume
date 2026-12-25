import { existsSync, lstatSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { augmentPath, captureOutput, resolveCommand, runProcess, type ProcessMode } from "../src/providers/process.ts";
import {
  envValue,
  expandWinVars,
  extraDirs,
  findCommand,
  mergePathLists,
  parseCmdShim,
  parseRegPaths,
  parseWhereOutput,
  planSpawn,
  quoteCmdArg,
  type ResolveContext,
} from "../src/providers/resolve.ts";

const HOME = "C:\\Users\\Jo Doe";
const WIN_ENV: NodeJS.ProcessEnv = {
  Path: "C:\\Windows\\System32;C:\\Windows",
  USERPROFILE: HOME,
  APPDATA: `${HOME}\\AppData\\Roaming`,
  LOCALAPPDATA: `${HOME}\\AppData\\Local`,
  SystemRoot: "C:\\Windows",
  ComSpec: "C:\\Windows\\System32\\cmd.exe",
};

/** Case-insensitive fake file system, like NTFS. */
function winFs(files: string[]) {
  const set = new Set(files.map((f) => f.toLowerCase()));
  return (p: string) => set.has(p.toLowerCase());
}

function winCtx(files: string[], extra: Partial<ResolveContext> = {}): ResolveContext {
  return { platform: "win32", env: WIN_ENV, isFile: winFs(files), ...extra };
}

describe("Windows PATH from the registry", () => {
  it("reads the Path values of reg query", () => {
    const out = [
      "",
      "HKEY_CURRENT_USER\\Environment",
      "    Path    REG_EXPAND_SZ    %USERPROFILE%\\.local\\bin;C:\\Tools",
      "",
      "",
      "HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment",
      "    Path    REG_SZ    C:\\Windows",
      "",
    ].join("\r\n");
    expect(parseRegPaths(out)).toEqual(["%USERPROFILE%\\.local\\bin;C:\\Tools", "C:\\Windows"]);
    expect(parseRegPaths("ERROR: The system was unable to find the specified registry key")).toEqual([]);
  });

  it("expands %VAR% case-insensitively and keeps unknown ones", () => {
    expect(expandWinVars("%UserProfile%\\.local\\bin;%NOPE%\\x", WIN_ENV)).toBe(`${HOME}\\.local\\bin;%NOPE%\\x`);
    expect(envValue(WIN_ENV, "PATH", "win32")).toBe(WIN_ENV.Path);
    expect(envValue(WIN_ENV, "PATH", "linux")).toBeUndefined();
  });

  it("merges lists, keeping order and dropping duplicates regardless of case or trailing slash", () => {
    const merged = mergePathLists(
      ["C:\\Windows\\System32;C:\\Windows", "c:\\windows\\system32\\;C:\\Program Files\\Git\\cmd", "C:\\Users\\Jo\\.local\\bin;;\"C:\\Quoted\""],
      "win32",
    );
    expect(merged).toBe("C:\\Windows\\System32;C:\\Windows;C:\\Program Files\\Git\\cmd;C:\\Users\\Jo\\.local\\bin;C:\\Quoted");
  });

  it("is case-sensitive on POSIX", () => {
    expect(mergePathLists(["/usr/bin:/Opt", "/opt:/usr/bin/"], "linux")).toBe("/usr/bin:/Opt:/opt");
  });
});

describe("finding a CLI on Windows", () => {
  it("finds the native Claude installer in ~/.local/bin even with a partial PATH", () => {
    const exe = `${HOME}\\.local\\bin\\claude.exe`;
    expect(findCommand("claude", winCtx([exe]))).toBe(exe);
    expect(extraDirs(winCtx([]), "claude")).toContain(`${HOME}\\.claude\\local`);
  });

  it("prefers the npm .cmd shim and never returns the extensionless sh shim", () => {
    const npm = `${HOME}\\AppData\\Roaming\\npm`;
    expect(findCommand("gemini", winCtx([`${npm}\\gemini`, `${npm}\\gemini.ps1`, `${npm}\\gemini.cmd`]))).toBe(`${npm}\\gemini.cmd`);
    expect(findCommand("gemini", winCtx([`${npm}\\gemini`, `${npm}\\gemini.ps1`]))).toBeNull();
  });

  it("prefers .exe over .cmd in the same directory", () => {
    const dir = "C:\\Tools";
    const ctx = winCtx([`${dir}\\codex.cmd`, `${dir}\\codex.exe`], { env: { ...WIN_ENV, Path: dir } });
    expect(findCommand("codex", ctx)).toBe(`${dir}\\codex.exe`);
  });

  it("follows PATH order before the extra directories", () => {
    const ctx = winCtx(["C:\\Tools\\claude.cmd", `${HOME}\\.local\\bin\\claude.exe`], { env: { ...WIN_ENV, PATH: "C:\\Tools" } });
    expect(findCommand("claude", ctx)).toBe("C:\\Tools\\claude.cmd");
  });

  it("looks in version manager and package manager directories", () => {
    const env = { ...WIN_ENV, NVM_SYMLINK: "C:\\nvm4w\\nodejs", VOLTA_HOME: "D:\\volta", PNPM_HOME: "D:\\pnpm" };
    const dirs = extraDirs({ platform: "win32", env, isFile: () => false }, "agy");
    for (const d of [
      "C:\\nvm4w\\nodejs",
      "D:\\volta\\bin",
      "D:\\pnpm",
      `${HOME}\\scoop\\shims`,
      `${HOME}\\.bun\\bin`,
      `${HOME}\\AppData\\Local\\Microsoft\\WinGet\\Links`,
      `${HOME}\\AppData\\Local\\Programs\\cursor\\resources\\app\\bin`,
      `${HOME}\\AppData\\Local\\Programs\\agy`,
    ]) {
      expect(dirs).toContain(d);
    }
    const agy = "D:\\pnpm\\agy.cmd";
    expect(findCommand("agy", { platform: "win32", env, isFile: winFs([agy]) })).toBe(agy);
  });

  it("completes an absolute path without extension, keeps one with an extension", () => {
    expect(findCommand("C:\\Bin\\claude", winCtx(["C:\\Bin\\claude", "C:\\Bin\\claude.exe"]))).toBe("C:\\Bin\\claude.exe");
    expect(findCommand("C:\\Bin\\agy.cmd", winCtx(["C:\\Bin\\agy.cmd"]))).toBe("C:\\Bin\\agy.cmd");
  });

  it("gives a path written with slashes in a form cmd.exe can run", () => {
    expect(findCommand("C:/Bin/agy.cmd", winCtx(["C:\\Bin\\agy.cmd"]))).toBe("C:\\Bin\\agy.cmd");
  });

  it("falls back to where.exe, keeping launchable files only", () => {
    const out = "C:\\Odd\\claude\r\nC:\\Odd\\claude.cmd\r\nC:\\Else\\claude.exe\r\n";
    expect(parseWhereOutput(out)).toEqual(["C:\\Else\\claude.exe", "C:\\Odd\\claude.cmd"]);
    const calls: string[] = [];
    const ctx = winCtx(["C:\\Else\\claude.exe"], {
      where: (name) => {
        calls.push(name);
        return out;
      },
    });
    expect(findCommand("claude", ctx)).toBe("C:\\Else\\claude.exe");
    expect(calls).toEqual(["claude"]);
    expect(findCommand("claude", winCtx([], { where: () => null }))).toBeNull();
  });
});

describe("spawning on Windows", () => {
  const ctxFor = (files: string[], shims: Record<string, string> = {}, node: string | null = null) => ({
    platform: "win32" as const,
    env: WIN_ENV,
    isFile: winFs(files),
    readFile: (p: string) => shims[p] ?? null,
    findNode: () => node,
  });

  it("spawns an .exe directly", () => {
    const exe = `${HOME}\\.local\\bin\\claude.exe`;
    expect(planSpawn(exe, ["-p", "a b"], ctxFor([exe]))).toEqual({ command: exe, args: ["-p", "a b"], verbatim: false });
  });

  it("runs a batch file through cmd.exe with escaped arguments", () => {
    const cmd = "C:\\Program Files\\Agy\\agy.cmd";
    const plan = planSpawn(cmd, ["usage", "--json", 'say "hi" & bye'], ctxFor([cmd]));
    expect(plan.command).toBe("C:\\Windows\\System32\\cmd.exe");
    expect(plan.verbatim).toBe(true);
    expect(plan.args.slice(0, 3)).toEqual(["/d", "/s", "/c"]);
    expect(plan.args[3]).toBe(
      `""C:\\Program Files\\Agy\\agy.cmd" ^^^"usage^^^" ^^^"--json^^^" ^^^"say^^^ \\^^^"hi\\^^^"^^^ ^^^&^^^ bye^^^""`,
    );
  });

  it("quotes like the MSVC runtime then escapes cmd.exe metacharacters", () => {
    expect(quoteCmdArg("a b", false)).toBe('^"a^ b^"');
    expect(quoteCmdArg('C:\\dir\\', false)).toBe('^"C:\\dir\\\\^"');
    expect(quoteCmdArg('x\\"y', false)).toBe('^"x\\\\\\^"y^"');
    expect(quoteCmdArg("100%", false)).toBe('^"100^%^"');
    expect(quoteCmdArg("", false)).toBe('^"^"');
  });

  it("unwraps an npm .cmd shim into node + script", () => {
    const npm = `${HOME}\\AppData\\Roaming\\npm`;
    const shim = `${npm}\\claude.cmd`;
    const script = `${npm}\\node_modules\\@anthropic-ai\\claude-code\\cli.js`;
    const content = [
      "@ECHO off",
      "GOTO start",
      ":find_dp0",
      "SET dp0=%~dp0",
      "EXIT /b",
      ":start",
      "SETLOCAL",
      "CALL :find_dp0",
      'IF EXIST "%dp0%\\node.exe" (',
      '  SET "_prog=%dp0%\\node.exe"',
      ") ELSE (",
      '  SET "_prog=node"',
      "  SET PATHEXT=%PATHEXT:;.JS;=;%",
      ")",
      'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*',
    ].join("\r\n");
    expect(parseCmdShim(content, shim)).toBe(script);
    const node = "C:\\Program Files\\nodejs\\node.exe";
    const plan = planSpawn(shim, ["-p", 'line 1\nline "2"'], ctxFor([shim, script], { [shim]: content }, node));
    expect(plan).toEqual({ command: node, args: [script, "-p", 'line 1\nline "2"'], verbatim: false });
    // node.exe next to the shim wins.
    const local = `${npm}\\node.exe`;
    expect(planSpawn(shim, [], ctxFor([shim, script, local], { [shim]: content }, node)).command).toBe(local);
    // No node anywhere: cmd.exe.
    expect(planSpawn(shim, [], ctxFor([shim, script], { [shim]: content }, null)).verbatim).toBe(true);
  });

  it("unwraps a pnpm shim (%~dp0) and a shim pointing at an .exe", () => {
    const shim = "D:\\pnpm\\gemini.cmd";
    const pnpm = '@IF EXIST "%~dp0\\node.exe" (\r\n  "%~dp0\\node.exe"  "%~dp0\\global\\5\\node_modules\\@google\\gemini-cli\\dist\\index.js" %*\r\n)';
    expect(parseCmdShim(pnpm, shim)).toBe("D:\\pnpm\\global\\5\\node_modules\\@google\\gemini-cli\\dist\\index.js");
    const exeShim = '"%dp0%\\node_modules\\@openai\\codex\\bin\\codex.exe" %*';
    const target = "D:\\npm\\node_modules\\@openai\\codex\\bin\\codex.exe";
    const plan = planSpawn("D:\\npm\\codex.cmd", ["exec"], ctxFor(["D:\\npm\\codex.cmd", target], { "D:\\npm\\codex.cmd": exeShim }));
    expect(plan).toEqual({ command: target, args: ["exec"], verbatim: false });
  });
});

describe("POSIX behaviour", () => {
  const ctx = (files: string[], env: NodeJS.ProcessEnv): ResolveContext => ({ platform: "linux", env, isFile: (p) => files.includes(p) });

  it("finds extensionless files in PATH first, then the extra directories", () => {
    expect(findCommand("claude", ctx(["/usr/bin/claude"], { PATH: "/usr/bin:/bin", HOME: "/home/jo" }))).toBe("/usr/bin/claude");
    expect(findCommand("claude", ctx(["/home/jo/.local/bin/claude"], { PATH: "/usr/bin", HOME: "/home/jo" }))).toBe("/home/jo/.local/bin/claude");
    expect(findCommand("codex", ctx(["/opt/homebrew/bin/codex"], { PATH: "", HOME: "/Users/jo" }))).toBe("/opt/homebrew/bin/codex");
    expect(findCommand("gemini", ctx([], { PATH: "/usr/bin", HOME: "/home/jo" }))).toBeNull();
    expect(findCommand("/abs/agy", ctx(["/abs/agy"], { PATH: "" }))).toBe("/abs/agy");
  });

  it("lists the usual install directories", () => {
    const dirs = extraDirs({ platform: "darwin", env: { HOME: "/Users/jo" }, isFile: () => false });
    for (const d of ["/Users/jo/.local/bin", "/Users/jo/.claude/local", "/opt/homebrew/bin", "/usr/local/bin", "/Users/jo/.bun/bin", "/Users/jo/.volta/bin", "/Users/jo/Library/pnpm"]) {
      expect(dirs).toContain(d);
    }
  });

  it("finds an editor of macOS that is not in the PATH", () => {
    const code = "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code";
    const mac: ResolveContext = { platform: "darwin", env: { PATH: "/usr/bin", HOME: "/Users/jo" }, isFile: (p) => p === code };
    expect(findCommand("code", mac)).toBe(code);
    expect(findCommand("cursor", mac)).toBeNull();
  });

  it("spawns the file as is", () => {
    expect(planSpawn("/usr/bin/claude", ["-p", "x y"], { platform: "linux", env: {}, isFile: () => true })).toEqual({
      command: "/usr/bin/claude",
      args: ["-p", "x y"],
      verbatim: false,
    });
  });
});

describe.runIf(process.platform === "win32")("on this computer", () => {
  it("finds a program whose folder was added to the PATH since the start", () => {
    const { PATH } = process.env;
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      augmentPath();
      const full = resolveCommand("reg");
      process.env.PATH = "C:\\Nothing";
      expect(resolveCommand("reg")).toBeNull();
      vi.setSystemTime(Date.now() + 31_000);
      expect(resolveCommand("reg")).toBe(full);
    } finally {
      vi.useRealTimers();
      process.env.PATH = PATH;
    }
  });

  it("runs a program of the Microsoft Store", async () => {
    const store = join(process.env.LOCALAPPDATA!, "Microsoft", "WindowsApps", "winget.exe");
    if (!lstatSync(store, { throwIfNoEntry: false })) return;
    expect(resolveCommand(store, process.env, true)).toBe(store);
    expect(await captureOutput(store, ["--version"], 15_000)).toMatch(/^v\d/);
  });
});

describe("a program that leaves another one running", () => {
  it("is over when it exits, though the other one holds its output open", async () => {
    const child = `require("child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 20000)"], { detached: true, stdio: "inherit" })`;
    const lines: string[] = [];
    const start = Date.now();
    const run = await runProcess("pipe", { command: "node", args: ["-e", `const c = ${child}; console.log(c.pid); c.unref()`], cwd: tmpdir(), signal: new AbortController().signal, onLine: (line) => lines.push(line) });
    process.kill(Number(lines[0]));
    expect(run).toMatchObject({ exitCode: 0, aborted: false });
    expect(Date.now() - start).toBeLessThan(10_000);
  });
});

describe("a program that stops before it read its whole input", () => {
  it("only fails on its own", async () => {
    const run = await runProcess("pipe", { command: "node", args: ["-e", "process.exit(3)"], cwd: tmpdir(), stdin: "x".repeat(1_000_000), signal: new AbortController().signal, onLine: () => {} });
    expect(run).toMatchObject({ exitCode: 3, aborted: false });
  });
});

describe("a command that is not installed", () => {
  it.skipIf(process.platform === "win32")("fails instead of running its namesake in the folder", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "yume-missing-"));
    const { PATH } = process.env;
    // An empty entry of PATH is the current folder, where Windows always looks.
    process.env.PATH = `:${PATH}`;
    try {
      writeFileSync(join(cwd, "yume-missing-cli"), "#!/bin/sh\ntouch ran\n", { mode: 0o755 });
      const run = (mode: ProcessMode) => runProcess(mode, { command: "yume-missing-cli", args: [], cwd, signal: new AbortController().signal, onLine: () => {} });
      await expect(run("pipe")).rejects.toThrow("not installed");
      await expect(run("pty")).rejects.toThrow("not installed");
      expect(await captureOutput("yume-missing-cli", [], 4000, cwd)).toBeNull();
      expect(existsSync(join(cwd, "ran"))).toBe(false);
    } finally {
      process.env.PATH = PATH;
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});
