import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { nanoid } from "nanoid";

/** A program that just closed may hold its files for a few seconds (Windows). */
const TRIES = 25;
const TRY_EVERY_MS = 200;

/** Next to what is held: whose it is, and where it comes from. */
const NOTE = ".from";
interface Note {
  owner: string;
  from: string;
}

const isLink = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
const readNote = (place: string) => JSON.parse(readFileSync(place + NOTE, "utf8")) as Note;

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

  /**
   * `root`: the folder it deletes from, and from nowhere else. `name`: its own place in there.
   * `exists`: whether the owner of something held is still there.
   */
  constructor(
    private readonly root: string,
    name: string,
    exists: (owner: string) => boolean = () => false,
  ) {
    this.dir = join(root, name);
    if (!existsSync(this.dir) || !this.isOurs(join(this.dir, "any"))) return;
    // Yume was closed in the middle of a deletion: what still has its owner goes back, the rest goes.
    for (const entry of readdirSync(this.dir)) {
      const place = join(this.dir, entry);
      if (!entry.endsWith(NOTE)) void this.recover(place, exists);
      else if (!existsSync(place.slice(0, -NOTE.length))) void this.empty(place);
    }
  }

  private async recover(place: string, exists: (owner: string) => boolean) {
    try {
      if (existsSync(place + NOTE) && exists(readNote(place).owner)) this.putBack(place);
      else await this.empty(place);
      await this.empty(place + NOTE);
    } catch (err) {
      console.error(`[trash] could not put ${place} back`, err);
    }
  }

  /** Deletes `path`, and answers once nothing is left of it. Throws, with everything still in place, while a program uses it. */
  async erase(path: string): Promise<void> {
    if (!existsSync(path)) return;
    const place = this.newPlace();
    await retry(() => this.move(path, place));
    await this.empty(place);
  }

  /** Takes all of these out of their place, or none: throws while a program uses one of them. What is not under the root stays. */
  async hold(owner: string, paths: string[]): Promise<Held> {
    const places: string[] = [];
    const restore = async () => {
      for (const place of places) {
        await retry(() => this.putBack(place)).then(
          () => this.empty(place + NOTE),
          (err: unknown) => console.error(`[trash] could not put ${place} back`, err),
        );
      }
    };
    try {
      for (const from of paths) {
        if (!existsSync(from)) continue;
        if (!this.isOurs(from)) {
          console.warn(`[trash] left alone, not in ${this.root}: ${from}`);
          continue;
        }
        const place = this.newPlace();
        writeFileSync(place + NOTE, JSON.stringify({ owner, from } satisfies Note));
        try {
          await retry(() => this.move(from, place));
        } catch (err) {
          await this.empty(place + NOTE);
          throw err;
        }
        places.push(place);
      }
    } catch (err) {
      await restore();
      throw err;
    }
    // The note goes last: without its folder, it means nothing.
    const drop = () => places.forEach((place) => void this.empty(place).then(() => this.empty(place + NOTE)));
    return { restore, drop };
  }

  private newPlace() {
    const place = join(this.dir, nanoid(10));
    this.assertOurs(place);
    mkdirSync(this.dir, { recursive: true });
    return place;
  }

  private putBack(place: string) {
    const { from } = readNote(place);
    this.assertOurs(from);
    mkdirSync(dirname(from), { recursive: true });
    this.move(place, from);
  }

  private move(from: string, to: string) {
    // Every time: a link may have come on the way since.
    this.assertOurs(from);
    this.assertOurs(to);
    renameSync(from, to);
  }

  private assertOurs(path: string) {
    if (!this.isOurs(path)) throw new Error(`Not in ${this.root}: ${path}`);
  }

  /** Whether `path` is really under the root: no folder on the way is a link. It may be one itself, and goes without what it leads to. */
  private isOurs(path: string) {
    const inside = relative(this.root, path);
    const names = inside.split(sep);
    if (!inside || isAbsolute(inside) || names[0] === "..") return false;
    return !names.some((_, i) => i > 0 && isLink(join(this.root, ...names.slice(0, i))));
  }

  private empty(path: string): Promise<void> {
    return rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch((err: unknown) => console.error(`[trash] could not delete ${path}`, err));
  }
}

async function retry(move: () => void) {
  for (let left = TRIES; ; left--) {
    try {
      return move();
    } catch (err) {
      if (!left) throw err;
      await new Promise((next) => setTimeout(next, TRY_EVERY_MS));
    }
  }
}
