import { useEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode, type RefObject } from "react";
import { cx } from "@yume/ui";
import type { GitDiff, GitFileChange, Thread } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { totalsOf } from "../lib/compare.ts";
import { copyText } from "../lib/clipboard.ts";
import { pickFiles, toggleFile } from "../lib/commit-pick.ts";
import { stepHunk } from "../lib/diff.ts";
import { hasMod, kbd } from "../lib/kbd.ts";
import { openExternal } from "../lib/open-external.ts";
import { useDraft } from "../lib/use-draft.ts";
import { askToSolve, call, isConflict, refreshGit, reopenThread, showDiff, showFile, useApp, useHere } from "../state/store.ts";
import { BinaryDiff } from "./BinaryDiff.tsx";
import { menuPoint, openContextMenu, type MenuEntry } from "./ContextMenu.tsx";
import { DiffView } from "./DiffView.tsx";
import { FilePath } from "./FilePath.tsx";
import { FileStatus } from "./FileStatus.tsx";
import { IconBranch, IconCheck, IconChevron, IconCopy, IconExternal, IconFile, IconRefresh, IconTrash } from "./icons.tsx";
import { modalOpen } from "./Modal.tsx";
import { onRadioKey } from "./Segmented.tsx";
import { SplitHandle, useSplit } from "./Splitter.tsx";

const POLL_MS = 4000;
/** A confirm button armed by a click ignores clicks this soon after, so a double click never confirms. */
const ARM_GUARD_MS = 400;

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A line of the list. A file changed again since its commit has two. */
interface Row {
  id: string;
  file: GitFileChange;
  committed: boolean;
}

