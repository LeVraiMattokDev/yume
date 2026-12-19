import { spawn as spawnRaw } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import spawn from "cross-spawn";

/**
 * Lancement des CLI d'agents.
 *
 * Deux stratégies derrière une même interface :
 * - "pipe" (défaut) : stdin/stdout séparés. Idéal pour les flux JSON (`claude -p --output-format stream-json`,
 *   `codex exec --json`) : pas d'écho, pas de reflow de lignes (ConPTY sur Windows recoupe les lignes longues).
 * - "pty" : pseudo-terminal via node-pty. Nécessaire pour les CLI interactifs (TUI) et pour un futur panneau
 *   xterm.js ; le prompt est alors passé en argument.
 */
export type ProcessMode = "pipe" | "pty";

export interface RunProcessOptions {
  command: string;
  args: string[];
  cwd: string;
  env?: NodeJS.ProcessEnv;
  /** Contenu envoyé sur stdin puis fermé (mode pipe uniquement). */
  stdin?: string;
  signal: AbortSignal;
  /** Chaque ligne complète de stdout, sans fin de ligne ni séquences ANSI. */
  onLine: (line: string) => void;
  /** Données brutes (stderr en mode pipe, tout le flux en mode pty). */
  onRaw?: (data: string) => void;
}

export interface ProcessResult {
  exitCode: number | null;
  signal: string | null;
  stderrTail: string;
  aborted: boolean;
}

// eslint-disable-next-line no-control-regex
const ANSI_RE = /[\u001B\u009B][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[-a-zA-Z\d/#&.:=?%@~_]*)*)?\u0007)|(?:(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g;

export function stripAnsi(s: string): string {
  return s.replace(ANSI_RE, "");
}

/** Découpe un flux en lignes, en gérant les fragments et les fins de ligne \r\n. */
export class LineSplitter {
  private buffer = "";
  constructor(private readonly onLine: (line: string) => void) {}

  push(chunk: string) {
    this.buffer += chunk;
    let idx: number;
    while ((idx = this.buffer.indexOf("\n")) !== -1) {
      const line = this.buffer.slice(0, idx).replace(/\r$/, "");
      this.buffer = this.buffer.slice(idx + 1);
      this.onLine(line);
    }
  }

  flush() {
    if (this.buffer.length > 0) {
      const line = this.buffer.replace(/\r$/, "");
      this.buffer = "";
      this.onLine(line);
    }
  }
}

/** Résout un exécutable dans le PATH (gère PATHEXT sous Windows : claude.cmd, codex.exe…). */
export function resolveCommand(command: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const isFile = (p: string) => {
    try {
      return existsSync(p) && statSync(p).isFile();
    } catch {
      return false;
    }
  };
  const exts =
    process.platform === "win32" ? (env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM").split(";").map((e) => e.toLowerCase()) : [""];
  const candidates = (base: string) => (process.platform === "win32" ? ["", ...exts].map((e) => base + e) : [base]);

  if (isAbsolute(command) || command.includes("/") || command.includes("\\")) {
    return candidates(command).find(isFile) ?? null;
  }
  for (const dir of (env.PATH ?? env.Path ?? "").split(delimiter)) {
    if (!dir) continue;
    const found = candidates(join(dir, command)).find(isFile);
    if (found) return found;
  }
  return null;
}

/** Environnement commun des CLI : UTF-8 partout, pas de couleurs ni de pager (sortie JSON). */
export function childEnv(extra?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return {
    ...process.env,
    FORCE_COLOR: "0",
    NO_COLOR: "1",
    PYTHONIOENCODING: "utf-8",
    PYTHONUTF8: "1",
    LANG: process.env.LANG && /utf-?8/i.test(process.env.LANG) ? process.env.LANG : "C.UTF-8",
    GIT_PAGER: "cat",
    PAGER: "cat",
    ...extra,
  };
}

/**
 * Arrête un processus et tous ses descendants.
 * POSIX : le CLI est lancé dans son propre groupe (detached) → signal au groupe entier.
 * Windows : `taskkill /T /F` (SIGTERM n'atteint pas les sous-processus).
 */
export function killTree(pid: number | undefined, signal: NodeJS.Signals = "SIGTERM") {
  if (!pid) return;
  if (process.platform === "win32") {
    const args = ["/PID", String(pid), "/T"];
    if (signal === "SIGKILL") args.push("/F");
    try {
      spawnRaw("taskkill", args, { stdio: "ignore", windowsHide: true }).on("error", () => {});
    } catch {
      // processus déjà terminé
    }
    return;
  }
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      process.kill(pid, signal);
    } catch {
      // processus déjà terminé
    }
  }
}

/** Délai entre l'arrêt gracieux et l'arrêt forcé. */
export const KILL_GRACE_MS = 1500;

export function runProcess(mode: ProcessMode, opts: RunProcessOptions): Promise<ProcessResult> {
  return mode === "pty" ? runPty(opts) : runPipe(opts);
}

function runPipe(opts: RunProcessOptions): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    let stderrTail = "";
    let aborted = false;
    const child = spawn(opts.command, opts.args, {
      cwd: opts.cwd,
      env: childEnv(opts.env),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      // Groupe de processus dédié (POSIX) pour pouvoir arrêter l'arbre entier.
      detached: process.platform !== "win32",
    });

    const stdout = new LineSplitter((line) => opts.onLine(stripAnsi(line)));
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (d: string) => stdout.push(d));
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (d: string) => {
      stderrTail = (stderrTail + d).slice(-4000);
      opts.onRaw?.(d);
    });

    const onAbort = () => {
      aborted = true;
      // Windows : pas de SIGINT fiable → arrêt de l'arbre directement.
      killTree(child.pid, process.platform === "win32" ? "SIGTERM" : "SIGINT");
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) killTree(child.pid, "SIGKILL");
      }, KILL_GRACE_MS).unref();
    };
    if (opts.signal.aborted) onAbort();
    opts.signal.addEventListener("abort", onAbort, { once: true });

    child.on("error", (err) => {
      opts.signal.removeEventListener("abort", onAbort);
      reject(err);
    });
    child.on("close", (exitCode, signal) => {
      opts.signal.removeEventListener("abort", onAbort);
      stdout.flush();
      resolve({ exitCode, signal, stderrTail, aborted });
    });

    if (opts.stdin !== undefined) child.stdin?.end(opts.stdin);
    else child.stdin?.end();
  });
}

