import type { CheckState, PullRequest, PullRequestCheck, PullRequestReport, PullRequestReview, PullRequestState } from "@yume/protocol";
import { remoteOf, repoAddress, runTool, type ThreadHistory } from "./git.ts";

/** What `gh` says of a pull request, as far as Yume reads it. */
interface GhPullRequest {
  number: number;
  title: string;
  url: string;
  state: string;
  isDraft: boolean;
  reviewDecision: string;
  latestReviews?: { state: string }[] | null;
  mergeable: string;
  baseRefName: string;
  headRefOid: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  statusCheckRollup?: GhCheck[] | null;
}

/** A check run of GitHub Actions or an app, or the older commit status. */
interface GhCheck {
  name?: string;
  workflowName?: string;
  status?: string;
  conclusion?: string;
  detailsUrl?: string;
  startedAt?: string;
  completedAt?: string;
  context?: string;
  state?: string;
  targetUrl?: string;
}

interface GhCandidate {
  number: number;
  state: string;
  headRepositoryOwner?: { login?: string } | null;
  headRepository?: { name?: string; nameWithOwner?: string } | null;
}

const DETAILS = "number,title,url,state,isDraft,reviewDecision,latestReviews,mergeable,baseRefName,headRefOid,additions,deletions,changedFiles,statusCheckRollup";
const LIST = "number,state,headRepositoryOwner,headRepository";
const GH_PATIENCE_MS = 15_000;
/** Every window and every tab switch may ask: GitHub hears about it this often at most. */
const KEPT_MS = 10_000;

/** Reads the pull request of a branch with the GitHub CLI, with the account the user gave it. */
export class PullRequests {
  private readonly reads = new Map<string, { at: number; pending: boolean; report: Promise<PullRequestReport> }>();

  read({ top, branch }: Pick<ThreadHistory, "top" | "branch">, refresh = false): Promise<PullRequestReport> {
    const key = `${top}\0${branch}`;
    const now = Date.now();
    const kept = this.reads.get(key);
    // One GitHub round trip at a time: a second window, or a refresh while one is in flight, waits for it.
    if (kept?.pending) return kept.report;
    if (kept && !refresh && now - kept.at < KEPT_MS) return kept.report;
    for (const [other, { at, pending }] of this.reads) if (!pending && now - at >= KEPT_MS) this.reads.delete(other);
    const report = readPullRequest(top, branch);
    const entry = { at: now, pending: true, report };
    this.reads.set(key, entry);
    report.then(
      () => {
        entry.pending = false;
        entry.at = Date.now();
      },
      () => this.reads.delete(key),
    );
    return report;
  }

  /** One was just opened: the answers kept do not know it. */
  forget() {
    this.reads.clear();
  }
}

async function readPullRequest(top: string, branch: string | null): Promise<PullRequestReport> {
  const remote = await remoteOf(top, branch);
  if (!remote) return { state: "no-remote" };
  const address = repoAddress(remote.url);
  if (!address || /gitlab|bitbucket/i.test(address.host)) return { state: "unsupported" };
  if (!branch) return { state: "none" };
  const repo = `${address.host}/${address.path}`;
  // `=` keeps a branch that starts with a dash from being read as an option. `--repo` keeps gh from another remote or its default.
  const listed = await gh(top, ["pr", "list", `--repo=${repo}`, `--head=${branch}`, "--state=all", "--limit=30", `--json=${LIST}`]);
  if ("report" in listed) return listed.report;
  const number = pickPullRequest(listed.json as GhCandidate[], address.path);
  if (number === null) return { state: "none" };
  const found = await gh(top, ["pr", "view", String(number), `--repo=${repo}`, `--json=${DETAILS}`]);
  if ("report" in found) return found.report;
  return { state: "found", pullRequest: toPullRequest(found.json as GhPullRequest) };
}

async function gh(cwd: string, args: string[]): Promise<{ json: unknown } | { report: PullRequestReport }> {
  const result = await runTool("gh", args, cwd, GH_PATIENCE_MS);
  if (!result) return { report: { state: "no-cli" } };
  if (result.code !== 0) return { report: ghFailure(result.code, result.stderr) };
  try {
    return { json: JSON.parse(result.stdout) };
  } catch {
    return { report: { state: "failed", reason: "The GitHub CLI gave an answer Yume cannot read." } };
  }
}

/** Why `gh` gave nothing. It says to sign in for an unknown host as well, so that one is read first. */
export function ghFailure(code: number, stderr: string): PullRequestReport {
  if (/none of the git remotes|no git remotes found/i.test(stderr)) return { state: "unsupported" };
  if (code === 4 || /gh auth login|HTTP 401/i.test(stderr)) return { state: "signed-out" };
  // Nothing said: it was stopped after GH_PATIENCE_MS.
  if (!stderr.trim() || /error connecting to|dial tcp|no such host|i\/o timeout|deadline exceeded|connection (refused|reset)|network is unreachable|TLS handshake/i.test(stderr)) {
    return { state: "offline" };
  }
  return { state: "failed", reason: stderr.trim().split("\n")[0]!.slice(0, 300) };
}

/**
 * The open one, else the latest. A fork often has a branch of the same name, `main` above all:
 * only those whose head is this repository, owner and name, are its own.
 */
