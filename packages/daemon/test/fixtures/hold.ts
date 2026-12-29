import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync } from "node:fs";
import { dirname } from "node:path";

/** For a test that deletes such a folder: Yume tries for a few seconds. */
export const HELD_MS = 30_000;

/** Keeps a folder from being deleted or moved, as a program that uses it does. Answers how to let go of it. */
export async function holdFolder(dir: string): Promise<() => Promise<void>> {
  if (process.platform !== "win32") {
    chmodSync(dirname(dir), 0o555);
    return async () => chmodSync(dirname(dir), 0o755);
  }
  // Windows keeps the folder a program runs in.
  const child = spawn(process.execPath, ["-e", "process.stdin.resume(); console.log('ready')"], { cwd: dir, stdio: ["pipe", "pipe", "ignore"] });
  await once(child.stdout, "data");
  return async () => {
    const gone = once(child, "exit");
    child.kill();
    await gone;
  };
}
