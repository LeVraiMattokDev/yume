import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { cx } from "@yume/ui";
import type { GitDiff, GitFileChange, GitStatus } from "@yume/protocol";
import { getT, useT } from "../i18n/index.ts";
import { totalsOf } from "../lib/compare.ts";
import { copyText } from "../lib/clipboard.ts";
import { stepHunk, type DiffLine } from "../lib/diff.ts";
import { followSelection } from "../lib/follow-selection.ts";
import { hasMod, kbd } from "../lib/kbd.ts";
import { diffLines, type ReviewPlace } from "../lib/review.ts";
import { reviewPatch, type PatchSource } from "../lib/review-patch.ts";
import { call, showDiff, showFile, showNotice, useApp, useHere } from "../state/store.ts";
import { BinaryDiff } from "./BinaryDiff.tsx";
import { menuPoint, openContextMenu, type MenuEntry } from "./ContextMenu.tsx";
import { DiffView } from "./DiffView.tsx";
import { FilePath } from "./FilePath.tsx";
import { FileStatus } from "./FileStatus.tsx";
import { FindInCode } from "./FindInCode.tsx";
import { IconChevron, IconCopy, IconExternal, IconFile, IconTrash } from "./icons.tsx";
import { modalOpen } from "./Modal.tsx";
import { ReviewButton, reviewSelection, useReview } from "./ReviewNote.tsx";
import { onRadioKey } from "./Segmented.tsx";
import { SplitHandle, useSplit } from "./Splitter.tsx";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A line of the list. A file changed again since its commit has two. */
interface Row {
  id: string;
  file: GitFileChange;
  committed: boolean;
}

const rowsOf = (files: GitFileChange[], committed: boolean): Row[] => files.map((file) => ({ id: `${committed}:${file.path}`, file, committed }));

interface WorkingTree {
  status: GitStatus;
  loadingBranch: boolean;
  head?: string;
  baseHead?: string;
  busy: boolean;
  onDiscard?: (file: GitFileChange) => void;
  picking?: { leftOut: ReadonlySet<string>; toggle: (path: string) => void };
  onError: (message: string) => void;
}

type ReviewProps = {
  threadId: string;
  committedFiles: GitFileChange[];
} & ({ working: WorkingTree; commit?: never } | { commit: string; working?: never });

