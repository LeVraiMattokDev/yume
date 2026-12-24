import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { cx } from "@yume/ui";
import type { GitDiff, GitFileChange, Thread } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { openExternal } from "../lib/open-external.ts";
import { call, refreshGit, showDiff, useApp } from "../state/store.ts";
import { DiffView } from "./DiffView.tsx";
import { IconBranch, IconCheck, IconExternal, IconRefresh, IconTrash } from "./icons.tsx";
import { SplitHandle, useSplit } from "./Splitter.tsx";

/** Labels live in i18n: `t.git.status[status]`. */
const LETTER: Record<GitFileChange["status"], { letter: string; className: string }> = {
  added: { letter: "A", className: "bg-leaf/14 text-leaf-ink" },
  untracked: { letter: "U", className: "bg-leaf/14 text-leaf-ink" },
  modified: { letter: "M", className: "bg-sky/12 text-sky-ink" },
  deleted: { letter: "D", className: "bg-ember/12 text-ember-ink" },
  renamed: { letter: "R", className: "bg-sky/12 text-sky-ink" },
  conflicted: { letter: "!", className: "bg-glow/30 text-ink" },
};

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

/** Changes tool: branch, changed files and diff, refreshed live, with commit, discard, merge and pull request. */
export function GitPanel({ thread, active }: { thread: Thread; active: boolean }) {
  const t = useT();
  const status = useApp((s) => s.git[thread.id]);
  const statusError = useApp((s) => s.gitErrors[thread.id]);
  const selected = useApp((s) => s.diffPath[thread.id]);
  const local = useApp((s) => s.daemon?.mode === "local");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [committing, setCommitting] = useState(false);
  const [branch, setBranch] = useState<{ ahead: number; base: string } | null>(null);
  const column = useRef<HTMLDivElement>(null);
  const split = useSplit("yume.gitSplit", 0.38);

  // Poll only while Changes is on screen. Git events still refresh the tools badge in the store.
  useEffect(() => {
    if (!active) return;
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
  }, [thread.id, active]);

  const files = status?.files ?? [];
  const current = files.find((f) => f.path === selected) ?? files[0];
  const at = status?.at;

  // Worktree threads: commits not yet in the base branch, for Merge and Create PR.
  const worktree = thread.worktree;
  useEffect(() => {
    if (!worktree || !active) return;
    let cancelled = false;
    call("git.branch", { threadId: thread.id })
      .then((b) => !cancelled && setBranch({ ahead: b.ahead, base: b.base }))
      .catch(() => !cancelled && setBranch(null));
    return () => {
      cancelled = true;
    };
  }, [thread.id, worktree, at, active]);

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

  const totals = files.reduce((acc, f) => ({ a: acc.a + (f.additions ?? 0), d: acc.d + (f.deletions ?? 0) }), { a: 0, d: 0 });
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
      question: t.git.prConfirm,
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
        await call("git.discardAll", { threadId: thread.id });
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

  return (
    <div className="flex h-full min-h-0 flex-col" aria-label={t.tools.changes}>
      <header className="flex min-w-0 items-center gap-2 border-b border-cloud-line px-4 py-2.5">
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
              <span className="shrink-0 rounded-full bg-sky/10 px-2 py-0.5 text-2xs text-sky-ink" title={t.git.aheadOf(ahead, base)}>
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
            <span className="text-leaf-ink">+{totals.a}</span> <span className="text-ember-ink">−{totals.d}</span>
          </span>
        )}
        <IconButton label={t.common.refresh} onClick={() => void refreshGit(thread.id)}>
          <IconRefresh width={16} height={16} />
        </IconButton>
      </header>

      {status?.isRepo && (worktree || files.length > 0) && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-cloud-line px-3 py-2">
          {files.length > 0 && (
            <ActionButton primary onClick={() => setCommitting((v) => !v)} disabled={busy} pressed={committing}>
              {t.git.commitOpen}
            </ActionButton>
          )}
          {worktree && (
            <>
              <ActionButton onClick={askMerge} disabled={busy || ahead === 0 || files.length > 0} title={files.length > 0 ? t.git.commitFirst : ahead === 0 ? t.git.nothingToMerge : undefined}>
                {t.git.mergeInto(base)}
              </ActionButton>
              <ActionButton onClick={askPr} disabled={busy || ahead === 0} title={ahead === 0 ? t.git.nothingToMerge : t.git.prHint}>
                {t.git.createPr}
              </ActionButton>
              {files.length > 0 && (
                <ActionButton onClick={askUndoAll} disabled={busy} danger>
                  {t.git.undoAll}
                </ActionButton>
              )}
            </>
          )}
        </div>
      )}

      {committing && files.length > 0 && (
        <CommitForm
          count={files.length}
          busy={busy}
          onCancel={() => setCommitting(false)}
          onCommit={(message) =>
            void act(async () => {
              const r = await call("git.commit", { threadId: thread.id, message }, 60_000);
              setCommitting(false);
              return t.git.committed(r.files, r.commit);
            })
          }
        />
      )}

      {pending && <ConfirmStrip pending={pending} busy={busy} onCancel={() => setPending(null)} onConfirm={() => void act(pending.run)} />}

      {notice && (
        <p role={notice.error ? "alert" : "status"} className={cx("flex items-start gap-1.5 border-b border-cloud-line px-4 py-2 text-xs", notice.error ? "text-ember-ink" : "text-ink-soft")}>
          {!notice.error && <IconCheck width={14} height={14} className="mt-px shrink-0 text-leaf-ink" />}
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="shrink-0 text-ink-mute hover:text-ink">
            {t.common.close}
          </button>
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
      ) : !status.isRepo ? (
        <p className="px-5 py-4 text-sm text-ink-mute">{t.git.notRepo}</p>
      ) : files.length === 0 ? (
        <p className="px-5 py-6 text-sm text-ink-mute">{t.git.clean}</p>
      ) : (
        <div ref={column} className="flex min-h-0 flex-1 flex-col">
          <ul className="yume-scroll shrink-0 overflow-y-auto border-b border-cloud-line p-1.5" style={{ height: `${split.value * 100}%` }} aria-label={t.git.changedFiles}>
            {files.map((f) => {
              const meta = LETTER[f.status];
              const slash = f.path.lastIndexOf("/");
              const active = f.path === current?.path;
              return (
                <li key={f.path}>
                  <button
                    type="button"
                    onClick={() => showDiff(thread.id, f.path)}
                    aria-current={active ? "true" : undefined}
                    className={cx(
                      "yume-item flex w-full items-center gap-2.5 rounded-chip px-2 py-1.5 text-left text-sm",
                      active ? "bg-cloud-line" : "hover:bg-cloud-line/60",
                    )}
                    title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}
                  >
                    <span className={cx("grid size-5 shrink-0 place-items-center rounded-icon font-mono text-2xs font-semibold", meta.className)} title={t.git.status[f.status]}>
                      <span aria-hidden>{meta.letter}</span>
                      <span className="sr-only">{t.git.status[f.status]}</span>
                    </span>
                    <span className="min-w-0 flex-1 truncate font-mono">
                      {slash > 0 && <span className="text-ink-mute">{f.path.slice(0, slash + 1)}</span>}
                      <span className="text-ink">{f.path.slice(slash + 1)}</span>
                    </span>
                    <span className="shrink-0 font-mono text-2xs tabular-nums">
                      {(f.additions ?? 0) > 0 && <span className="text-leaf-ink">+{f.additions}</span>}{" "}
                      {(f.deletions ?? 0) > 0 && <span className="text-ember-ink">−{f.deletions}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <SplitHandle container={column} split={split} label={t.git.resize} />
          <div className="flex min-h-0 flex-1 flex-col">
            {current && (
              <div className="flex min-w-0 items-center gap-1 py-1.5 pr-2 pl-4 text-xs">
                <span className="min-w-0 flex-1 truncate font-mono text-ink" title={current.path}>
                  {current.path}
                </span>
                {local && current.status !== "deleted" && (
                  <IconButton
                    label={t.git.openInEditor}
                    onClick={() => void call("files.open", { threadId: thread.id, path: current.path }).catch((e) => setNotice({ text: errorText(e), error: true }))}
                  >
                    <IconExternal width={15} height={15} />
                  </IconButton>
                )}
                <IconButton label={t.git.discardFile} onClick={() => askDiscard(current)} disabled={busy} danger>
                  <IconTrash width={15} height={15} />
                </IconButton>
              </div>
            )}
            {current && <SelectedDiff key={current.path} threadId={thread.id} path={current.path} at={at} active={active} />}
          </div>
        </div>
      )}
    </div>
  );
}

/** Each selected file owns its preview, even when another request finishes after selection moves. */
function SelectedDiff({ threadId, path, at, active }: { threadId: string; path: string; at: number | undefined; active: boolean }) {
  const t = useT();
  const [result, setResult] = useState<GitDiff | { error: string }>();
  const [retry, setRetry] = useState(0);
  const reads = useRef<{ pending: boolean; again: boolean } | undefined>(undefined);
  useEffect(() => {
    if (!active) return;
    reads.current = { pending: false, again: false };
    return () => { reads.current = undefined; };
  }, [active, threadId, path]);
  useEffect(() => {
    const queue = reads.current;
    if (!queue) return;
    if (queue.pending) {
      queue.again = true;
      return;
    }
    // Keep one request in flight per selection. A poll during a slow read asks for one follow-up.
    const read = async () => {
      queue.pending = true;
      do {
        queue.again = false;
        const next = await readDiff(threadId, path);
        if (reads.current !== queue) return;
        setResult(next);
      } while (queue.again);
      queue.pending = false;
    };
    void read();
  }, [active, threadId, path, at, retry]);
  if (!result) return <p role="status" className="px-4 text-sm text-ink-mute">{t.common.loading}</p>;
  if ("error" in result) return <ReadError title={t.git.diffFailed} error={result.error} retry={() => { setResult(undefined); setRetry((n) => n + 1); }} />;
  if (result.binary) return <p className="px-4 text-sm text-ink-mute">{t.git.binary}</p>;
  return <DiffView diff={result.diff} path={result.path} truncated={result.truncated} className="min-h-0 flex-1 pb-3" />;
}

async function readDiff(threadId: string, path: string): Promise<GitDiff | { error: string }> {
  try {
    return await call("git.diff", { threadId, path });
  } catch (error) {
    return { error: errorText(error) };
  }
}

function ReadError({ title, error, retry }: { title: string; error: string; retry: () => void }) {
  const t = useT();
  return (
    <div className="flex items-start gap-2 px-4 py-2 text-xs">
      <p role="alert" className="min-w-0 flex-1 text-ember-ink [overflow-wrap:anywhere]">{title}{t.common.colon}{error}</p>
      <ActionButton onClick={retry}>{t.common.retry}</ActionButton>
    </div>
  );
}

function IconButton({ label, onClick, disabled, danger, children }: { label: string; onClick: () => void; disabled?: boolean; danger?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={cx(
        "grid size-7 shrink-0 place-items-center rounded-icon text-ink-mute disabled:opacity-40",
        danger ? "hover:bg-ember/10 hover:text-ember-ink" : "hover:bg-cloud-line hover:text-ink",
      )}
    >
      {children}
    </button>
  );
}

function ActionButton({
  children,
  onClick,
  disabled,
  title,
  primary,
  danger,
  pressed,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  primary?: boolean;
  danger?: boolean;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-pressed={pressed}
      className={cx(
        "yume-press h-7 shrink-0 rounded-chip px-2.5 text-xs font-medium whitespace-nowrap disabled:opacity-45",
        primary ? "bg-sky text-white shadow-[var(--shadow-ink-sm)]" : danger ? "text-ember-ink hover:bg-ember/10" : "text-sky-ink ring-1 ring-cloud-shade hover:bg-sky/8",
      )}
    >
      {children}
    </button>
  );
}

function CommitForm({ count, busy, onCommit, onCancel }: { count: number; busy: boolean; onCommit: (message: string) => void; onCancel: () => void }) {
  const t = useT();
  const [message, setMessage] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (message.trim()) onCommit(message.trim());
  };
  return (
    <form onSubmit={submit} className="flex items-center gap-1.5 border-b border-cloud-line px-3 py-2">
      <input
        autoFocus
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        onKeyDown={(e) => {
          // Escape closes the form and never reaches the agent.
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          }
        }}
        placeholder={t.git.commitPlaceholder(count)}
        aria-label={t.git.commitMessage}
        maxLength={10_000}
        className="h-8 min-w-0 flex-1 rounded-chip bg-cloud-line/70 px-3 text-sm text-ink outline-none placeholder:text-ink-mute focus:bg-cloud-warm focus:ring-2 focus:ring-glow"
      />
      <button type="submit" disabled={busy || !message.trim()} className="yume-press h-8 shrink-0 rounded-chip bg-sky px-3 text-xs font-medium text-white disabled:opacity-45">
        {t.git.commit}
      </button>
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
