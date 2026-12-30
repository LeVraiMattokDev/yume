import { useEffect, useRef, useState, type FormEvent } from "react";
import { cx } from "@yume/ui";
import type { GitFileChange, Thread } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { totalsOf } from "../lib/compare.ts";
import { pickFiles, toggleFile } from "../lib/commit-pick.ts";
import { openExternal } from "../lib/open-external.ts";
import { useDraft } from "../lib/use-draft.ts";
import { askToSolve, call, isConflict, refreshGit, reopenThread, useApp } from "../state/store.ts";
import { GitHistory } from "./GitHistory.tsx";
import { ActionButton, GitReview, IconButton, ReadError } from "./GitReview.tsx";
import { IconBranch, IconCheck, IconClock, IconRefresh } from "./icons.tsx";

const POLL_MS = 4000;
/** A confirm button armed by a click ignores clicks this soon after, so a double click never confirms. */
const ARM_GUARD_MS = 400;

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Action waiting for its confirm click, shown as a strip above the list. */
interface Pending {
  question: string;
  confirm: string;
  danger?: boolean;
  run: () => Promise<string | null>;
}

/** Changes tool: branch, changed files (then those its commits changed) and diff, refreshed live, with commit, discard, merge and pull request. */
export function GitPanel({ thread }: { thread: Thread }) {
  const t = useT();
  const status = useApp((s) => s.git[thread.id]);
  const statusError = useApp((s) => s.gitErrors[thread.id]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [message, setMessage, forgetMessage] = useDraft(`commit:${thread.id}`, () => "");
  const [committing, setCommitting] = useState(false);
  const [history, setHistory] = useState(false);
  const selectedFile = useApp((s) => s.diffFile[thread.id]);
  // A file opened from the conversation always leads to the current changes.
  useEffect(() => setHistory(false), [selectedFile]);
  /** Changed files the next commit leaves alone. */
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(new Set());
  // Undefined until it is read, null when it cannot be.
  const [branch, setBranch] = useState<{ ahead: number; base: string; files: GitFileChange[] } | null>();
  const panel = useRef<HTMLDivElement>(null);

  // Poll only while Changes is on screen. Git events still refresh the tools badge in the store.
  useEffect(() => {
    if (history) return;
    const refresh = () => {
      if (document.visibilityState === "visible") void refreshGit(thread.id);
    };
    refresh();
    const timer = setInterval(refresh, POLL_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [thread.id, history]);

  const files = status?.files ?? [];
  const picked = pickFiles(files, leftOut);
  const empty = !files.length && !branch?.files.length;
  const at = status?.at;

  // Worktree threads: commits not yet in the base branch, and their files.
  const worktree = thread.worktree;
  // The daemon refuses to change anything for it, and without its worktree the files shown are those of the project.
  const archived = thread.archivedAt !== null;
  useEffect(() => {
    if (!worktree || history) return;
    let cancelled = false;
    call("git.branch", { threadId: thread.id })
      .then((b) => !cancelled && setBranch({ ahead: b.ahead, base: b.base, files: b.files ?? [] }))
      .catch(() => !cancelled && setBranch(null));
    return () => {
      cancelled = true;
    };
  }, [thread.id, worktree, at, history]);

  // Once a question or the commit form closes, what had the focus is gone: the next Escape would stop the agent.
  const asking = committing || pending !== null || history;
  const asked = useRef(asking);
  useEffect(() => {
    if (asked.current && !asking && document.activeElement === document.body) panel.current!.focus();
    asked.current = asking;
  }, [asking]);

  const act = async (run: () => Promise<string | null>) => {
    setBusy(true);
    setNotice(null);
    try {
      const done = await run();
      if (done) setNotice({ text: done });
    } catch (e) {
      setNotice({ text: errorText(e), error: true });
    } finally {
      setBusy(false);
      setPending(null);
      void refreshGit(thread.id);
    }
  };

  const totals = totalsOf(files);
  const base = branch?.base ?? worktree?.baseRef ?? "";
  const ahead = branch?.ahead ?? 0;

  const askMerge = () =>
    setPending({
      question: t.git.mergeConfirm(ahead, base),
      confirm: t.git.merge,
      run: async () => {
        const r = await call("git.merge", { threadId: thread.id }, 150_000);
        return t.git.merged(r.commits, r.base);
      },
    });
  const askPr = () =>
    setPending({
      question: files.length > 0 ? `${t.git.prConfirm} ${t.git.prWithout(files.length)}` : t.git.prConfirm,
      confirm: t.git.createPr,
      run: async () => {
        const r = await call("git.pullRequest", { threadId: thread.id }, 200_000);
        await openExternal(r.url).catch(() => {});
        return r.created ? t.git.prCreated : t.git.prOpened;
      },
    });
  const askUndoAll = () =>
    setPending({
      question: t.git.undoAllConfirm,
      confirm: t.git.undoAll,
      danger: true,
      run: async () => {
        await call("git.discardAll", { threadId: thread.id }, 150_000);
        return t.git.undone;
      },
    });
  const askDiscard = (f: GitFileChange) =>
    setPending({
      question: t.git.discardConfirm(f.path.slice(f.path.lastIndexOf("/") + 1)),
      confirm: t.git.discard,
      danger: true,
      run: async () => {
        await call("git.discard", { threadId: thread.id, path: f.path });
        return null;
      },
    });

  if (history) return <GitHistory threadId={thread.id} onClose={() => setHistory(false)} />;

  return (
    <div ref={panel} tabIndex={-1} className="@container/git flex h-full min-h-0 flex-col outline-none" aria-label={t.tools.changes}>
      <header className="flex min-w-0 items-center gap-1 border-b border-cloud-line px-3 py-2.5">
        {status?.isRepo ? (
          <div className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-ink-soft">
            <IconBranch width={14} height={14} className="shrink-0 text-ink-mute" />
            <span className="truncate font-mono" title={status.branch ?? undefined}>{status.branch ?? t.git.detached}</span>
            {(status.ahead > 0 || status.behind > 0) && (
              <span className="shrink-0 text-ink-mute">
                {status.ahead > 0 && `↑${status.ahead}`} {status.behind > 0 && `↓${status.behind}`}
              </span>
            )}
            {worktree && (
              <span className="max-w-[42%] shrink-0 truncate rounded-full bg-sky/10 px-2 py-0.5 text-2xs text-sky-ink" title={t.git.aheadOf(ahead, base)}>
                {base}
                {ahead > 0 && ` +${ahead}`}
              </span>
            )}
          </div>
        ) : (
          <span className="flex-1" />
        )}
        {files.length > 0 && (
          <span className="shrink-0 font-mono text-xs tabular-nums">
            <span className="text-leaf-ink">+{totals.additions}</span> <span className="text-ember-ink">−{totals.deletions}</span>
          </span>
        )}
        {(status?.isRepo || (archived && worktree)) && (
          <button
            type="button" title={t.git.history} aria-label={t.git.history} data-open-history
            disabled={busy || pending !== null}
            className="yume-item flex h-7 shrink-0 items-center gap-1 rounded-chip px-1.5 text-xs text-ink-soft hover:bg-cloud-line disabled:opacity-40"
            onClick={() => setHistory(true)}
          >
            <IconClock width={16} height={16} />
            <span className="hidden @min-[29rem]/git:inline">{t.git.history}</span>
          </button>
        )}
        <IconButton label={t.common.refresh} onClick={() => void refreshGit(thread.id)}>
          <IconRefresh width={16} height={16} />
        </IconButton>
      </header>

      {status?.missing && (
        <div className="flex items-center justify-between gap-2 border-b border-cloud-line px-4 py-2 text-sm text-ink-soft">
          {t.git.missing}
          {/* Its branch is still there: it brings the files back. */}
          {branch && !archived && (
            <ActionButton
              primary
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await reopenThread(thread.id);
                  return null;
                })
              }
            >
              {t.git.restore}
            </ActionButton>
          )}
        </div>
      )}

      {status?.isRepo && !archived && (files.length > 0 || ahead > 0) && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-cloud-line px-3 py-2">
          {files.length > 0 && (
            <ActionButton primary onClick={() => setCommitting((v) => !v)} disabled={busy} pressed={committing}>
              {t.git.commitOpen}
            </ActionButton>
          )}
          {ahead > 0 && (
            <>
              <ActionButton onClick={askMerge} disabled={busy || files.length > 0} title={files.length > 0 ? t.git.commitFirst : undefined}>
                {t.git.mergeInto(base)}
              </ActionButton>
              <ActionButton onClick={askPr} disabled={busy} title={t.git.prHint}>
                {t.git.createPr}
              </ActionButton>
            </>
          )}
          {worktree && files.length > 0 && (
            <ActionButton onClick={askUndoAll} disabled={busy} danger>
              {t.git.undoAll}
            </ActionButton>
          )}
        </div>
      )}

      {committing && !archived && files.length > 0 && (
        <CommitForm
          count={picked.count}
          total={files.length}
          onAll={(all) => setLeftOut(new Set(all ? [] : files.map((f) => f.path)))}
          message={message}
          onMessage={setMessage}
          busy={busy}
          onCancel={() => setCommitting(false)}
          onCommit={() =>
            void act(async () => {
              const r = await call("git.commit", { threadId: thread.id, message: message.trim(), paths: picked.paths }, 150_000);
              forgetMessage();
              setLeftOut(new Set());
              setCommitting(false);
              return t.git.committed(r.files, r.commit);
            })
          }
        />
      )}

      {pending && <ConfirmStrip pending={pending} busy={busy} onCancel={() => setPending(null)} onConfirm={() => void act(pending.run)} />}

      {notice && (
        <p role={notice.error ? "alert" : "status"} className={cx("flex flex-wrap items-start gap-x-3 gap-y-1 border-b border-cloud-line px-4 py-2 text-xs", notice.error ? "text-ember-ink" : "text-ink-soft")}>
          <span className="flex min-w-44 flex-1 gap-1.5">
            {!notice.error && <IconCheck width={14} height={14} className="mt-px shrink-0 text-leaf-ink" />}
            <span className="min-w-0 [overflow-wrap:anywhere]">{notice.text}</span>
          </span>
          <span className="ml-auto flex shrink-0 gap-3">
            {isConflict(notice.text) && !archived && (
              <button
                type="button"
                onClick={() =>
                  void act(async () => {
                    await askToSolve(thread.id, notice.text, base);
                    return null;
                  })
                }
                className="font-medium text-sky-ink hover:underline"
              >
                {t.artifacts.fix}
              </button>
            )}
            <button type="button" onClick={() => setNotice(null)} className="text-ink-mute hover:text-ink">
              {t.common.close}
            </button>
          </span>
        </p>
      )}

      {statusError && <ReadError title={t.git.statusFailed} error={statusError} retry={() => void refreshGit(thread.id)} />}

      {!status ? (
        !statusError && <p role="status" className="px-5 py-4 text-sm text-ink-mute">{t.common.loading}</p>
      ) : status.refusal ? (
        <div className="yume-scroll min-h-0 overflow-y-auto px-5 py-4 text-sm">
          <p className="font-medium text-ink">{t.git.refused}</p>
          <pre className="mt-2 whitespace-pre-wrap font-mono text-xs text-ink-soft [overflow-wrap:anywhere]">{status.refusal}</pre>
        </div>
      ) : !status.isRepo && empty ? (
        !status.missing && (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-10 text-center">
            <span className="grid size-10 place-items-center rounded-full bg-cloud-line text-ink-soft" aria-hidden>
              <IconBranch width={18} height={18} />
            </span>
            <p className="text-sm font-medium text-ink">{t.git.notRepo}</p>
            <p className="max-w-xs text-xs text-ink-mute">{t.git.notRepoHint}</p>
          </div>
        )
      ) : empty ? (
        worktree && branch === undefined ? (
          <p role="status" className="px-5 py-6 text-sm text-ink-mute">{t.common.loading}</p>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-10 text-center">
            <span className="grid size-10 place-items-center rounded-full bg-leaf/12 text-leaf-ink" aria-hidden>
              <IconCheck width={18} height={18} />
            </span>
            <p className="text-sm font-medium text-ink">{t.git.cleanTitle}</p>
            {status.branch && (
              <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-cloud-line px-2 py-0.5 font-mono text-2xs text-ink-soft">
                <IconBranch width={12} height={12} className="shrink-0 text-ink-mute" />
                <span className="truncate">{status.branch}</span>
              </span>
            )}
            <p className="max-w-xs text-xs text-ink-mute">{t.git.cleanHint}</p>
          </div>
        )
      ) : (
        <GitReview
          threadId={thread.id}
          committedFiles={branch?.files ?? []}
          working={{
            status, busy,
            onDiscard: archived ? undefined : askDiscard,
            onError: (text) => setNotice({ text, error: true }),
            picking: committing && !archived ? { leftOut, toggle: (path) => setLeftOut(toggleFile(leftOut, path)) } : undefined,
          }}
        />
      )}
    </div>
  );
}

