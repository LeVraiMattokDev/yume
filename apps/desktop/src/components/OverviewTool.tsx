import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { cx } from "@yume/ui";
import {
  effectiveEffort, findModel, MAX_MESSAGE,
  type CheckState, type GitFileChange, type GitLogEntry, type GitOverview, type GitStatus, type PullRequest, type PullRequestCheck, type PullRequestReport, type PullRequestState, type Thread,
} from "@yume/protocol";
import { useT, type Messages } from "../i18n/index.ts";
import { totalsOf } from "../lib/compare.ts";
import { contextView, threadContext } from "../lib/context.ts";
import { formatMoment, formatShare, formatTokens, formatUsd, relativeTime } from "../lib/format.ts";
import { openExternal } from "../lib/open-external.ts";
import { revealLabel } from "../lib/open-in.ts";
import {
  countChecks, ownFolder, pullRequestDelay, pushState, readFolded, splitChecks, toggleFolded, unpushed,
  type PushState, type Section,
} from "../lib/overview.ts";
import { displayPath } from "../lib/paths.ts";
import { formatElapsed } from "../lib/reply-time.ts";
import { diffLines } from "../lib/review.ts";
import { reviewPatch } from "../lib/review-patch.ts";
import { FOCUS_COMPOSER_EVENT } from "../lib/shortcuts.ts";
import { useGitPolling } from "../lib/use-git-polling.ts";
import { useLive } from "../lib/use-live.ts";
import { useThreadUsage } from "../lib/use-thread-usage.ts";
import { attempt, call, getState, openTool, refreshGit, setComposerDraft, showCommit, showNotice, useApp, useHere } from "../state/store.ts";
import { AgentMark } from "./AgentMark.tsx";
import { BinaryDiff } from "./BinaryDiff.tsx";
import { revealConversation } from "./Conversation.tsx";
import { CopyButton } from "./CopyButton.tsx";
import { DiffView } from "./DiffView.tsx";
import { effortLabel } from "./EffortPicker.tsx";
import { FilePath } from "./FilePath.tsx";
import { FileStatus } from "./FileStatus.tsx";
import { ActionButton, Counts, IconButton, ReadError } from "./GitReview.tsx";
import { IconAlert, IconBranch, IconCheck, IconChevron, IconClock, IconClose, IconCompare, IconExplorer, IconExternal, IconFolder, IconMinus, IconRefresh, IconShare } from "./icons.tsx";
import { modelLabel } from "./ModelPicker.tsx";
import { useReview } from "./ReviewNote.tsx";

/** The edits of an agent come as events: this only catches what was done outside of Yume. */
const POLL_MS = 10_000;
/** A commit or a fetch in another folder moves the base without a change here. */
const BASE_MS = 30_000;
const FILES = 8;
const COMMITS = 6;
const DIFF_HEIGHT = 320;


/** Overview tool: where the thread works, its pull request, what it changed and what it used, one under the other. */
export function OverviewTool({ thread }: { thread: Thread }) {
  const t = useT();
  const { id, worktree } = thread;
  const status = useApp((s) => s.git[id]);
  const statusError = useApp((s) => s.gitErrors[id]);
  const connected = useApp((s) => s.connection.state === "open");
  const visible = useVisible();
  const [asked, setAsked] = useState(0);
  const forcePr = useRef(false);
  useGitPolling(id, POLL_MS);

  const repo = Boolean(status?.isRepo && !status.missing && !status.refusal);
  const own = ownFolder(thread);
  const { data: overview, error: overviewError } = useLive(
    repo ? `overview:${id}` : null,
    JSON.stringify([connected, status?.revision, status?.upstream, status?.ahead, status?.behind, Math.floor((status?.at ?? 0) / BASE_MS), asked]),
    () => call("git.overview", { threadId: id }),
  );
  const push = status && own ? pushState(status) : null;
  const branch = overview?.branch ?? (own ? status?.branch : worktree?.branch) ?? null;
  const pullRequest = usePullRequest(thread, repo ? branch : null, overview?.head, status?.upstream, push?.kind === "pushed", connected, visible, asked, forcePr);
  const refresh = () => {
    forcePr.current = true;
    void refreshGit(id);
    setAsked((n) => n + 1);
  };

  const [folded, setFolded] = useState(() => readFolded());
  const sections = { folded, toggle: (section: Section) => setFolded((f) => toggleFolded(f, section)) };
  return (
    <Sections.Provider value={sections}>
      <div data-overview="" className="yume-scroll @container h-full overflow-x-hidden overflow-y-auto pb-3">
        <Workspace thread={thread} branch={branch} status={status} statusError={statusError} overview={overview} overviewError={overviewError} push={push} onRefresh={refresh} />
        {overviewError && !overview && <ReadError title={t.git.branchFailed} error={overviewError} retry={refresh} />}
        {repo && branch && <PullRequestSection thread={thread} {...pullRequest} overview={overview} onRetry={refresh} />}
        {repo && own && <Changes thread={thread} status={status!} overview={overview} />}
        {repo && overview && overview.commits.length > 0 && <Commits threadId={id} overview={overview} push={push} overviewError={overviewError} onRetry={refresh} />}
        <Session thread={thread} />
      </div>
    </Sections.Provider>
  );
}