/** Historical changes share the previews, but have no working tree or editing actions. */
export function GitReview({ threadId, committedFiles, working, commit }: ReviewProps) {
  const t = useT();
  const live = useApp((s) => s.diffFile[threadId]);
  const [picked, setPicked] = useState<string>();
  const shown = working ? live : { path: picked, committed: true };
  const here = useHere();
  const { status, busy, onDiscard, picking, onError = showNotice } = working ?? {};
  const files = status?.files ?? [];
  const column = useRef<HTMLDivElement>(null);
  const diff = useRef<HTMLDivElement>(null);
  const contents = useRef<HTMLDivElement>(null);
  const [share, setShare] = useState(0.38);
  const split = useSplit("yume.gitSplit", share);
  // When the list is short, give unused space to the diff until the user sets a custom split.
  useLayoutEffect(() => {
    const pane = column.current;
    const list = contents.current;
    if (!pane || !list) return;
    const measure = () => {
      if (pane.clientHeight) setShare(Math.min(0.38, (list.offsetHeight + 1) / pane.clientHeight));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    observer.observe(list);
    return () => observer.disconnect();
  }, [files.length, committedFiles.length]);

  const pendingRows = rowsOf(files, false);
  const committedRows = rowsOf(committedFiles, true);
  const rows = [...pendingRows, ...committedRows];
  // Once committed, the file on screen stays there.
  const same = rows.filter((r) => r.file.path === shown?.path);
  const current = same.find((r) => r.committed === shown!.committed) ?? same[0] ?? rows[0];
  const preview = useSelectedDiff(threadId, current, commit, working);
  const show = (row: Row) => working ? showDiff(threadId, row.file.path, row.committed) : setPicked(row.file.path);
  /** Path of a file in the thread's folder and, for the one on screen, the line of the change in front. */
  const placeOf = (row: Row) => ({ path: row.file.path.slice(status?.prefix?.length ?? 0), line: row === current ? lineOnScreen(diff.current) : undefined });
  const onDisk = (row: Row) => working && row.file.status !== "deleted" && !status?.missing;
  const showInFiles = (row: Row) => {
    const { path, line } = placeOf(row);
    showFile(threadId, path, line);
  };
  const openInEditor = (row: Row) => void call("files.open", { threadId, ...placeOf(row) }).catch((e) => onError(errorText(e)));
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

  const openMenu = (e: MouseEvent<HTMLElement>, row: Row) => {
    e.preventDefault();
    const entries: MenuEntry[] = [{ id: "copy", label: t.files.copyPath, icon: <IconCopy width={16} height={16} />, onSelect: () => void copyText(placeOf(row).path).catch((e) => onError(errorText(e))) }];
    if (onDisk(row)) {
      if (here) entries.unshift({ id: "editor", label: t.git.openInEditor, icon: <IconExternal width={16} height={16} />, onSelect: () => openInEditor(row) });
      entries.unshift({ id: "files", label: t.git.showInFiles, icon: <IconFile width={16} height={16} />, onSelect: () => showInFiles(row) });
    }
    if (!row.committed && onDiscard)
      entries.push(
        { id: "sep", separator: true },
        { id: "discard", label: t.git.discardFile, icon: <IconTrash width={16} height={16} />, danger: true, disabled: busy, onSelect: () => onDiscard(row.file) },
      );
    openContextMenu(menuPoint(e), row.file.path, entries, e.currentTarget);
  };

  if (!current) return null;
  const target: ReviewPlace = {
    path: current.file.path, oldPath: current.file.oldPath, commit, committed: current.committed,
    beforeCommit: preview.result && "beforeCommit" in preview.result ? preview.result.beforeCommit : undefined,
  };
  return (
    <div ref={column} data-code-scope tabIndex={-1} className="git-review flex min-h-0 flex-1 flex-col">
      <div
        role="listbox"
        aria-label={t.git.changedFiles}
        aria-busy={working?.loadingBranch}
        onKeyDown={(e) => onRadioKey(e, rows.map((r) => r.id), current.id, (id) => show(rows.find((r) => r.id === id)!))}
        className="yume-scroll shrink-0 overflow-y-auto border-b border-cloud-line"
        style={{ height: `${split.value * 100}%` }}
      >
        <div ref={contents} className="p-1.5">
          {pendingRows.map((row) => (
            <FileRow
              key={row.id}
              row={row}
              selected={row === current}
              onSelect={() => show(row)}
              onMenu={(e) => openMenu(e, row)}
              picked={picking ? !picking.leftOut.has(row.file.path) : undefined}
              onPick={() => picking?.toggle(row.file.path)}
            />
          ))}
          {committedRows.length > 0 && (
            <div role="group" aria-label={t.git.inCommits}>
              <p aria-hidden className={cx("flex items-baseline justify-between px-2 pb-1 text-xs font-medium text-ink-mute", files.length > 0 ? "pt-3" : "pt-1")}>
                {t.git.inCommits}
                <Counts {...totalsOf(committedFiles)} />
              </p>
              {committedRows.map((row) => (
                <FileRow key={row.id} row={row} selected={row === current} onSelect={() => show(row)} onMenu={(e) => openMenu(e, row)} />
              ))}
            </div>
          )}
        </div>
      </div>
      <SplitHandle container={column} split={split} label={t.git.resize} />
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex min-w-0 items-center gap-1 py-1.5 pr-2 pl-4 text-xs">
          <FilePath path={current.file.path} />
          <ReviewButton target={() => ({ ...target, lines: reviewSelection(diff.current) })} />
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
          {!current.committed && onDiscard && (
            <IconButton label={t.git.discardFile} onClick={() => onDiscard(current.file)} disabled={busy} danger>
              <IconTrash width={15} height={15} />
            </IconButton>
          )}
        </div>
        <SelectedDiff threadId={threadId} target={target} preview={preview} scroller={diff} />
      </div>
    </div>
  );
}

export function Counts({ additions, deletions }: { additions: number | null; deletions: number | null }) {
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
    const list = row.closest<HTMLElement>("[role=listbox]")!;
    // F7 went to another file: the focus follows, if it was on the list.
    if (list.contains(document.activeElement)) row.focus({ preventScroll: true });
    return followSelection(list, row);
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

type PatchResult = GitDiff | { error: string };

function useSelectedDiff(threadId: string, row?: Row, commit?: string, working?: WorkingTree) {
  const computerId = useApp((s) => s.computerId);
  const connection = useApp((s) => s.connection);
  const patch = row && reviewPatch(threadId, row.file, row.committed, commit, working);
  // Returning to a file after leaving it starts another request, even with identical paths.
  const source = useMemo(() => patch?.source, [computerId, connection, patch?.key]);
  const poll = patch?.poll;
  const [read, setRead] = useState<{ source: PatchSource; poll: number; result: PatchResult }>();
  const reading = useRef(false);
  useEffect(() => {
    // Keep at most one read in flight. Its completion wakes the latest selection.
    if (!source || poll === undefined || reading.current || (read?.source === source && read.poll === poll)) return;
    reading.current = true;
    void readDiff(source).then((result) => {
      reading.current = false;
      setRead({ source, poll, result });
    });
  }, [source, poll, read]);
  return { result: read && read.source === source ? read.result : undefined, retry: () => setRead(undefined) };
}

function SelectedDiff({ threadId, target, preview, scroller }: {
  threadId: string;
  target: ReviewPlace;
  preview: ReturnType<typeof useSelectedDiff>;
  scroller: RefObject<HTMLDivElement | null>;
}) {
  const t = useT();
  const open = useReview();
  const { path, oldPath, committed, commit, beforeCommit } = target;
  const onReview = useCallback((rows: DiffLine[]) => {
    open?.({ path, oldPath, commit, committed, beforeCommit, lines: diffLines(rows) });
  }, [open, path, oldPath, commit, committed, beforeCommit]);
  const { result } = preview;
  if (!result) return <p role="status" className="px-4 text-sm text-ink-mute [animation:yume-fade_160ms_400ms_both]">{t.common.loading}</p>;
  if ("error" in result) return <ReadError title={t.git.diffFailed} error={result.error} retry={preview.retry} />;
  if (result.binary) return (
    <BinaryDiff diff={result.diff} className="px-4 text-sm" read={() => commit
      ? call("git.commitDiff", { threadId, path, oldPath, commit, images: true })
      : call("git.diff", { threadId, path, oldPath, committed, images: true })} />
  );
  return (
    <>
      <FindInCode view={scroller} kind="diff" />
      <DiffView ref={scroller} diff={result.diff} path={path} truncated={result.truncated} className="min-h-0 flex-1 pb-3"
        onReview={open ? onReview : undefined}
      />
    </>
  );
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

async function readDiff({ threadId, path, oldPath, committed, commit }: PatchSource): Promise<PatchResult> {
  try {
    const diff = commit
      ? await call("git.commitDiff", { threadId, path, oldPath, commit })
      : await call("git.diff", { threadId, path, oldPath, committed });
    return diff.path === path ? diff : { error: getT().connection.daemonError };
  } catch (error) {
    return { error: errorText(error) };
  }
}

export function ReadError({ title, error, retry }: { title: string; error: string; retry: () => void }) {
  const t = useT();
  return (
    <div className="flex items-start gap-2 px-4 py-2 text-xs">
      <p role="alert" className="min-w-0 flex-1 text-ember-ink [overflow-wrap:anywhere]">{title}{t.common.colon}{error}</p>
      <ActionButton onClick={retry}>{t.common.retry}</ActionButton>
    </div>
  );
}

export function IconButton({ label, keys, onClick, disabled, danger, children }: { label: string; keys?: string; onClick: () => void; disabled?: boolean; danger?: boolean; children: ReactNode }) {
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

export function ActionButton({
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
