import type { CheckState, PullRequest, PullRequestCheck, PullRequestReport, PullRequestReview, PullRequestState } from "@yume/protocol";
import { GONE_MS, remoteOf, remotePushUrl, remoteUrl, repoAddress, runTool, type ThreadHistory } from "./git.ts";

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
  /** Present when `gh` includes it: a check run or a workflow run. */
  id?: string | number;
  databaseId?: string | number;
  checkRunId?: string | number;
  workflowRunId?: string | number;
  runAttempt?: string | number;
}

interface GhCandidate {
  number: number;
  state: string;
  headRepositoryOwner?: { login?: string } | null;
  headRepository?: { name?: string; nameWithOwner?: string } | null;
}

/** One pull request as `GET /repos/{owner}/{repo}/pulls` returns it. */
interface RestPull {
  number?: number;
  state?: string;
  head?: { repo?: { name?: string; full_name?: string; owner?: { login?: string } | null } | null } | null;
}

const DETAILS = "number,title,url,state,isDraft,reviewDecision,latestReviews,mergeable,baseRefName,headRefOid,additions,deletions,changedFiles,statusCheckRollup";
const GH_PATIENCE_MS = 15_000;
/** The desktop waits 40 s: parent, list and view share this budget. */
const LOOKUP_MS = 36_000;
/** Every window and every tab switch may ask: GitHub hears about it this often at most. */
const KEPT_MS = 10_000;
/** A repository rarely becomes a fork, or stops being one. Ask again after this. */
export const PARENT_KEPT_MS = 10 * 60_000;
/** Reads the pull request of a branch with the GitHub CLI, with the account the user gave it. */
export class PullRequests {
  private readonly reads = new Map<string, { at: number; pending: boolean; report: Promise<PullRequestReport> }>();
  /** Parent of a repository, or null when it is not a fork. Kept so a refresh does not ask again. */
  private readonly parents = new Map<string, { at: number; parent: { host: string; path: string } | null }>();

