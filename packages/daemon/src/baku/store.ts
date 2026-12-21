import { and, asc, eq, isNotNull, lte, min } from "drizzle-orm";
import type { Baku, BakuNote, BakuRoutine } from "@yume/protocol";
import type { Db } from "../db/index.ts";
import { bakuNotes, bakuRoutines, bakus } from "../db/schema.ts";
import { newId } from "../store.ts";

type BakuRow = Baku & { lastUrl: string | null };
type RoutineRow = BakuRoutine & { seen: string | null };

const toBaku = ({ lastUrl: _lastUrl, ...baku }: BakuRow): Baku => baku;
const toRoutine = ({ seen: _seen, ...routine }: RoutineRow): BakuRoutine => routine;

/** Bakus, their notes and their routines. Synchronous, like the rest of the store. */
export class BakuStore {
  constructor(private readonly db: Db) {}

  list(): Baku[] {
    return this.db.select().from(bakus).orderBy(asc(bakus.createdAt)).all().map(toBaku);
  }

  get(id: string): Baku | undefined {
    const row = this.db.select().from(bakus).where(eq(bakus.id, id)).get();
    return row && toBaku(row);
  }

  insert(baku: Baku) {
    this.db.insert(bakus).values(baku).run();
  }

  update(id: string, patch: Partial<Pick<Baku, "name" | "look" | "job" | "trust" | "windowed">>): Baku {
    this.db.update(bakus).set({ ...patch, updatedAt: Date.now() }).where(eq(bakus.id, id)).run();
    return this.get(id)!;
  }

  lastUrl(id: string): string | null {
    return this.db.select({ url: bakus.lastUrl }).from(bakus).where(eq(bakus.id, id)).get()?.url ?? null;
  }

  setLastUrl(id: string, lastUrl: string | null) {
    this.db.update(bakus).set({ lastUrl }).where(eq(bakus.id, id)).run();
  }

  /* Notes */

  notes(bakuId: string): BakuNote[] {
    return this.db.select().from(bakuNotes).where(eq(bakuNotes.bakuId, bakuId)).orderBy(asc(bakuNotes.createdAt)).all();
  }

  addNote(bakuId: string, text: string): BakuNote {
    const now = Date.now();
    const note: BakuNote = { id: newId("note"), bakuId, text, createdAt: now, updatedAt: now };
    this.db.insert(bakuNotes).values(note).run();
    return note;
  }

  editNote(bakuId: string, id: string, text: string): BakuNote | undefined {
    const own = and(eq(bakuNotes.id, id), eq(bakuNotes.bakuId, bakuId));
    this.db.update(bakuNotes).set({ text, updatedAt: Date.now() }).where(own).run();
    return this.db.select().from(bakuNotes).where(own).get();
  }

  deleteNote(bakuId: string, id: string): boolean {
    return this.db.delete(bakuNotes).where(and(eq(bakuNotes.id, id), eq(bakuNotes.bakuId, bakuId))).run().changes > 0;
  }

  /* Routines */

  routines(bakuId: string): BakuRoutine[] {
    return this.db.select().from(bakuRoutines).where(eq(bakuRoutines.bakuId, bakuId)).orderBy(asc(bakuRoutines.createdAt)).all().map(toRoutine);
  }

  routine(bakuId: string, id: string): RoutineRow | undefined {
    return this.db.select().from(bakuRoutines).where(and(eq(bakuRoutines.id, id), eq(bakuRoutines.bakuId, bakuId))).get();
  }

  allRoutines(): RoutineRow[] {
    return this.db.select().from(bakuRoutines).all();
  }

  dueRoutines(now: number): RoutineRow[] {
    return this.db
      .select()
      .from(bakuRoutines)
      .where(and(eq(bakuRoutines.enabled, true), isNotNull(bakuRoutines.nextAt), lte(bakuRoutines.nextAt, now)))
      .orderBy(asc(bakuRoutines.nextAt))
      .all();
  }

  nextRunAt(bakuId: string): number | null {
    return (
      this.db
        .select({ at: min(bakuRoutines.nextAt) })
        .from(bakuRoutines)
        .where(and(eq(bakuRoutines.bakuId, bakuId), eq(bakuRoutines.enabled, true)))
        .get()?.at ?? null
    );
  }

  insertRoutine(routine: BakuRoutine) {
    this.db.insert(bakuRoutines).values(routine).run();
  }

  updateRoutine(id: string, patch: Partial<Omit<RoutineRow, "id" | "bakuId" | "createdAt">>) {
    this.db.update(bakuRoutines).set(patch).where(eq(bakuRoutines.id, id)).run();
  }

  deleteRoutine(bakuId: string, id: string): boolean {
    return this.db.delete(bakuRoutines).where(and(eq(bakuRoutines.id, id), eq(bakuRoutines.bakuId, bakuId))).run().changes > 0;
  }
}
