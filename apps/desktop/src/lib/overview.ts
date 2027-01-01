import type { CheckState, GitOverview, GitStatus, PullRequestCheck, PullRequestReport, Thread } from "@yume/protocol";
import { preferences } from "./preferences.ts";

/* Sections, folded or not: remembered on this computer. */

export const SECTIONS = ["workspace", "pullRequest", "changes", "commits", "session"] as const;
export type Section = (typeof SECTIONS)[number];
const FOLDED_KEY = "yume.overviewFolded";

export function readFolded(storage: Pick<Storage, "getItem"> = preferences): ReadonlySet<Section> {
  try {
    const saved: unknown = JSON.parse(storage.getItem(FOLDED_KEY) ?? "[]");
    return new Set(Array.isArray(saved) ? SECTIONS.filter((s) => saved.includes(s)) : []);
  } catch {
    return new Set();
  }
}

export function toggleFolded(folded: ReadonlySet<Section>, section: Section, storage: Pick<Storage, "setItem"> = preferences): ReadonlySet<Section> {
  const next = new Set(folded);
  if (!next.delete(section)) next.add(section);
  storage.setItem(FOLDED_KEY, JSON.stringify([...next]));
  return next;
}

/* Git */

/** The worktree of an archived thread can be gone: its folder is then that of the project, whose changes are not its own. */
export const ownFolder = ({ worktree, cwd }: Pick<Thread, "worktree" | "cwd">) => !worktree || cwd === worktree.path;

export type PushState = { kind: "pushed" } | { kind: "local" } | { kind: "apart"; ahead: number; behind: number };

/** Where the branch stands with its copy on the remote. Null when there is no branch to speak of. */
export function pushState(status: Pick<GitStatus, "branch" | "upstream" | "ahead" | "behind">): PushState | null {
  if (!status.branch) return null;
  if (!status.upstream) return { kind: "local" };
  const { ahead, behind } = status;
  return ahead || behind ? { kind: "apart", ahead, behind } : { kind: "pushed" };
}

/** How many of the listed commits, from the newest, only exist on this computer. */
export function unpushed(push: PushState | null, overview: Pick<GitOverview, "base" | "commits">): number {
  if (push?.kind === "apart") return Math.min(push.ahead, overview.commits.length);
  // Never pushed: what the base has is not its own.
  return push?.kind === "local" && overview.base?.ahead ? overview.commits.length : 0;
}

/* Pull request */

export const NO_CHECKS: Record<CheckState, number> = { failed: 0, running: 0, passed: 0, skipped: 0 };

export function countChecks(checks: readonly PullRequestCheck[]): Record<CheckState, number> {
  const counts = { ...NO_CHECKS };
  for (const { state } of checks) counts[state]++;
  return counts;
}

/** What failed or still runs is listed at once; the rest waits behind a button, unless there is nothing else. */
export function splitChecks(checks: readonly PullRequestCheck[]): { shown: PullRequestCheck[]; rest: PullRequestCheck[] } {
  const shown = checks.filter((c) => c.state === "failed" || c.state === "running");
  return shown.length ? { shown, rest: checks.filter((c) => !shown.includes(c)) } : { shown: [], rest: [...checks] };
}

const SOON_MS = 20_000;
const LATER_MS = 120_000;
const RARELY_MS = 300_000;

/**
 * Time before GitHub is asked again. Checks at work, or a push GitHub has not caught up with, change soon.
 * What is over, and what only the user can fix, hardly does.
 */
export function pullRequestDelay(report: PullRequestReport | undefined, local: { head?: string | null; pushed: boolean }): number {
  if (!report) return SOON_MS;
  if (report.state === "found") {
    const { state, head, checks } = report.pullRequest;
    if (state === "merged" || state === "closed") return RARELY_MS;
    return checks.some((c) => c.state === "running") || (local.pushed && local.head !== head) ? SOON_MS : LATER_MS;
  }
  return report.state === "none" || report.state === "offline" || report.state === "failed" ? LATER_MS : RARELY_MS;
}
