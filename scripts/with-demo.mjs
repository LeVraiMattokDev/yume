#!/usr/bin/env node
/**
 * Runs a script against a demo Yume of its own (daemon, Vite, demo data), then stops everything:
 *   node scripts/with-demo.mjs scripts/ui-checks.mjs [args]
 * The demo has its own home folder and ports, and stand-ins for the agents: it never reads your
 * threads nor starts a real agent. Env: YUME_DEMO_HOME keeps the home folder there (it must not exist yet).
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";

const windows = process.platform === "win32";
const repo = resolve(import.meta.dirname, "..");
const daemonDir = join(repo, "packages/daemon");
const desktopDir = join(repo, "apps/desktop");
const [script, ...args] = process.argv.slice(2);
if (!script) throw new Error("Usage: node scripts/with-demo.mjs <script> [args]");

const kept = process.env.YUME_DEMO_HOME ? resolve(process.env.YUME_DEMO_HOME) : null;
if (kept && existsSync(kept)) throw new Error(`${kept} already exists`);
const home = kept ?? mkdtempSync(join(tmpdir(), "yume-demo-"));
const project = join(home, "projects/yume");
const portfolio = join(home, "projects/portfolio");
const uiPort = 1431;
const url = `http://localhost:${uiPort}`;

for (const dir of ["bin", "tmp", "Pictures/2026", "AppData/Local", "AppData/Roaming", "projects/portfolio"]) mkdirSync(join(home, dir), { recursive: true });
writeFileSync(join(home, ".bashrc"), "PS1='\\[\\e[38;5;111m\\]\\W\\[\\e[0m\\] $ '\nexport GIT_PAGER=cat\n");

/** Answers `--version` and nothing else. */
function agent(name, version) {
  const file = join(home, "bin", windows ? `${name}.cmd` : name);
  const body = windows ? `@echo off\r\nif "%~1"=="--version" echo ${version}& exit /b 0\r\nexit /b 1\r\n` : `#!/bin/sh\n[ "$1" = --version ] && echo "${version}" && exit 0\nexit 1\n`;
  writeFileSync(file, body, { mode: 0o755 });
  return file;
}

const missing = join(home, "bin/none");
/** What `demo-branch.mjs` leaves for the stand-in of the GitHub CLI. */
const pulls = join(home, "pulls.json");
const gh = [process.execPath, join(repo, "scripts/demo-gh.mjs"), pulls].map((part) => `"${part}"`).join(" ");
writeFileSync(join(home, "bin", windows ? "gh.cmd" : "gh"), windows ? `@${gh} %*\r\n` : `#!/bin/sh\nexec ${gh} "$@"\n`, { mode: 0o755 });
const pathKey = Object.keys(process.env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
const env = {
  ...process.env,
  [pathKey]: join(home, "bin") + delimiter + (process.env[pathKey] ?? ""),
  HOME: home,
  USERPROFILE: home,
  APPDATA: join(home, "AppData/Roaming"),
  LOCALAPPDATA: join(home, "AppData/Local"),
  TEMP: join(home, "tmp"),
  TMP: join(home, "tmp"),
  TMPDIR: join(home, "tmp"),
  YUME_DATA_DIR: join(home, ".yume"),
  YUME_PORT: "7431",
  YUME_HOSTNAME: "yume-local",
  YUME_ALLOWED_ORIGINS: url,
  YUME_UI_URL: url,
  YUME_NO_PRICE_FEED: "1",
  YUME_DEMO_SITE_PORT: "5183",
  YUME_DEMO_PROJECT: project,
  YUME_DEMO_PROJECT_2: portfolio,
  YUME_DEMO_PULLS: pulls,
  YUME_CLAUDE_BIN: agent("claude", "2.1.356 (Claude Code)"),
  YUME_CODEX_BIN: agent("codex", "codex-cli 0.179.0"),
  YUME_GEMINI_BIN: agent("gemini", "0.74.1"),
  YUME_CURSOR_BIN: agent("cursor-agent", "2026.12.29-c9d2c23"),
  YUME_AGY_BIN: missing,
  YUME_VIBE_ACP_BIN: missing,
};
delete env.YUME_TOKEN;
delete env.TAURI_DEV_HOST;

const git = (cwd, ...rest) => execFileSync("git", rest, { cwd, env, stdio: ["ignore", "ignore", "inherit"] });
const identity = (cwd) => {
  git(cwd, "config", "user.name", "demo");
  git(cwd, "config", "user.email", "demo@example.com");
};
git(repo, "clone", "--quiet", "--no-hardlinks", repo, project);
git(project, "switch", "--quiet", "-C", "main");
git(project, "remote", "remove", "origin");
identity(project);
git(portfolio, "init", "--quiet", "-b", "main");
identity(portfolio);
writeFileSync(join(portfolio, "README.md"), "# Portfolio\n");
git(portfolio, "add", ".");
git(portfolio, "commit", "--quiet", "-m", "docs: first page");
// The demo MCP server runs from the cloned project, which has no dependencies installed.
const modules = join(home, "node_modules");
symlinkSync(join(daemonDir, "node_modules"), modules, "junction");

const children = [];
function start(cwd, ...rest) {
  const child = spawn(process.execPath, rest, { cwd, env, detached: !windows, stdio: ["ignore", "inherit", "inherit"] });
  children.push(child);
  return child;
}
const run = (cwd, ...rest) =>
  new Promise((done) => {
    const child = start(cwd, ...rest);
    child.once("exit", (code) => done(code ?? 1));
  });

function stop() {
  for (const child of children) {
    if (!child.pid || child.exitCode !== null) continue;
    try {
      if (windows) execFileSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
      else process.kill(-child.pid, "SIGTERM");
    } catch {
      // Already stopped.
    }
  }
}

async function until(what, ready) {
  for (const end = Date.now() + 60_000; Date.now() < end; ) {
    if (await ready()) return;
    const failed = children.find((child) => child.exitCode !== null || child.signalCode !== null);
    if (failed) throw new Error(`${failed.spawnargs.slice(1).join(" ")} exited (${failed.signalCode ?? failed.exitCode}) while waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`${what} did not start`);
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    stop();
    process.exit(1);
  });
}

let code = 1;
try {
  start(daemonDir, "--import", "tsx", "src/main.ts", "--mock");
  start(desktopDir, "node_modules/vite/bin/vite.js", "--port", String(uiPort));
  await until("The daemon", () => existsSync(join(home, ".yume/daemon.json")));
  await until("Vite", () => fetch(url).then((r) => r.ok, () => false));
  code = await run(daemonDir, "--import", "tsx", "scripts/seed-demo.ts");
  if (code === 0) code = await run(repo, resolve(script), ...args);
} finally {
  stop();
  unlinkSync(modules);
  // Windows lets go of the files of a stopped process a little later. `rmSync` does not try again there.
  if (!kept) await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
process.exit(code);