const rowsOf = (files: GitFileChange[], committed: boolean): Row[] => files.map((file) => ({ id: `${committed}:${file.path}`, file, committed }));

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
  const shown = useApp((s) => s.diffFile[thread.id]);
  const here = useHere();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [message, setMessage, forgetMessage] = useDraft(`commit:${thread.id}`, () => "");
  const [committing, setCommitting] = useState(false);
  /** Changed files the next commit leaves alone. */
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(new Set());
  // Undefined until it is read, null when it cannot be.
  const [branch, setBranch] = useState<{ ahead: number; base: string; files: GitFileChange[] } | null>();
  const panel = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);
  const diff = useRef<HTMLDivElement>(null);
  const split = useSplit("yume.gitSplit", 0.38);

  // Poll only while Changes is on screen. Git events still refresh the tools badge in the store.
  useEffect(() => {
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
  }, [thread.id]);

  const files = status?.files ?? [];
  const picked = pickFiles(files, leftOut);
  const pendingRows = rowsOf(files, false);
  const committedRows = rowsOf(branch?.files ?? [], true);
  const rows = [...pendingRows, ...committedRows];
  // Once committed, the file on screen stays there.
  const same = rows.filter((r) => r.file.path === shown?.path);
  const current = same.find((r) => r.committed === shown!.committed) ?? same[0] ?? rows[0];
  const show = (row: Row) => showDiff(thread.id, row.file.path, row.committed);
  /** Path of a file in the thread's folder and, for the one on screen, the line of the change in front. */
  const placeOf = (row: Row) => ({ path: row.file.path.slice(status?.prefix?.length ?? 0), line: row === current ? lineOnScreen(diff.current) : undefined });
  const onDisk = (row: Row) => row.file.status !== "deleted" && !status?.missing;
  const showInFiles = (row: Row) => {
    const { path, line } = placeOf(row);
    showFile(thread.id, path, line);
  };
  const openInEditor = (row: Row) => void call("files.open", { threadId: thread.id, ...placeOf(row) }).catch((e) => setNotice({ text: errorText(e), error: true }));
  const at = status?.at;

  // Worktree threads: commits not yet in the base branch, and their files.
  const worktree = thread.worktree;
  // The daemon refuses to change anything for it, and without its worktree the files shown are those of the project.
  const archived = thread.archivedAt !== null;
  useEffect(() => {
    if (!worktree) return;
    let cancelled = false;
    call("git.branch", { threadId: thread.id })
      .then((b) => !cancelled && setBranch({ ahead: b.ahead, base: b.base, files: b.files ?? [] }))
      .catch(() => !cancelled && setBranch(null));
    return () => {
      cancelled = true;
    };
  }, [thread.id, worktree, at]);

  /** The next change of this file, else the next file. */
  const step = (way: 1 | -1) => {
    const box = diff.current;
    const top = box && stepHunk(hunkTops(box), box, way);
    if (box && top !== null) box.scrollTop = top;
    else if (current) show(rows[(rows.indexOf(current) + way + rows.length) % rows.length]!);
  };
  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key !== "F7" || hasMod(e) || e.altKey || modalOpen()) return;
      e.preventDefault();
      stepRef.current(e.shiftKey ? -1 : 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Once a question or the commit form closes, what had the focus is gone: the next Escape would stop the agent.
  const asking = committing || pending !== null;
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

  const openMenu = (e: MouseEvent<HTMLElement>, row: Row) => {
    e.preventDefault();
    const entries: MenuEntry[] = [{ id: "copy", label: t.files.copyPath, icon: <IconCopy width={16} height={16} />, onSelect: () => void copyText(placeOf(row).path) }];
    if (onDisk(row)) {
      if (here) entries.unshift({ id: "editor", label: t.git.openInEditor, icon: <IconExternal width={16} height={16} />, onSelect: () => openInEditor(row) });
      entries.unshift({ id: "files", label: t.git.showInFiles, icon: <IconFile width={16} height={16} />, onSelect: () => showInFiles(row) });
    }
    if (!row.committed && !archived)
      entries.push(
        { id: "sep", separator: true },
        { id: "discard", label: t.git.discardFile, icon: <IconTrash width={16} height={16} />, danger: true, disabled: busy, onSelect: () => askDiscard(row.file) },
      );
    openContextMenu(menuPoint(e), row.file.path, entries, e.currentTarget);
  };

  return (
    <div ref={panel} tabIndex={-1} className="flex h-full min-h-0 flex-col outline-none" aria-label={t.tools.changes}>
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
            <span className="text-leaf-ink">+{totals.additions}</span> <span className="text-ember-ink">−{totals.deletions}</span>
          </span>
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
      ) : !status.isRepo && !current ? (
        !status.missing && (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-10 text-center">
            <span className="grid size-10 place-items-center rounded-full bg-cloud-line text-ink-soft" aria-hidden>
              <IconBranch width={18} height={18} />
            </span>
            <p className="text-sm font-medium text-ink">{t.git.notRepo}</p>
            <p className="max-w-xs text-xs text-ink-mute">{t.git.notRepoHint}</p>
          </div>
        )
      ) : !current ? (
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
        <div ref={column} className="git-review flex min-h-0 flex-1 flex-col">
          <div
            role="listbox"
            aria-label={t.git.changedFiles}
            onKeyDown={(e) => onRadioKey(e, rows.map((r) => r.id), current.id, (id) => show(rows.find((r) => r.id === id)!))}
            className="yume-scroll shrink-0 overflow-y-auto border-b border-cloud-line p-1.5"
            style={{ height: `${split.value * 100}%` }}
          >
            {pendingRows.map((row) => (
              <FileRow
                key={row.id}
                row={row}
                selected={row === current}
                onSelect={() => show(row)}
                onMenu={(e) => openMenu(e, row)}
                picked={committing ? !leftOut.has(row.file.path) : undefined}
                onPick={() => setLeftOut(toggleFile(leftOut, row.file.path))}
              />
            ))}
            {committedRows.length > 0 && (
              <div role="group" aria-label={t.git.inCommits}>
                <p aria-hidden className={cx("flex items-baseline justify-between px-2 pb-1 text-xs font-medium text-ink-mute", files.length > 0 ? "pt-3" : "pt-1")}>
                  {t.git.inCommits}
                  <Counts {...totalsOf(branch!.files)} />
                </p>
                {committedRows.map((row) => (
                  <FileRow key={row.id} row={row} selected={row === current} onSelect={() => show(row)} onMenu={(e) => openMenu(e, row)} />
                ))}
              </div>
            )}
          </div>
          <SplitHandle container={column} split={split} label={t.git.resize} />
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex min-w-0 items-center gap-1 py-1.5 pr-2 pl-4 text-xs">
              <FilePath path={current.file.path} />
              <IconButton label={t.shortcuts.items.prevChange} keys="Shift+F7" onClick={() => step(-1)}>
                <IconChevron width={15} height={15} className="rotate-180" />
              </IconButton>
              <IconButton label={t.shortcuts.items.nextChange} keys="F7" onClick={() => step(1)}>
                <IconChevron width={15} height={15} />
              </IconButton>
              {onDisk(current) && (
                <IconButton label={t.git.showInFiles} onClick={() => showInFiles(current)}>
                  <IconFile width={15} height={15} />
                </IconButton>
              )}
              {here && onDisk(current) && (
                <IconButton label={t.git.openInEditor} onClick={() => openInEditor(current)}>
                  <IconExternal width={15} height={15} />
                </IconButton>
              )}
              {!current.committed && !archived && (
                <IconButton label={t.git.discardFile} onClick={() => askDiscard(current.file)} disabled={busy} danger>
                  <IconTrash width={15} height={15} />
                </IconButton>
              )}
            </div>
            <SelectedDiff threadId={thread.id} row={current} at={status.at} scroller={diff} />
          </div>
        </div>
      )}
    </div>
  );
}

function Counts({ additions, deletions }: { additions: number | null; deletions: number | null }) {
  return (
    <span className="shrink-0 font-mono text-2xs font-normal tabular-nums">
      {(additions ?? 0) > 0 && <span className="text-leaf-ink">+{additions}</span>} {(deletions ?? 0) > 0 && <span className="text-ember-ink">−{deletions}</span>}
    </span>
  );
}

