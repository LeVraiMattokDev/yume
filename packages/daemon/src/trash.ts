import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { nanoid } from "nanoid";

/** A program that just closed may hold its files for a few seconds (Windows). */
const TRIES = 25;
const TRY_EVERY_MS = 200;

/** Next to what is held: where it comes from. */
const NOTE = ".from";

const isLink = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;

/** Files and folders out of their place, until it is sure that they go. */
export interface Held {
  /** Deletes them for good, in the background. */
  drop(): void;
  /** Puts them back. One that cannot go back now does at the next start. */
  restore(): Promise<void>;
}

/** Where files and folders are deleted: they leave their place in one move, so nothing opens them half gone. */
export class Trash {
  private readonly dir: string;

  /** `root`: the folder it deletes from, and from nowhere else. `name`: its own place in there. */
  constructor(
    private readonly root: string,
    name = ".trash",
  ) {
    this.dir = join(root, name);
    if (!existsSync(this.dir) || !this.isOurs(join(this.dir, "any"))) return;
    // Yume was closed in the middle of a deletion: what was only held goes back, the rest goes.
    const names = readdirSync(this.dir);
    const held = names.filter((n) => names.includes(n + NOTE));
    for (const n of held) this.takeBack(join(this.dir, n));
    for (const n of names) if (!held.includes(n) && !held.includes(n.slice(0, -NOTE.length))) void this.empty(join(this.dir, n));
  }

  /** Deletes `path`, and answers once nothing is left of it. Throws, with everything still in place, while a program uses it. */
  async erase(path: string): Promise<void> {
    if (!existsSync(path)) return;
    const gone = this.newPlace(path);
    await move(path, gone);
    await this.empty(gone);
  }

  /** Takes all of these out of their place, or none: throws while a program uses one of them. What is not under the root stays. */
  async hold(paths: string[]): Promise<Held> {
    const held: string[] = [];
    const restore = async () => {
      for (const place of held.splice(0)) await move(place, readFileSync(place + NOTE, "utf8")).then(() => rmSync(place + NOTE), (err: unknown) => console.error(`[trash] could not put ${place} back`, err));
    };
    try {
      for (const path of paths) {
        if (!existsSync(path)) continue;
        if (!this.isOurs(path)) {
          console.warn(`[trash] left alone, not in ${this.root}: ${path}`);
          continue;
        }
        const place = this.newPlace(path);
        writeFileSync(place + NOTE, path);
        try {
          await move(path, place);
        } catch (err) {
          rmSync(place + NOTE);
          throw err;
        }
        held.push(place);
      }
    } catch (err) {
      await restore();
      throw err;
    }
    return {
      restore,
      drop: () => {
        for (const place of held) rmSync(place + NOTE, { force: true });
        for (const place of held) void this.empty(place);
      },
    };
  }

  private newPlace(path: string) {
    const place = join(this.dir, nanoid(10));
    for (const p of [path, place]) if (!this.isOurs(p)) throw new Error(`Not in ${this.root}: ${p}`);
    mkdirSync(this.dir, { recursive: true });
    return place;
  }

  /** Whether `path` is really under the root: no folder on the way is a link. It may be one itself, and goes without what it leads to. */
  private isOurs(path: string) {
    const inside = relative(this.root, path);
    const names = inside.split(sep);
    if (!inside || isAbsolute(inside) || names[0] === "..") return false;
    return !names.some((_, i) => i > 0 && isLink(join(this.root, ...names.slice(0, i))));
  }

  private takeBack(place: string) {
    try {
      const from = readFileSync(place + NOTE, "utf8");
      if (!this.isOurs(from)) return;
      mkdirSync(dirname(from), { recursive: true });
      renameSync(place, from);
      rmSync(place + NOTE);
    } catch (err) {
      console.error(`[trash] could not put ${place} back`, err);
    }
  }

  private empty(path: string): Promise<void> {
    return rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch((err: unknown) => console.error(`[trash] could not delete ${path}`, err));
  }
}

async function move(from: string, to: string) {
  for (let left = TRIES; ; left--) {
    try {
      return renameSync(from, to);
    } catch (err) {
      if (!left) throw err;
      await new Promise((next) => setTimeout(next, TRY_EVERY_MS));
    }
  }
}