export function pickPullRequest(list: GhCandidate[], repo: string): number | null {
  const own = list.filter((pr) => sameHead(pr, repo));
  const open = own.filter((pr) => pr.state === "OPEN");
  const numbers = (open.length ? open : own).map((pr) => pr.number).filter(Number.isSafeInteger);
  return numbers.length ? Math.max(...numbers) : null;
}

function sameHead(pr: GhCandidate, repo: string): boolean {
  const want = repo.toLowerCase();
  const named = pr.headRepository?.nameWithOwner?.toLowerCase();
  if (named) return named === want;
  const owner = pr.headRepositoryOwner?.login?.toLowerCase();
  const name = pr.headRepository?.name?.toLowerCase();
  const [wantOwner, wantName] = want.split("/");
  return Boolean(owner && name && owner === wantOwner && name === wantName);
}

export function toPullRequest(pr: GhPullRequest): PullRequest {
  return {
    number: pr.number,
    title: pr.title,
    url: webUrl(pr.url) ?? "",
    state: stateOf(pr),
    review: reviewOf(pr),
    conflicts: pr.state === "OPEN" && pr.mergeable === "CONFLICTING",
    base: pr.baseRefName,
    head: pr.headRefOid,
    additions: pr.additions,
    deletions: pr.deletions,
    files: pr.changedFiles,
    checks: toChecks(pr.statusCheckRollup ?? []),
  };
}

function stateOf({ state, isDraft }: GhPullRequest): PullRequestState {
  if (state === "MERGED") return "merged";
  if (state === "CLOSED") return "closed";
  return isDraft ? "draft" : "open";
}

/** GitHub only decides where a rule asks for reviews. Elsewhere, the latest word of each reviewer does. */
function reviewOf({ reviewDecision, latestReviews }: GhPullRequest): PullRequestReview | null {
  const said = new Set(latestReviews?.map((r) => r.state));
  if (reviewDecision === "CHANGES_REQUESTED" || (!reviewDecision && said.has("CHANGES_REQUESTED"))) return "changes-requested";
  if (reviewDecision === "APPROVED" || (!reviewDecision && said.has("APPROVED"))) return "approved";
  return reviewDecision === "REVIEW_REQUIRED" ? "required" : null;
}

const ORDER: CheckState[] = ["failed", "running", "passed", "skipped"];

/** What needs attention first. A check started again only counts for its last run. */
export function toChecks(raw: GhCheck[]): PullRequestCheck[] {
  const unique: GhCheck[] = [];
  const seen = new Map<string, number>();
  raw.forEach((check, index) => {
    const url = webUrl(check.detailsUrl ?? check.targetUrl);
    const name = `${check.workflowName ?? ""}\0${check.name ?? check.context ?? ""}`;
    // A page identifies a run of one named check. Two different checks that share a page stay distinct.
    const key = url ? `url:${url}\0${name}` : `row:${index}`;
    const at = seen.get(key);
    if (at === undefined) {
      seen.set(key, unique.length);
      unique.push(check);
    } else if ((time(check.startedAt) ?? 0) >= (time(unique[at]!.startedAt) ?? 0)) unique[at] = check;
  });
  const kept: GhCheck[] = [];
  for (const check of unique) {
    const rival = kept.findIndex((other) => sameNamed(other, check) && rerun(other, check));
    if (rival < 0) kept.push(check);
    else if ((time(check.startedAt) ?? 0) >= (time(kept[rival]!.startedAt) ?? 0)) kept[rival] = check;
  }
  return kept
    .map((check): PullRequestCheck => {
      const from = time(check.startedAt);
      const to = time(check.completedAt);
      const url = webUrl(check.detailsUrl ?? check.targetUrl);
      return {
        name: check.name ?? check.context ?? "",
        state: checkState(check),
        ...(check.workflowName && { group: check.workflowName }),
        ...(url && { url }),
        ...(from !== null && to !== null && to >= from && { durationMs: to - from }),
      };
    })
    .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
}

const sameNamed = (a: GhCheck, b: GhCheck) => (a.workflowName ?? "") === (b.workflowName ?? "") && (a.name ?? a.context ?? "") === (b.name ?? b.context ?? "");

/** The later one started after the earlier one had finished: a second run, not a second check of the same name. */
function rerun(a: GhCheck, b: GhCheck): boolean {
  const aStart = time(a.startedAt);
  const bStart = time(b.startedAt);
  const aEnd = time(a.completedAt);
  const bEnd = time(b.completedAt);
  if (aStart === null || bStart === null) return false;
  return (aEnd !== null && bStart >= aEnd) || (bEnd !== null && aStart >= bEnd);
}

function checkState({ status, conclusion, state }: GhCheck): CheckState {
  if (state !== undefined) return state === "SUCCESS" ? "passed" : state === "PENDING" || state === "EXPECTED" ? "running" : "failed";
  if (status !== "COMPLETED") return "running";
  if (conclusion === "SUCCESS") return "passed";
  return conclusion === "SKIPPED" || conclusion === "NEUTRAL" || conclusion === "STALE" ? "skipped" : "failed";
}

/** GitHub writes a date of year 1 for what has not happened yet. */
function time(value: string | undefined): number | null {
  const at = Date.parse(value ?? "");
  return at > 0 ? at : null;
}

/** Anyone can post a check with an address of their choice: the app only opens web pages. */
function webUrl(value: string | undefined): string | null {
  return value && /^https?:\/\//i.test(value) && URL.canParse(value) ? value : null;
}