  read({ top, branch }: Pick<ThreadHistory, "top" | "branch">, refresh = false): Promise<PullRequestReport> {
    const key = `${top}\0${branch}`;
    const now = Date.now();
    const kept = this.reads.get(key);
    // One GitHub round trip at a time: a second window, or a refresh while one is in flight, waits for it.
    if (kept?.pending) return kept.report;
    if (kept && !refresh && now - kept.at < KEPT_MS) return kept.report;
    for (const [other, { at, pending }] of this.reads) if (!pending && now - at >= KEPT_MS) this.reads.delete(other);
    const report = readPullRequest(top, branch, this.parents);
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

async function readPullRequest(top: string, branch: string | null, parents: Map<string, { at: number; parent: { host: string; path: string } | null }>): Promise<PullRequestReport> {
  const deadline = Date.now() + LOOKUP_MS;
  const remote = await remoteOf(top, branch);
  if (!remote) return { state: "no-remote" };
  const fetch = repoAddress(remote.url);
  const head = repoAddress(await remotePushUrl(top, remote)) ?? fetch;
  if (!head || /gitlab|bitbucket/i.test(head.host)) return { state: "unsupported" };
  if (!branch) return { state: "none" };
  const inferred = (await pullRequestBase(top, head, fetch, deadline, parents)) ?? head;
  const first = await findPullRequest(top, inferred, head.path, branch, deadline);
  const same = inferred.host.toLowerCase() === head.host.toLowerCase() && inferred.path.toLowerCase() === head.path.toLowerCase();
  if (same) return first;
  if (first.state === "found" && (first.pullRequest.state === "open" || first.pullRequest.state === "draft")) return first;
  if (first.state !== "none" && first.state !== "found") return first;
  // A reused branch can still have an old merged pull request on upstream, while the fork has a current open one.
  const fallback = await findPullRequest(top, head, head.path, branch, deadline);
  if (fallback.state === "found" && (fallback.pullRequest.state === "open" || fallback.pullRequest.state === "draft")) return fallback;
  return first.state === "found" ? first : fallback;
}

async function findPullRequest(
  top: string,
  base: { host: string; path: string },
  headPath: string,
  branch: string,
  deadline: number,
): Promise<PullRequestReport> {
  const repo = `${base.host}/${base.path}`;
  const owner = headPath.split("/")[0];
  if (!owner) return { state: "none" };
  // REST `head` is `owner:branch`, so a common name on a large upstream cannot hide this pull request.
  // `-f` keeps the value one argument, including a branch that starts with a dash. `--method=GET` because `-f` would otherwise POST.
  const listed = await gh(top, [
    "api",
    `--hostname=${base.host}`,
    "--method=GET",
    `repos/${base.path}/pulls`,
    "-f",
    `head=${owner}:${branch}`,
    "-f",
    "state=all",
    "-f",
    "per_page=100",
  ], deadline);
  if ("report" in listed) return listed.report;
  if (!Array.isArray(listed.json)) return { state: "failed", reason: "The GitHub CLI gave an answer Yume cannot read." };
  const number = pickPullRequest(listed.json.map(fromRestPull), headPath);
  if (number === null) return { state: "none" };
  const found = await gh(top, ["pr", "view", String(number), `--repo=${repo}`, `--json=${DETAILS}`], deadline);
  if ("report" in found) return found.report;
  return { state: "found", pullRequest: toPullRequest(found.json as GhPullRequest) };
}

/** The repository that holds the pull request: the fetch URL when it differs from the push URL, else `upstream`, else the parent of a fork. */
async function pullRequestBase(top: string, head: { host: string; path: string }, fetch: { host: string; path: string } | null, deadline: number, parents: Map<string, { at: number; parent: { host: string; path: string } | null }>) {
  if (fetch && (fetch.host.toLowerCase() !== head.host.toLowerCase() || fetch.path.toLowerCase() !== head.path.toLowerCase()) && !/gitlab|bitbucket/i.test(fetch.host)) {
    return fetch;
  }
  const upstream = await remoteOfName(top, "upstream");
  const headName = head.path.split("/")[1]?.toLowerCase();
  const upstreamName = upstream?.path.split("/")[1]?.toLowerCase();
  // Same GitHub host and repository name, another owner: the usual fork layout. A different host is another forge.
  if (
    upstream &&
    headName &&
    upstreamName === headName &&
    upstream.host.toLowerCase() === head.host.toLowerCase() &&
    upstream.path.toLowerCase() !== head.path.toLowerCase()
  ) {
    return upstream;
  }
  return ghParent(top, head, deadline, parents);
}

async function remoteOfName(top: string, name: string) {
  const url = await remoteUrl(top, name);
  return url ? repoAddress(url) : null;
}

/** Parent of a fork, when `gh` can say. Null when it cannot: the caller then queries the head repository. */
async function ghParent(top: string, head: { host: string; path: string }, deadline: number, parents: Map<string, { at: number; parent: { host: string; path: string } | null }>) {
  const key = `${head.host.toLowerCase()}/${head.path.toLowerCase()}`;
  const kept = parents.get(key);
  if (kept && Date.now() - kept.at < PARENT_KEPT_MS) return kept.parent;
  const left = remaining(deadline);
  if (left <= 0) return kept?.parent ?? null;
  const result = await runTool("gh", ["repo", "view", `${head.host}/${head.path}`, "--json=parent"], top, left);
  if (!result || result.code !== 0) return kept?.parent ?? null;
  try {
    const parent = (JSON.parse(result.stdout) as { parent?: { name?: string; owner?: { login?: string } } | null }).parent;
    const owner = parent?.owner?.login;
    const name = parent?.name;
    const found = owner && name ? { host: head.host, path: `${owner}/${name}` } : null;
    parents.set(key, { at: Date.now(), parent: found });
    return found;
  } catch {
    return kept?.parent ?? null;
  }
}

function remaining(deadline: number): number {
  // runTool may wait GONE_MS more after the timeout: keep that wait inside the lookup budget.
  return Math.min(GH_PATIENCE_MS, deadline - Date.now() - GONE_MS);
}

async function gh(cwd: string, args: string[], deadline: number): Promise<{ json: unknown } | { report: PullRequestReport }> {
  const left = remaining(deadline);
  if (left <= 0) return { report: { state: "offline" } };
  const result = await runTool("gh", args, cwd, left);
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

function fromRestPull(pr: RestPull): GhCandidate {
  const repo = pr.head?.repo;
  return {
    number: pr.number ?? Number.NaN,
    state: pr.state === "open" ? "OPEN" : "CLOSED",
    headRepositoryOwner: repo?.owner?.login ? { login: repo.owner.login } : null,
    headRepository: repo ? { name: repo.name, nameWithOwner: repo.full_name } : null,
  };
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
    checks: toChecks(pr.statusCheckRollup ?? [], hostOf(pr.url)),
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

/**
 * What needs attention first. A check run id or an Actions job id collapses updates of that job.
 * A verified re-run keeps only the latest attempt when each attempt has a single job of that name.
 * Distinct jobs of the same attempt stay apart, even when they share a display name.
 * A partial re-run of one of several same-name jobs keeps the earlier failures.
 * A shared details page is not an identity: both entries stay, so a later pass cannot hide a failure.
 */
export function toChecks(raw: GhCheck[], host = "github.com"): PullRequestCheck[] {
  const unique: GhCheck[] = [];
  const seen = new Map<string, number>();
  raw.forEach((check, index) => {
    const key = checkIdentity(check, host) ?? `row:${index}`;
    const at = seen.get(key);
    if (at === undefined) {
      seen.set(key, unique.length);
      unique.push(check);
    } else unique[at] = laterOrWorse(unique[at]!, check);
  });
  const latest: GhCheck[] = [];
  const groups = new Map<string, GhCheck[]>();
  for (const check of unique) {
    const key = rerunKey(check, host);
    if (!key) {
      latest.push(check);
      continue;
    }
    const group = groups.get(key);
    if (group) group.push(check);
    else groups.set(key, [check]);
  }
  for (const [key, group] of groups) {
    if (key.startsWith("ctx:")) latest.push(group.reduce(laterOrWorse));
    else latest.push(...latestAttempt(group));
  }
  return latest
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

/** Check run id, or an Actions job on a trusted GitHub host with its repository and check name. */
function checkIdentity(check: GhCheck, host: string): string | null {
  const id = check.databaseId ?? check.checkRunId ?? check.id;
  if (id !== undefined && id !== "") return `id:${id}`;
  const path = actionsPath(check.detailsUrl ?? check.targetUrl, host);
  if (!path?.job) return null;
  return `job:${path.host}/${path.repo}/${path.job}\0${check.name ?? check.context ?? ""}`;
}

/**
 * A re-run of the same check: same status context, or the same Actions run and check name.
 * Distinct jobs that only share a display name keep their own entries.
 */
function rerunKey(check: GhCheck, host: string): string | null {
  if (check.context) return `ctx:${check.context}`;
  const run = check.workflowRunId ?? actionsRunId(check.detailsUrl ?? check.targetUrl, host);
  if (run === undefined || run === null || run === "") return null;
  return `wf:${run}\0${check.workflowName ?? ""}\0${check.name ?? ""}`;
}

/**
 * Keep the latest attempt only when each attempt has a single job.
 * Several jobs of the same name in any attempt make a partial re-run ambiguous: keep every entry.
 */
function latestAttempt(group: GhCheck[]): GhCheck[] {
  const attempts = group.map(attemptOf);
  if (attempts.some((n) => n === null)) return group;
  const counts = new Map<number, number>();
  for (const attempt of attempts as number[]) counts.set(attempt, (counts.get(attempt) ?? 0) + 1);
  if ([...counts.values()].some((n) => n > 1)) return group;
  const latest = Math.max(...(attempts as number[]));
  return group.filter((_, i) => attempts[i] === latest);
}

function attemptOf(check: GhCheck): number | null {
  const n = Number(check.runAttempt);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function actionsRunId(url: string | undefined, host: string): string | null {
  return actionsPath(url, host)?.run ?? null;
}

function actionsJobId(url: string | undefined, host: string): string | null {
  return actionsPath(url, host)?.job ?? null;
}

function actionsPath(url: string | undefined, host: string): { host: string; repo: string; run: string; job?: string } | null {
  const web = webUrl(url);
  if (!web) return null;
  let parsed: URL;
  try {
    parsed = new URL(web);
  } catch {
    return null;
  }
  if (!trustedGitHubHost(parsed.hostname, host)) return null;
  const match = /^\/([^/]+\/[^/]+)\/actions\/runs\/(\d+)(?:\/job\/(\d+))?(?:\/|$)/i.exec(parsed.pathname);
  if (!match) return null;
  return { host: parsed.hostname.toLowerCase(), repo: match[1]!.toLowerCase(), run: match[2]!, ...(match[3] && { job: match[3] }) };
}

function trustedGitHubHost(hostname: string, configured: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "github.com" || host === "www.github.com") return true;
  const want = configured.toLowerCase();
  return Boolean(want) && (host === want || host === `www.${want}`);
}

function hostOf(url: string | undefined): string {
  const web = webUrl(url);
  if (!web) return "github.com";
  try {
    return new URL(web).hostname;
  } catch {
    return "github.com";
  }
}

/** Same identity: a higher attempt wins, even without a start time; else a later start; else the worse verdict. */
function laterOrWorse(kept: GhCheck, next: GhCheck): GhCheck {
  const aAttempt = attemptOf(kept);
  const bAttempt = attemptOf(next);
  if (aAttempt !== null && bAttempt !== null && aAttempt !== bAttempt) return bAttempt > aAttempt ? next : kept;
  const a = time(kept.startedAt) ?? 0;
  const b = time(next.startedAt) ?? 0;
  if (b > a) return next;
  if (a > b) return kept;
  return ORDER.indexOf(checkState(next)) < ORDER.indexOf(checkState(kept)) ? next : kept;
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