function CommitForm({
  count,
  total,
  onAll,
  message,
  onMessage,
  busy,
  onCommit,
  onCancel,
}: {
  /** Files it takes, out of `total`. */
  count: number;
  total: number;
  onAll: (all: boolean) => void;
  message: string;
  onMessage: (message: string) => void;
  busy: boolean;
  onCommit: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (message.trim() && count) onCommit();
  };
  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => {
        // Escape closes the form and never reaches the agent.
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }}
      className="flex flex-wrap items-center gap-1.5 border-b border-cloud-line px-3 py-2"
    >
      <input
        autoFocus
        value={message}
        onChange={(e) => onMessage(e.target.value)}
        placeholder={t.git.commitPlaceholder(count)}
        aria-label={t.git.commitMessage}
        maxLength={10_000}
        className="h-8 min-w-0 flex-1 rounded-chip bg-cloud-line/70 px-3 text-sm text-ink outline-none placeholder:text-ink-mute focus:bg-cloud-warm focus:ring-2 focus:ring-glow"
      />
      <button type="submit" disabled={busy || !message.trim() || !count} className="yume-press h-8 shrink-0 rounded-chip bg-sky px-3 text-xs font-medium text-white disabled:opacity-45">
        {t.git.commit}
      </button>
      {total > 1 && (
        <label className="flex w-full items-center gap-2 pt-0.5 pl-0.5 text-xs text-ink-soft">
          <input
            type="checkbox"
            ref={(box) => {
              if (box) box.indeterminate = count > 0 && count < total;
            }}
            checked={count === total}
            onChange={(e) => onAll(e.target.checked)}
            className="size-3.5 accent-sky"
          />
          {t.git.picked(count, total)}
        </label>
      )}
    </form>
  );
}

/** Inline confirm: the question and its two answers, the confirm button deaf for 400 ms. */
function ConfirmStrip({ pending, busy, onConfirm, onCancel }: { pending: Pending; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  const t = useT();
  const armedAt = useRef(performance.now());
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    armedAt.current = performance.now();
    cancel.current?.focus();
  }, [pending]);
  return (
    <div
      role="alertdialog"
      aria-label={pending.question}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onCancel();
        }
      }}
      className="flex flex-wrap items-center gap-1.5 border-b border-cloud-line bg-glow/12 px-4 py-2 text-xs text-ink"
    >
      <span className="min-w-0 flex-1 basis-40">{pending.question}</span>
      <button ref={cancel} type="button" onClick={onCancel} disabled={busy} className="h-7 rounded-chip px-2.5 font-medium text-ink-soft hover:bg-cloud-line">
        {t.common.cancel}
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          if (performance.now() - armedAt.current < ARM_GUARD_MS) return;
          onConfirm();
        }}
        className={cx("yume-press h-7 rounded-chip px-2.5 font-medium text-white disabled:opacity-60", pending.danger ? "bg-ember" : "bg-sky")}
      >
        {busy ? t.git.working : pending.confirm}
      </button>
    </div>
  );
}