function useVisible() {
  const [visible, setVisible] = useState(() => document.visibilityState === "visible");
  useEffect(() => {
    const on = () => setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  return visible;
}

/** Asks GitHub only while the app is on screen, as often as the answer may change, and once the agent, who may have opened it, is done. */
function usePullRequest({ id: threadId, status }: Thread, branch: string | null, head: string | null | undefined, upstream: string | null | undefined, pushed: boolean, connected: boolean, visible: boolean, asked: number, force: { current: boolean }) {
  const [turn, setTurn] = useState(0);
  const read = useLive<PullRequestReport>(
    branch ? `pr:${threadId}:${branch}` : null,
    JSON.stringify([connected, upstream, pushed && head, asked, turn, status === "running"]),
    () => {
      const refresh = force.current;
      force.current = false;
      return call("git.pullRequestStatus", { threadId, refresh }, 40_000);
    },
    connected && visible,
  );
  const delay = pullRequestDelay(read.data, { head, pushed });
  const active = branch !== null && connected;
  useEffect(() => {
    if (!active) return;
    const next = () => setTurn((n) => n + 1);
    let due = false;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") next();
      else due = true;
    }, delay);
    const back = () => {
      if (!due || document.visibilityState !== "visible") return;
      due = false;
      next();
    };
    document.addEventListener("visibilitychange", back);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
    };
  }, [active, delay]);
  return { report: read.data, error: read.error };
}

/* Layout */

const Sections = createContext<{ folded: ReadonlySet<Section>; toggle: (section: Section) => void }>({ folded: new Set(), toggle: () => {} });

/** A part of the panel. Folded, its title still says the essential: `summary`, or `brief`, which is only there then. */
function Part({ id, title, summary, brief, action, children }: { id: Section; title: string; summary?: ReactNode; brief?: ReactNode; action?: ReactNode; children: ReactNode }) {
  const { folded, toggle } = useContext(Sections);
  const open = !folded.has(id);
  const aside = summary || (!open && brief);
  return (
    <section data-section={id} aria-label={title} className="border-b border-cloud-line py-1.5 last:border-b-0">
      <div className="flex h-9 items-center gap-1 pr-3 pl-2">
        <h3 className="min-w-0 flex-1">
          <button
            type="button" aria-expanded={open} onClick={() => toggle(id)}
            className="yume-item flex h-8 w-full min-w-0 items-center gap-1.5 rounded-chip px-2 text-left hover:bg-cloud-line/60"
          >
            <span className="shrink-0 text-sm font-semibold text-ink">{title}</span>
            <IconChevron width={13} height={13} aria-hidden className={cx("shrink-0 text-ink-mute transition-transform duration-200 ease-drift", !open && "-rotate-90")} />
            {aside && <span className="ml-auto flex min-w-0 items-center truncate pl-2 text-xs font-normal text-ink-mute">{aside}</span>}
          </button>
        </h3>
        {action}
      </div>
      {open && <div className="yume-unfold px-4 pb-3">{children}</div>}
    </section>
  );
}

