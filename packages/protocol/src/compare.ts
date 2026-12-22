import type { GitFileChange, Id } from "./entities.ts";

/** A comparison takes 2 to 4 agents. */
export const MIN_CONTENDERS = 2;
export const MAX_CONTENDERS = 4;

/** The same task given to several agents, each in its own thread and worktree, all from the same commit. */
export interface Comparison {
  id: Id;
  projectId: Id;
  title: string;
  /** In the order they were picked. A deleted thread leaves the list. */
  threadIds: Id[];
  /** Branch checked out in the project folder at the start (or the commit, on a detached HEAD). */
  baseRef: string;
  /** Commit every contender started from: their changes are read against it. */
  baseCommit: string;
  /** Contender merged into the base branch. */
  keptThreadId: Id | null;
  createdAt: number;
}

/** What one contender changed since the start, committed or not. */
export interface ContenderChanges {
  threadId: Id;
  /** Null: its worktree and its branch are both gone. */
  files: GitFileChange[] | null;
  /** Files not committed yet: keeping this contender commits them first. */
  uncommitted: number;
}

/** Settled contender whose worktree stays, because its last changes could not be committed to its branch. */
export interface WorktreeLeft {
  threadId: Id;
  reason: string;
}
