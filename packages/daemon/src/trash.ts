import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { nanoid } from "nanoid";
import { fileId } from "./file-id.ts";

/** A program that just closed may hold its files for a few seconds (Windows). */
const TRIES = 25;
const TRY_EVERY_MS = 200;

/** Next to what is held: whose it is, where it comes from, and what tells it from something else. */
const NOTE = ".from";
interface Note {
  /** Omitted: nobody would want it back. */
  owner?: string;
  from: string;
  /** Unknown in the notes of an older Yume. */
  id?: string;
}

/** Something to delete. */
export interface Doomed {
  path: string;
  /** Its `fileId` when it was checked. Omitted: what is there when it is asked for. */
  id?: string;
}

/** What was to be moved is gone, or something else is in its place: no use trying again. */
class Replaced extends Error {}

const isLink = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
const idAt = (path: string) => {
  const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  return stat && fileId(stat);
};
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
      if (!existsSync(place + NOTE)) return await this.empty(place);
      const { owner, from, id } = readNote(place);
      if (id && idAt(place) !== id) return await this.giveBack(place, from);
      if (owner === undefined || !exists(owner)) return await this.clear(place);
      this.putBack(place);
      await this.empty(place + NOTE);
    } catch (err) {
      console.error(`[trash] could not put ${place} back`, err);
    }
  }

  /**
   * Deletes these paths, and answers once nothing is left of them. One that a program uses stays whole in its place: it
   * throws then, once the others are gone. What takes the place of one of them meanwhile stays.
   */
  async erase(...paths: string[]): Promise<void> {
    // All of them first: each one may take seconds to move.
    const known = paths.map((path) => ({ path, id: idAt(path) }));
    const failed: unknown[] = [];
    for (const { path, id } of known) {
      try {
        const place = id && (await this.take(path, id));
        if (place) await this.clear(place);
      } catch (err) {
        failed.push(err);
      }
    }
    if (failed.length) throw failed.length > 1 ? new AggregateError(failed, "Several files are still in use") : failed[0];
  }

  /**
   * Takes all of these out of their place, or none: throws while a program uses one of them. What is not under the root
   * stays, and so does what took the place of one of them.
   */
  async hold(owner: string, doomed: Doomed[]): Promise<Held> {
    // All of them first: each one may take seconds to move.
    const known = doomed.map(({ path, id = idAt(path) }) => ({ path, id }));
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
      for (const { path, id } of known) {
        if (!id || !existsSync(path)) continue;
        if (!this.isOurs(path)) {
          console.warn(`[trash] left alone, not in ${this.root}: ${path}`);
          continue;
        }
        const place = await this.take(path, id, owner);
        if (place) places.push(place);
      }
    } catch (err) {
      await restore();
      throw err;
    }
    return { restore, drop: () => places.forEach((place) => void this.clear(place)) };
  }

  /** Moves `path` out of its place, and answers where it is now. Null once it is not `id` any more: what is there stays. */
  private async take(path: string, id: string, owner?: string): Promise<string | null> {
    const place = this.newPlace();
    writeFileSync(place + NOTE, JSON.stringify({ owner, from: path, id } satisfies Note));
    try {
      await retry(() => this.move(path, place, id));
    } catch (err) {
      await this.empty(place + NOTE);
      if (!(err instanceof Replaced)) throw err;
      console.warn(`[trash] left alone, it changed meanwhile: ${path}`);
      return null;
    }
    if (idAt(place) === id) return place;
    // Something else came between the check and the move.
    await this.giveBack(place, path);
    return null;
  }

  /**
   * Puts back what was never to be deleted, or next to its place when that one is taken again. While neither can be
   * done, its note says that it is something else, and the next start tries again.
   */
  private async giveBack(place: string, from: string) {
    const to = await retry(() => {
      const free = idAt(from) ? `${from}-${basename(place)}` : from;
      this.assertOurs(free);
      mkdirSync(dirname(free), { recursive: true });
      this.move(place, free);
      return free;
    });
    console.warn(`[trash] not deleted, it had taken the place of something else: ${to}`);
    await this.empty(place + NOTE);
  }

  private newPlace() {
    const place = join(this.dir, nanoid(10));
    this.assertOurs(place);
    mkdirSync(this.dir, { recursive: true });
    return place;
  }

  private putBack(place: string) {
    const { from, id } = readNote(place);
    this.assertOurs(from);
    mkdirSync(dirname(from), { recursive: true });
    this.move(place, from, id);
  }

  private move(from: string, to: string, id?: string) {
    // Every time: a link may have come on the way since, or something else in its place.
    this.assertOurs(from);
    this.assertOurs(to);
    if (id && idAt(from) !== id) throw new Replaced(`Not there any more: ${from}`);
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

  /** Deletes what is held at `place`. Its note goes last: without its folder, it means nothing. */
  private async clear(place: string) {
    await this.empty(place);
    if (!existsSync(place)) await this.empty(place + NOTE);
  }

  private empty(path: string): Promise<void> {
    return rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch((err: unknown) => console.error(`[trash] could not delete ${path}`, err));
  }
}

async function retry<T>(move: () => T): Promise<T> {
  for (let left = TRIES; ; left--) {
    try {
      return move();
    } catch (err) {
      if (!left || err instanceof Replaced) throw err;
      await new Promise((next) => setTimeout(next, TRY_EVERY_MS));
    }
  }
}
