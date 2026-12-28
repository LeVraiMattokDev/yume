import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { copyFile, mkdir, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ThreadWorktree } from "@yume/protocol";
import { git } from "./git.ts";
import { childEnv, killTree } from "./providers/process.ts";

const OUTPUT_MAX = 6000;

/**
 * Copies files of the project that git ignores (`.env`, a local config) into a worktree. `patterns` are paths
 * of the project folder, with `*` and `**`. A file git does not ignore is never copied: it would end up in a
 * commit of the thread. What the worktree already has stays as it is.
 */
export async function copyIgnored(project: string, worktree: ThreadWorktree, patterns: string[]): Promise<{ copied: string[]; unmatched: string[] }> {
  const top = await realpath((await git(project, ["rev-parse", "--show-toplevel"])).stdout.trim());
  const copied = new Set<string>();
  const unmatched: string[] = [];
  for (const pattern of patterns) {
    const listed = await git(project, ["ls-files", "--full-name", "--others", "--ignored", "--exclude-standard", "-z", "--", `:(glob)${pattern.replaceAll("\\", "/")}`]);
    // One that ends with a slash is another repository.
    const files = listed.stdout.split("\0").filter((file) => file && !file.endsWith("/"));
    if (!files.length) unmatched.push(pattern);
    for (const file of files) {
      const target = join(worktree.path, file);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(join(top, file), target, constants.COPYFILE_EXCL).then(
        () => copied.add(file),
        (err: NodeJS.ErrnoException) => {
          if (err.code !== "EEXIST") throw err;
        },
      );
    }
  }
  return { copied: [...copied], unmatched };
}

/** Runs a command of the project in the system's shell, as a script of package.json would be. Resolves with the end of its output. */
export function runCommand(command: string, opts: { cwd: string; env: NodeJS.ProcessEnv; signal: AbortSignal }): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    let output = "";
    const add = (data: Buffer) => {
      output = (output + data.toString("utf8")).slice(-OUTPUT_MAX);
    };
    // Its own group on POSIX, so that a stop reaches what it started.
    const child = spawn(command, { shell: true, cwd: opts.cwd, env: childEnv(opts.env), stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32" });
    const stop = () => killTree(child.pid, "SIGKILL");
    const end = (ok: boolean) => {
      opts.signal.removeEventListener("abort", stop);
      resolve({ ok, output: output.trim() });
    };
    child.stdout.on("data", add);
    child.stderr.on("data", add);
    child.once("error", (err) => {
      output += err.message;
      end(false);
    });
    child.once("close", (code) => end(code === 0));
    opts.signal.addEventListener("abort", stop, { once: true });
    if (opts.signal.aborted) stop();
  });
}