/** One fact: what it is about as an icon, then the fact, then what can be done with it. */
function Fact({ icon, label, children, actions }: { icon: ReactNode; label: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="group/fact flex min-h-7 items-center gap-2.5 text-sm">
      <dt title={label} className="grid w-4 shrink-0 place-items-center text-ink-mute">
        {icon}
        <span className="sr-only">{label}</span>
      </dt>
      <dd className="flex min-w-0 flex-1 items-center gap-2">
        {children}
        {actions && <span className="ml-auto flex shrink-0 items-center opacity-0 transition-opacity group-focus-within/fact:opacity-100 group-hover/fact:opacity-100 pointer-coarse:opacity-100">{actions}</span>}
      </dd>
    </div>
  );
}

/** The last reading stays on screen, with a way to try again. */
function Stale({ retry }: { retry: () => void }) {
  const t = useT();
  return (
    <div className="mt-1.5 flex items-center gap-2">
      <p role="status" className="min-w-0 flex-1 text-xs text-ink-mute">{t.overview.stale}</p>
      <ActionButton onClick={retry}>{t.common.retry}</ActionButton>
    </div>
  );
}

function More({ children, open, onClick }: { children: ReactNode; open: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-expanded={open} onClick={onClick} className="yume-item mt-0.5 flex h-7 items-center gap-1 rounded-chip px-2 text-xs font-medium whitespace-nowrap text-sky-ink hover:bg-sky/8">
      {children}
      <IconChevron width={12} height={12} className={cx("transition-transform duration-200 ease-drift", open && "rotate-180")} />
    </button>
  );
}

/* Workspace */

function Workspace({ thread, branch, status, statusError, overview, overviewError, push, onRefresh }: {
  thread: Thread;
  branch: string | null;
  status?: GitStatus;
  statusError?: string;
  overview?: GitOverview;
  overviewError?: string;
  push: PushState | null;
  onRefresh: () => void;
}) {
  const t = useT();
  const here = useHere();
  const daemon = useApp((s) => s.daemon);
  const base = overview?.base;
  const note = status?.missing ? t.git.missing : status?.refusal ?? (status && !status.isRepo ? t.git.notRepo : null);
  const repo = status?.isRepo && !note;
  return (
    <Part
      id="workspace" title={t.overview.workspace} brief={repo && branch && <span className="truncate font-mono">{branch}</span>}
      action={<IconButton label={t.common.refresh} onClick={onRefresh}><IconRefresh width={16} height={16} /></IconButton>}
    >
      <dl>
        {repo && (
          <Fact icon={<IconBranch width={16} height={16} />} label={t.overview.branch} actions={branch && <CopyButton text={branch} label={t.overview.copyBranch} />}>
            <span title={branch ?? undefined} className={cx("min-w-0 truncate", branch ? "font-mono text-[0.8125rem] font-medium text-ink" : "text-ink-soft")}>{branch ?? t.git.detached}</span>
          </Fact>
        )}
        {repo && base && (
          <Fact icon={<IconCompare width={16} height={16} />} label={t.overview.base}>
            <span title={base.ref} className="min-w-0 truncate font-mono text-[0.8125rem] text-ink-soft">{base.ref}</span>
            <span className="shrink-0 text-xs text-ink-mute">
              {base.ahead || base.behind ? [base.ahead && t.overview.ahead(base.ahead), base.behind && t.overview.behind(base.behind)].filter(Boolean).join(", ") : t.overview.level}
            </span>
          </Fact>
        )}
        {repo && push && (
          <Fact icon={<IconShare width={16} height={16} />} label={t.overview.remote}>
            <span className={cx("min-w-0 truncate", push.kind === "pushed" ? "text-ink-soft" : "text-ink")}>{pushText(push, t)}</span>
          </Fact>
        )}
        <Fact
          icon={<IconFolder width={16} height={16} />} label={t.overview.folder}
          actions={
            <>
              <CopyButton text={thread.cwd} label={t.files.copyPath} />
              {here && !status?.missing && (
                <IconButton label={revealLabel(daemon?.platform, t)} onClick={() => attempt(call("files.reveal", { threadId: thread.id }))}><IconExplorer width={16} height={16} /></IconButton>
              )}
            </>
          }
        >
          <FolderPath path={displayPath(thread.cwd, daemon?.homeDir)} title={thread.cwd} />
          {thread.worktree && ownFolder(thread) && <span className="shrink-0 text-xs text-ink-mute">{t.common.worktree}</span>}
        </Fact>
      </dl>
      {note ? (
        <p role="status" className="mt-1.5 text-xs text-ink-mute [overflow-wrap:anywhere]">{note}</p>
      ) : statusError && !status ? (
        <p role="alert" className="mt-1.5 text-xs text-ember-ink [overflow-wrap:anywhere]">{t.git.statusFailed}{t.common.colon}{statusError}</p>
      ) : null}
      {overviewError && overview && <Stale retry={onRefresh} />}
      {statusError && status && <Stale retry={onRefresh} />}
    </Part>
  );
}

