import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

// Only exact local branch names are accepted. Never check out files in the developer's tree.
export function head(repo, branch) {
  const ref = "refs/heads/" + branch;
  git(repo, "check-ref-format", ref);
  return git(repo, "show-ref", "--verify", "--hash", ref);
}

export function sync(repo, dir, branch) {
  const sha = head(repo, branch);
  if (!existsSync(dir)) git(repo, "clone", "--quiet", "--no-checkout", "--no-hardlinks", "--", repo, dir);
  if (!existsSync(join(dir, ".git")) || resolve(git(dir, "remote", "get-url", "origin")) !== resolve(repo)) {
    throw new Error("Unexpected nightly directory: " + dir);
  }
  git(dir, "fetch", "--quiet", "--no-tags", "origin", sha);
  git(dir, "switch", "--quiet", "--detach", sha);
  return sha;
}

function main() {
  const { values, positionals } = parseArgs({ options: { web: { type: "boolean" } }, allowPositionals: true });
  if (positionals.length > 1) throw new Error("Usage: pnpm nightly [branch] [--web]");
  let branch = positionals[0] ?? "main";
  const repo = resolve(import.meta.dirname, "..");
  const root = join(homedir(), ".yume-nightly-local");
  const dir = join(root, "source");
  mkdirSync(root, { recursive: true });
  const env = { ...process.env, YUME_DATA_DIR: join(root, "data"), YUME_PORT: "7421" };
  const pnpm = process.env.npm_execpath;
  if (!pnpm) throw new Error("Run with pnpm nightly");
  let current;
  function update() {
    if (head(repo, branch) === current) return;
    const next = sync(repo, dir, branch);
    if (!current || git(dir, "diff", "--name-only", current, next, "--", "pnpm-lock.yaml", "pnpm-workspace.yaml", "**/package.json", "package.json")) {
      execFileSync(process.execPath, [pnpm, "install", "--frozen-lockfile"], { cwd: dir, env, stdio: "inherit" });
    }
    current = next;
    console.log("[nightly]", branch, current.slice(0, 10));
  }
  update();
  const children = [];
  function stop(code) {
    for (const child of children) {
      if (!child.pid || child.exitCode !== null) continue;
      try {
        if (process.platform === "win32") execFileSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
        else process.kill(-child.pid, "SIGTERM");
      } catch { /* Already stopped. */ }
    }
    process.exit(code);
  }
  function start(...args) {
    const child = spawn(process.execPath, [pnpm, ...args], {
      cwd: dir, env, detached: process.platform !== "win32", stdio: ["ignore", "inherit", "inherit"],
    });
    children.push(child);
    child.once("exit", (code) => stop(code ?? 1));
    child.once("error", (error) => { console.error(error); stop(1); });
  }
  process.once("SIGINT", () => stop(0));
  process.once("SIGTERM", () => stop(0));
  start("dev:daemon");
  if (values.web) start("dev:ui");
  else {
    const config = join(root, "tauri.local.conf.json");
    writeFileSync(config, JSON.stringify({ identifier: "ch.mattok.yume.nightly.local", productName: "Yume Nightly Local" }));
    start("tauri", "dev", "--config", config);
  }

  console.log("Type a trusted local branch name and press Enter to switch. Ctrl+C to exit.");
  function poll() {
    try { update(); } catch (error) { console.error(error.message); }
  }
  setInterval(poll, 2000);
  if (process.stdin.isTTY) {
    const input = createInterface({ input: process.stdin });
    input.on("SIGINT", () => stop(0));
    input.on("line", (line) => {
      try {
        head(repo, line.trim());
        branch = line.trim();
        console.log("Following", branch);
        poll();
      } catch { console.error("Unknown local branch:", line); }
    });
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main();