interface FileRowProps {
  row: Row;
  selected: boolean;
  onSelect: () => void;
  onMenu: (e: MouseEvent<HTMLElement>) => void;
  /** Whether the next commit takes it. Undefined when that is not asked. */
  picked?: boolean;
  onPick?: () => void;
}

function FileRow({ row: { id, file }, selected, onSelect, onMenu, picked, onPick }: FileRowProps) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!selected) return;
    const row = button.current!;
    row.scrollIntoView({ block: "nearest" });
    // F7 went to another file: the focus follows, if it was on the list.
    if (row.closest("[role=listbox]")!.contains(document.activeElement)) row.focus();
  }, [selected]);
  const option = (
    <button
      ref={button}
      type="button"
      role="option"
      aria-selected={selected}
      aria-checked={picked}
      tabIndex={selected ? 0 : -1}
      data-radio={id}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key !== " " || picked === undefined) return;
        e.preventDefault();
        onPick?.();
      }}
      onContextMenu={onMenu}
      className={cx("yume-item flex w-full min-w-0 items-center gap-2.5 rounded-chip px-2 py-1.5 text-left text-sm", selected ? "bg-cloud-line" : "hover:bg-cloud-line/60 data-[menu-open]:bg-cloud-line/60")}
    >
      <FileStatus status={file.status} className="size-5" />
      <FilePath path={file.path} />
      <Counts additions={file.additions} deletions={file.deletions} />
    </button>
  );
  if (picked === undefined) return option;
  return (
    <div role="presentation" className="flex items-center gap-1 pl-2">
      {/* For the mouse: from the keyboard, Space on the row does it, and the row says it. */}
      <input type="checkbox" checked={picked} onChange={onPick} tabIndex={-1} aria-hidden className="size-3.5 shrink-0 accent-sky" />
      {option}
    </div>
  );
}

function SelectedDiff({ threadId, row, at, scroller }: { threadId: string; row: Row; at: number; scroller: RefObject<HTMLDivElement | null> }) {
  const t = useT();
  const { id, committed } = row;
  const { path, oldPath } = row.file;
  const [read, setRead] = useState<{ id: string; at: number; result: GitDiff | { error: string } }>();
  const reading = useRef(false);
  useEffect(() => {
    // One read at a time, or the polls and the files gone through would pile up on a slow repository.
    if (reading.current || (read?.id === id && read.at === at)) return;
    reading.current = true;
    void readDiff({ threadId, path, oldPath, committed }).then((result) => {
      reading.current = false;
      setRead({ id, at, result });
    });
  }, [threadId, id, path, oldPath, committed, at, read]);
  // A late answer never shows under another file. The word waits: most diffs come before it is read.
  if (read?.id !== id) return <p role="status" className="px-4 text-sm text-ink-mute [animation:yume-fade_160ms_400ms_both]">{t.common.loading}</p>;
  const { result } = read;
  if ("error" in result) return <ReadError title={t.git.diffFailed} error={result.error} retry={() => setRead(undefined)} />;
  if (result.binary) return <BinaryDiff key={id} diff={result.diff} read={() => call("git.diff", { threadId, path, oldPath, committed, images: true })} className="px-4 text-sm" />;
  return <DiffView key={id} ref={scroller} diff={result.diff} path={path} truncated={result.truncated} className="min-h-0 flex-1 pb-3" />;
}

/** Tops of the hunks in the scroll area of a diff. */
function hunkTops(box: HTMLElement): number[] {
  const origin = box.getBoundingClientRect().top - box.scrollTop;
  return [...box.querySelectorAll('[data-kind="hunk"]')].map((hunk) => hunk.getBoundingClientRect().top - origin);
}

/** Line of the first change in view, in the file as it is now: where lines were removed, the one that follows them. */
function lineOnScreen(box: HTMLElement | null): number | undefined {
  const top = box?.getBoundingClientRect().top ?? 0;
  const lines = [...(box?.querySelectorAll<HTMLTableRowElement>('[data-kind="add"], [data-kind="del"], [data-kind="ctx"]') ?? [])];
  const first = lines.findIndex((r) => r.dataset.kind !== "ctx" && r.getBoundingClientRect().bottom > top);
  const row = lines.find((r, i) => i >= first && r.dataset.kind !== "del") ?? lines.findLast((r) => r.dataset.kind !== "del");
  return row && Number(row.cells[0]!.textContent);
}

async function readDiff(file: { threadId: string; path: string; oldPath?: string; committed: boolean }): Promise<GitDiff | { error: string }> {
  try {
    return await call("git.diff", file);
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

function IconButton({ label, keys, onClick, disabled, danger, children }: { label: string; keys?: string; onClick: () => void; disabled?: boolean; danger?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={keys ? `${label} (${kbd(keys)})` : label}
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