async function runPty(opts: RunProcessOptions): Promise<ProcessResult> {
  const pty = await import("node-pty").catch((err: unknown) => {
    throw new Error(`node-pty indisponible (${String(err)}). Relance le daemon sans --pty.`);
  });
  const file = resolveCommand(opts.command, { ...process.env, ...opts.env }) ?? opts.command;
  return new Promise((resolve) => {
    let tail = "";
    let aborted = false;
    const term = pty.spawn(file, opts.args, {
      name: "xterm-256color",
      // Très large : limite le reflow des longues lignes JSON par ConPTY (Windows).
      cols: 8000,
      rows: 40,
      cwd: opts.cwd,
      env: childEnv(opts.env) as Record<string, string>,
    });
    const lines = new LineSplitter((line) => {
      const clean = stripAnsi(line).trim();
      if (clean) opts.onLine(clean);
    });
    term.onData((d) => {
      tail = (tail + d).slice(-4000);
      opts.onRaw?.(d);
      lines.push(d);
    });
    const onAbort = () => {
      aborted = true;
      term.write("\x03");
      setTimeout(() => {
        killTree(term.pid, "SIGKILL");
        term.kill();
      }, KILL_GRACE_MS).unref();
    };
    if (opts.signal.aborted) onAbort();
    opts.signal.addEventListener("abort", onAbort, { once: true });
    term.onExit(({ exitCode, signal }) => {
      opts.signal.removeEventListener("abort", onAbort);
      lines.flush();
      resolve({ exitCode, signal: signal ? String(signal) : null, stderrTail: stripAnsi(tail), aborted });
    });
  });
}

/** Exécute une commande courte et renvoie sa sortie standard (null si échec ou délai dépassé). */
/**
 * Texte d'aide d'un CLI : stdout et stderr réunis, quel que soit le code de sortie
 * (les CLI en Go impriment l'aide sur stderr).
 */
export function captureHelp(command: string, args = ["--help"], timeoutMs = 8000): Promise<string | null> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true, env: childEnv() });
    let out = "";
    const timer = setTimeout(() => {
      killTree(child.pid, "SIGKILL");
      resolve(out || null);
    }, timeoutMs);
    for (const stream of [child.stdout, child.stderr]) {
      stream?.setEncoding("utf8");
      stream?.on("data", (d: string) => (out = (out + d).slice(0, 200_000)));
    }
    child.on("error", () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on("close", () => {
      clearTimeout(timer);
      resolve(out || null);
    });
  });
}

export function captureOutput(command: string, args: string[], timeoutMs = 4000, cwd?: string): Promise<string | null> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "ignore"], windowsHide: true, env: childEnv(), cwd });
    let out = "";
    const timer = setTimeout(() => {
      killTree(child.pid, "SIGKILL");
      resolve(null);
    }, timeoutMs);
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (d: string) => (out += d));
    child.on("error", () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(code === 0 ? out : null);
    });
  });
}

/** Lit la version d'un CLI (`<cmd> --version`), avec délai maximal. */
export async function readVersion(command: string, args = ["--version"], timeoutMs = 4000): Promise<string | null> {
  const out = await captureOutput(command, args, timeoutMs);
  return out?.trim().split("\n")[0]?.trim() || null;
}
