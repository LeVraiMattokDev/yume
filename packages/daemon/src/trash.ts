import { existsSync, mkdirSync, readdirSync, renameSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { nanoid } from "nanoid";

/** A program that just closed may hold its files for a few seconds (Windows). */
const TRIES = 25;
const TRY_EVERY_MS = 200;

/** Where files and folders are deleted: they leave their place in one move, so nothing opens them half gone. */
export class Trash {
  constructor(private readonly dir: string) {
    // Left there if Yume was closed in the middle of a deletion.
    for (const name of existsSync(dir) ? readdirSync(dir) : []) void this.empty(join(dir, name));
  }

  /** Deletes `path`, and answers once nothing is left of it. Throws, with everything still in place, while a program uses it. */
  async erase(path: string): Promise<void> {
    const gone = await this.move(path);
    if (gone) await this.empty(gone);
  }

  /** The same for what may be large: answers once `path` is free, its files go in the background. */
  async take(path: string): Promise<void> {
    const gone = await this.move(path);
    if (gone) void this.empty(gone);
  }

  private async move(path: string): Promise<string | null> {
    if (!existsSync(path)) return null;
    const gone = join(this.dir, nanoid(10));
    mkdirSync(this.dir, { recursive: true });
    for (let left = TRIES; ; left--) {
      try {
        renameSync(path, gone);
        return gone;
      } catch (err) {
        if (!left) throw err;
        await new Promise((next) => setTimeout(next, TRY_EVERY_MS));
      }
    }
  }

  private empty(path: string): Promise<void> {
    return rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch((err: unknown) => console.error(`[trash] could not delete ${path}`, err));
  }
}