/** The last folder is what tells it: those above give way first. */
function FolderPath({ path, title }: { path: string; title: string }) {
  const at = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return (
    <span title={title} className="flex min-w-0 font-mono text-[0.8125rem] text-ink-soft">
      {at > 0 && <span className="min-w-[2ch] shrink-[99] truncate text-ink-mute">{path.slice(0, at)}</span>}
      <span className="min-w-0 truncate">{path.slice(at)}</span>
    </span>
  );
}

function pushText(push: PushState, t: Messages) {
  if (push.kind !== "apart") return push.kind === "pushed" ? t.overview.pushed : t.overview.local;
  return [push.ahead && t.overview.toPush(push.ahead), push.behind && t.overview.toPull(push.behind)].filter(Boolean).join(", ");
}

/* Pull request */

const STATE_COLOR: Record<PullRequestState, string> = {
  open: "bg-leaf/14 text-leaf-ink",
  draft: "bg-cloud-line text-ink-soft",
  merged: "bg-sky/12 text-sky-ink",
  closed: "bg-ember/12 text-ember-ink",
};

function PullRequestSection({ thread, report, error, overview, onRetry }: { thread: Thread; report?: PullRequestReport; error?: string; overview?: GitOverview; onRetry: () => void }) {
  const t = useT();
  // On the default branch, having no pull request is nothing to tell.
  if (report?.state === "none" && overview && !overview.base) return null;
  const found = report?.state === "found" ? report.pullRequest : null;
  const creatable = report?.state === "none" && thread.worktree && !thread.archivedAt && ownFolder(thread) && Boolean(overview?.base?.ahead);
  return (
    <Part id="pullRequest" title={t.overview.pullRequest} summary={found && <span className="font-mono">#{found.number}</span>}>
      {found ? <Found thread={thread} pr={found} stale={Boolean(error)} onRetry={onRetry} /> : report?.state === "failed" || (error && !report) ? (
        <div className="-mx-4"><ReadError title={t.overview.prFailed} error={report?.state === "failed" ? report.reason : error!} retry={onRetry} /></div>
      ) : error && report ? (
        <>
          <p role="status" className="text-sm text-ink-mute">{report.state !== "found" ? t.overview.noPr[report.state] : t.common.loading}</p>
          <Stale retry={onRetry} />
        </>
      ) : (
        <div className="flex items-center gap-3">
          <p role="status" className="min-w-0 flex-1 text-sm text-ink-mute">{report && report.state !== "found" ? t.overview.noPr[report.state] : t.common.loading}</p>
          {creatable && <ActionButton onClick={() => openTool("git", false)} title={t.git.prHint}>{t.git.createPr}</ActionButton>}
        </div>
      )}
    </Part>
  );
}

function Found({ thread, pr, stale, onRetry }: { thread: Thread; pr: PullRequest; stale?: boolean; onRetry: () => void }) {
  const t = useT();
  const live = pr.state === "open" || pr.state === "draft";
  const failed = pr.checks.filter((c) => c.state === "failed");
  const fix = live && !thread.archivedAt && (failed.length > 0 || pr.conflicts) && (
    <ActionButton onClick={() => addToDraft(thread.id, fixRequest(pr, failed, t), t)} title={t.git.draftHint}>{t.overview.askToFix}</ActionButton>
  );
  return (
    <>
      <button type="button" title={t.overview.openPr} onClick={() => attempt(openExternal(pr.url))} className="yume-item group/pr -mx-2 block w-[calc(100%+1rem)] rounded-chip px-2 py-1 text-left hover:bg-cloud-line/60">
        <span className="line-clamp-2 text-sm font-medium text-ink [overflow-wrap:anywhere]">
          {pr.title}
          <IconExternal width={13} height={13} aria-hidden className="ml-1.5 inline-block align-[-0.1em] text-ink-mute opacity-0 transition-opacity group-hover/pr:opacity-100 group-focus-visible/pr:opacity-100" />
        </span>
      </button>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-ink-mute">
        <span className={cx("rounded-chip px-2 py-0.5 font-medium", STATE_COLOR[pr.state])}>{t.overview.prState[pr.state]}</span>
        {pr.review && live && (
          <span className={cx("flex items-center gap-1", pr.review === "approved" ? "text-leaf-ink" : pr.review === "changes-requested" ? "text-ember-ink" : "text-ink-soft")}>
            {pr.review === "approved" ? <IconCheck width={13} height={13} /> : pr.review === "changes-requested" ? <IconAlert width={13} height={13} /> : <IconClock width={13} height={13} />}
            {t.overview.review[pr.review]}
          </span>
        )}
        <span className="min-w-0 truncate">{t.overview.into(pr.base)}</span>
      </div>
      {live && pr.conflicts && <p className="mt-2 flex items-center gap-1.5 text-xs text-ember-ink"><IconAlert width={14} height={14} className="shrink-0" />{t.overview.conflicts(pr.base)}</p>}
      {pr.checks.length > 0 ? <Checks checks={pr.checks} action={fix} /> : fix && <div className="mt-2">{fix}</div>}
      {stale && <Stale retry={onRetry} />}
    </>
  );
}

function fixRequest(pr: PullRequest, failed: PullRequestCheck[], t: Messages) {
  const checks = failed.map((c) => `- ${checkName(c)}${c.url ? ` ${c.url}` : ""}`).join("\n");
  return [pr.conflicts && t.overview.fixConflicts(pr.number, pr.base), checks && `${t.overview.fixChecks(pr.number)}\n${checks}`].filter(Boolean).join("\n\n");
}

/** Left in the message box after what is there already: the user reads it, adds to it, and sends it. */
function addToDraft(threadId: string, request: string, t: Messages) {
  const state = getState();
  if (state.sending[threadId]) return;
  const before = state.drafts[threadId]?.text.trimEnd() ?? "";
  if (before.endsWith(request)) return focusComposer();
  const text = before ? `${before}\n\n${request}` : request;
  if (text.length > MAX_MESSAGE) return showNotice(t.composer.tooLong);
  flushSync(() => setComposerDraft(threadId, { text }));
  focusComposer();
}

function focusComposer() {
  revealConversation();
  window.dispatchEvent(new CustomEvent(FOCUS_COMPOSER_EVENT));
}

const CHECK_ORDER: CheckState[] = ["failed", "running", "passed", "skipped"];
const CHECK_BAR: Record<CheckState, string> = { failed: "bg-ember", running: "bg-glow", passed: "bg-leaf", skipped: "bg-cloud-shade" };
const checkName = ({ group, name }: PullRequestCheck) => (group && group !== name ? `${group} / ${name}` : name);

function Checks({ checks, action }: { checks: PullRequestCheck[]; action?: ReactNode }) {
  const t = useT();
  const [all, setAll] = useState(false);
  const counts = countChecks(checks);
  const { shown, rest } = splitChecks(checks);
  const told = CHECK_ORDER.filter((state) => counts[state]);
  return (
    <div className="mt-3">
      <div aria-hidden className="flex h-1.5 gap-0.5 overflow-hidden rounded-full">
        {told.map((state) => <span key={state} className={cx("h-full min-w-1.5 rounded-full transition-[flex-grow] duration-500 ease-drift", CHECK_BAR[state], state === "running" && "animate-pulse")} style={{ flexGrow: counts[state] }} />)}
      </div>
      <p role="status" className="mt-1.5 text-xs text-ink-soft">{told.map((state) => t.overview.checks[state](counts[state])).join(", ")}</p>
      <ul className="-mx-2 mt-1">
        {[...shown, ...(all ? rest : [])].map((check, i) => <li key={`${checkName(check)}:${i}`} className={cx(i >= shown.length && "yume-unfold")}><CheckRow check={check} /></li>)}
      </ul>
      <div className="mt-0.5 -ml-2 flex flex-wrap items-center justify-between gap-1">
        {rest.length > 0 ? <More open={all} onClick={() => setAll(!all)}>{all ? t.overview.fewerChecks : shown.length ? t.overview.otherChecks(rest.length) : t.overview.showChecks}</More> : <span />}
        {action}
      </div>
    </div>
  );
}

function CheckMark({ state }: { state: CheckState }) {
  const size = { width: 14, height: 14 };
  if (state === "running") return <span className="size-2 animate-pulse rounded-full bg-glow" />;
  return state === "failed" ? <IconClose {...size} className="text-ember-ink" /> : state === "passed" ? <IconCheck {...size} className="text-leaf-ink" /> : <IconMinus {...size} className="text-ink-mute" />;
}

function CheckRow({ check }: { check: PullRequestCheck }) {
  const t = useT();
  const { state, url, group, name, durationMs } = check;
  const body = (
    <>
      <span className="grid size-4 shrink-0 place-items-center" title={t.overview.checkState[state]}>
        <CheckMark state={state} />
        <span className="sr-only">{t.overview.checkState[state]}</span>
      </span>
      <span title={checkName(check)} className="min-w-0 flex-1 truncate">
        {group && group !== name && <span className="text-ink-mute">{group} / </span>}
        <span className="text-ink">{name}</span>
      </span>
      {durationMs !== undefined && durationMs >= 1000 && <span className="shrink-0 text-ink-mute tabular-nums">{formatElapsed(durationMs)}</span>}
      {url && <IconExternal width={13} height={13} aria-hidden className="shrink-0 text-ink-mute" />}
    </>
  );
  const style = "flex h-7 w-full min-w-0 items-center gap-2 rounded-chip px-2 text-left text-xs";
  return url ? <button type="button" onClick={() => attempt(openExternal(url))} className={cx("yume-item hover:bg-cloud-line/60", style)}>{body}</button> : <div className={style}>{body}</div>;
}

/* Changes */

interface ChangedFile {
  id: string;
  file: GitFileChange;
  committed: boolean;
}

function Changes({ thread, status, overview }: { thread: Thread; status: GitStatus; overview?: GitOverview }) {
  const t = useT();
  const { id, worktree } = thread;
  const ownBranch = Boolean(overview?.base && ownFolder(thread) && !thread.archivedAt && (!worktree || status.branch === worktree.branch));
  const head = overview?.head ?? undefined;
  const baseHead = overview?.base?.head;
  const [again, setAgain] = useState(0);
  const { data: branch, error } = useLive(ownBranch ? `branch:${id}` : null, `${head}:${baseHead}:${again}`, () => call("git.branch", { threadId: id }));
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const of = (files: GitFileChange[], committed: boolean): ChangedFile[] => files.map((file) => ({ id: `${committed}:${file.path}`, file, committed }));
  const pending = of(status.files, false);
  const committed = of(branch?.files ?? [], true);
  const files = [...pending, ...committed];
  const shown = all ? files : files.slice(0, FILES);
  const group = (title: string, rows: ChangedFile[], total: number) => rows.length > 0 && (
    <>
      <p className="mt-1.5 mb-0.5 text-xs text-ink-mute first:mt-0">{title} ({total})</p>
      <ul className="-mx-2">
        {rows.map((row) => (
          <FileRow key={row.id} threadId={id} row={row} status={status} head={branch?.head ?? head} baseHead={branch?.baseHead ?? baseHead} open={open === row.id} onToggle={() => setOpen(open === row.id ? null : row.id)} />
        ))}
      </ul>
    </>
  );
  return (
    <Part
      id="changes" title={t.tools.changes}
      summary={files.length > 0 && <Counts {...totalsOf(files.map((f) => f.file))} />}
      action={files.length > 0 && <ActionButton onClick={() => openTool("git", false)}>{t.overview.reviewFiles}</ActionButton>}
    >
      {files.length ? (
        <>
          {group(t.overview.uncommitted, shown.filter((f) => !f.committed), pending.length)}
          {group(t.git.inCommits, shown.filter((f) => f.committed), committed.length)}
          {files.length > FILES && <div className="-mx-2"><More open={all} onClick={() => setAll(!all)}>{all ? t.overview.fewerFiles : t.overview.moreFiles(files.length - FILES)}</More></div>}
        </>
      ) : !error && <p role="status" className="text-sm text-ink-mute">{t.git.cleanHint}</p>}
      {error && !branch && <p role="alert" className="text-xs text-ember-ink [overflow-wrap:anywhere]">{t.git.branchFailed}{t.common.colon}{error}</p>}
      {error && branch && <Stale retry={() => setAgain((n) => n + 1)} />}
    </Part>
  );
}

function FileRow({ threadId, row, status, head, baseHead, open, onToggle }: { threadId: string; row: ChangedFile; status: GitStatus; head?: string; baseHead?: string; open: boolean; onToggle: () => void }) {
  const { file, committed } = row;
  return (
    <li>
      <button type="button" aria-expanded={open} onClick={onToggle} className={cx("yume-item flex h-8 w-full min-w-0 items-center gap-2.5 rounded-chip px-2 text-left text-[0.8125rem]", open ? "bg-cloud-line" : "hover:bg-cloud-line/60")}>
        <FileStatus status={file.status} className="size-5" />
        <FilePath path={file.path} />
        <Counts additions={file.additions} deletions={file.deletions} />
        <IconChevron width={12} height={12} aria-hidden className={cx("shrink-0 text-ink-mute transition-transform duration-200 ease-drift", !open && "-rotate-90")} />
      </button>
      {open && <FileDiff threadId={threadId} file={file} committed={committed} status={status} head={head} baseHead={baseHead} />}
    </li>
  );
}

/** The change of one file, in place. Read again when the file is edited, with the last one on screen meanwhile. */
function FileDiff({ threadId, file, committed, status, head, baseHead }: { threadId: string; file: GitFileChange; committed: boolean; status: GitStatus; head?: string; baseHead?: string }) {
  const t = useT();
  const note = useReview();
  const [again, setAgain] = useState(0);
  const { path, oldPath } = file;
  const patch = reviewPatch(threadId, file, committed, undefined, { status, head, baseHead });
  const { data: diff, error } = useLive(`diff:${threadId}:${committed}:${path}`, `${patch.key}:${patch.poll}:${again}`, () => call("git.diff", { threadId, path, oldPath, committed }));
  const beforeCommit = diff?.beforeCommit;
  return (
    <div className="yume-unfold mx-2 my-1 overflow-hidden rounded-control border border-cloud-line">
      {!diff ? error ? <ReadError title={t.git.diffFailed} error={error} retry={() => setAgain((n) => n + 1)} /> : (
        <p role="status" className="px-3 py-2 text-xs text-ink-mute [animation:yume-fade_160ms_400ms_both]">{t.common.loading}</p>
      ) : (
        <>
          {error && <div className="border-b border-cloud-line px-1"><Stale retry={() => setAgain((n) => n + 1)} /></div>}
          {diff.binary ? (
            <BinaryDiff diff={diff.diff} className="px-3 py-2 text-xs" read={() => call("git.diff", { threadId, path, oldPath, committed, images: true })} />
          ) : (
            <DiffView
              diff={diff.diff} path={path} truncated={diff.truncated} maxHeight={DIFF_HEIGHT}
              onReview={note && !error ? (rows) => note({ path, oldPath, committed, beforeCommit, lines: diffLines(rows) }) : undefined}
            />
          )}
        </>
      )}
    </div>
  );
}

/* Commits */

function Commits({ threadId, overview, push, overviewError, onRetry }: { threadId: string; overview: GitOverview; push: PushState | null; overviewError?: string; onRetry: () => void }) {
  const t = useT();
  const [all, setAll] = useState(false);
  const { base, commits } = overview;
  const own = Boolean(base?.ahead);
  const local = unpushed(push, overview);
  const shown = all ? commits : commits.slice(0, COMMITS);
  return (
    <Part id="commits" title={own ? t.overview.commits : t.overview.latestCommits} summary={own && base!.ahead}>
      <ol className="-mx-2">
        {shown.map((commit, i) => <CommitRow key={commit.hash} commit={commit} local={i < local} last={i === shown.length - 1 && !own} onOpen={() => showCommit(threadId, commit)} />)}
        {own && (
          <li className="relative flex h-7 items-center pl-8 text-xs text-ink-mute before:absolute before:top-0 before:left-[15px] before:h-3 before:w-px before:bg-cloud-shade">
            <span aria-hidden className="absolute left-[11px] h-0.5 w-[9px] rounded-full bg-cloud-shade" />
            <span className="truncate font-mono">{base!.ref}</span>
          </li>
        )}
      </ol>
      {commits.length > COMMITS && <div className="-mx-2"><More open={all} onClick={() => setAll(!all)}>{all ? t.overview.fewerCommits : t.overview.moreCommits(commits.length - COMMITS)}</More></div>}
      {overviewError && <Stale retry={onRetry} />}
    </Part>
  );
}

/** A hollow dot for a commit that only this computer has. */
function CommitRow({ commit, local, last, onOpen }: { commit: GitLogEntry; local: boolean; last: boolean; onOpen: () => void }) {
  const t = useT();
  const { hash, subject, author, timestamp } = commit;
  return (
    <li className={cx("relative before:absolute before:top-0 before:left-[15px] before:w-px before:bg-cloud-shade first:before:top-4", last ? "before:h-4 first:before:hidden" : "before:bottom-0")}>
      <button type="button" onClick={onOpen} title={`${author}, ${formatMoment(timestamp)}`} className="yume-item relative flex h-8 w-full min-w-0 items-center gap-2 rounded-chip pr-2 pl-8 text-left hover:bg-cloud-line/60">
        <span aria-hidden className={cx("absolute left-[11px] size-[9px] rounded-full", local ? "border-2 border-sky bg-cloud" : "bg-sky")} />
        <span title={subject} className="min-w-0 flex-1 truncate text-[0.8125rem] text-ink">{subject || hash.slice(0, 8)}</span>
        {local && <span className="sr-only">{t.overview.notPushed}</span>}
        <span className="shrink-0 font-mono text-2xs text-sky-ink @max-lg:hidden">{hash.slice(0, 7)}</span>
        <span className="shrink-0 text-xs text-ink-mute">{relativeTime(timestamp)}</span>
      </button>
    </li>
  );
}

/* Session */

function Session({ thread }: { thread: Thread }) {
  const t = useT();
  const providers = useApp((s) => s.providers);
  const usage = useThreadUsage(thread.id);
  const { provider, model } = modelLabel(providers, thread, t);
  const agent = providers.find((p) => p.id === thread.providerId);
  const effort = effectiveEffort(thread.effort, agent && findModel(agent.models, thread.model ?? "")?.efforts);
  const context = threadContext(thread);
  const view = context && contextView(context);
  const sent = usage ? usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens : 0;
  return (
    <Part id="session" title={t.overview.session} summary={usage?.costUsd != null && formatUsd(usage.costUsd)}>
      <div className="flex min-h-7 items-center gap-2.5 text-sm">
        <span className="grid w-4 shrink-0 place-items-center"><AgentMark id={thread.providerId} size={16} /></span>
        <span title={provider} className="min-w-0 truncate text-ink">{model || provider}</span>
        {effort && <span title={t.effort.label} className="shrink-0 text-xs text-ink-mute">{effortLabel(effort, t)}</span>}
      </div>
      {view && (
        <div className="mt-1.5">
          <p className="flex items-baseline justify-between gap-3 text-xs">
            <span className="text-ink-soft">{t.context.label}</span>
            <span className="text-ink-mute">{view.limit ? t.context.used(formatTokens(view.used)!, formatTokens(view.limit)!) : formatTokens(view.used)}</span>
          </p>
          {view.fraction !== null && (
            <div role="meter" aria-label={t.context.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(view.fraction * 100)} aria-valuetext={formatShare(view.fraction)} className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-cloud-line">
              <div className={cx("h-full rounded-full transition-[width] duration-500 ease-drift", view.fraction >= 0.95 ? "bg-ember" : "bg-sky-haze")} style={{ width: `${view.fraction * 100}%` }} />
            </div>
          )}
        </div>
      )}
      {usage && usage.turns > 0 && (
        <p className="mt-2 text-xs text-ink-mute">
          {t.overview.replies(usage.turns)}, {t.thread.totalTokens(formatTokens(sent)!, formatTokens(usage.outputTokens)!)}
        </p>
      )}
    </Part>
  );
}
