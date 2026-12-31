import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { cx } from "@yume/ui";
import type { FileEntry, FilePreview, GitFileChange, Thread } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { copyText } from "../lib/clipboard.ts";
import { changesIn, type Folder, flatten, inert, treeStep } from "../lib/file-tree.ts";
import { followSelection } from "../lib/follow-selection.ts";
import { basename } from "../lib/format.ts";
import { kbd } from "../lib/kbd.ts";
import { revealLabel } from "../lib/open-in.ts";
import { formatBytes } from "../lib/paths.ts";
import { reviewStep, sourceLines, type ReviewCursor } from "../lib/review.ts";
import { useHighlighter } from "../lib/use-highlighter.ts";
import { attempt, call, onDaemonEvent, openTool, set, showDiff, useApp, useHere } from "../state/store.ts";
import { menuPoint, openContextMenu } from "./ContextMenu.tsx";
import { openFilePalette } from "./CommandPalette.tsx";
import { FilePath } from "./FilePath.tsx";
import { FileStatus } from "./FileStatus.tsx";
import { FindInCode } from "./FindInCode.tsx";
import { IconChevron, IconClose, IconCopy, IconDiff, IconExplorer, IconExternal, IconFile, IconFolder, IconRefresh, IconSearch } from "./icons.tsx";
import { ReviewButton, reviewSelection, useReview } from "./ReviewNote.tsx";
import { SplitHandle, useSplit } from "./Splitter.tsx";

/**
 * Files of the thread's folder (its worktree when it has one): a lazy tree and a preview.
 * The daemon refuses any path outside the folder; links that lead out are shown, never opened.
 */
export function FilesTool({ thread, active = true }: { thread: Thread; active?: boolean }) {
  const t = useT();
  const [folders, setFolders] = useState<Map<string, Folder>>(() => new Map());
  const [open, setOpen] = useState<Set<string>>(() => new Set([""]));
  const [selected, setSelected] = useState<Place | null>(null);
  const [reached, setReached] = useState<string>();
  const connected = useApp((s) => s.connection.state === "open");
  const here = useHere();
  const reveal = revealLabel(useApp((s) => s.daemon?.platform), t);
  const openRef = useRef(open);
  openRef.current = open;
  const activeRef = useRef(active);
  activeRef.current = active;
  const dirtyRef = useRef(false);
  const reads = useRef(new Map<string, symbol>());
  const [version, setVersion] = useState(0);
  const column = useRef<HTMLDivElement>(null);
  const split = useSplit("yume.filesSplit", 0.4);

  const load = useCallback(
    async (path: string, quiet = false) => {
      // Refresh, a file link and git.changed may all list the same folder.
      const request = Symbol();
      reads.current.set(path, request);
      if (!quiet) setFolders((m) => new Map(m).set(path, "loading"));
      let folder: Folder;
      try {
        const listing = await call("files.list", { threadId: thread.id, path });
        folder = { entries: listing.entries, truncated: listing.truncated };
      } catch (err) {
        folder = { error: err instanceof Error ? err.message : String(err) };
      }
      if (reads.current.get(path) !== request) return;
      reads.current.delete(path);
      setFolders((m) => new Map(m).set(path, folder));
    },
    [thread.id],
  );

  // Every open folder and the preview, quietly after an edit, reconnect or manual refresh.
  const reloadOpen = useCallback(() => {
    for (const path of openRef.current) void load(path, true);
    setVersion((v) => v + 1);
  }, [load]);

  // On open, and when a lost connection is back: nobody told what changed meanwhile.
  useEffect(() => {
    if (!connected) {
      reads.current.clear();
      return;
    }
    if (activeRef.current) reloadOpen();
    else dirtyRef.current = true;
  }, [connected, reloadOpen]);

  // Refresh queued changes once the Files tab becomes visible again.
  useEffect(() => {
    if (active && dirtyRef.current) {
      dirtyRef.current = false;
      reloadOpen();
    }
  }, [active, reloadOpen]);

  // Agents edit files while the tree is open: refresh once their tool finishes.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = onDaemonEvent((e) => {
      if (e.type !== "git.changed" || e.threadId !== thread.id) return;
      if (!activeRef.current) {
        dirtyRef.current = true;
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        if (!activeRef.current) {
          dirtyRef.current = true;
          return;
        }
        reloadOpen();
      }, 400);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [thread.id, reloadOpen]);

  const toggle = (path: string) => {
    if (!open.has(path) && !reads.current.has(path)) void load(path, folders.has(path));
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  // A link in a reply, or a file of Changes: its folders open and its content shows.
  const asked = useApp((s) => (s.fileToShow?.threadId === thread.id ? s.fileToShow : null));
  useEffect(() => {
    if (!asked) return;
    const names = asked.path.split("/").slice(0, -1);
    const parents = names.map((_, i) => names.slice(0, i + 1).join("/"));
    setOpen((s) => new Set([...s, ...parents]));
    for (const path of parents) void load(path, true);
    setSelected(asked);
    setReached(asked.path);
    set({ fileToShow: null });
  }, [asked, load]);

  const rows = useMemo(() => flatten(folders, open), [folders, open]);
  const root = folders.get("");

  const files = useApp((s) => s.git[thread.id]?.files);
  const prefix = useApp((s) => s.git[thread.id]?.prefix ?? "");
  const { changed, leading } = useMemo(() => changesIn(files ?? [], prefix), [files, prefix]);
  const showChange = (path: string) => {
    showDiff(thread.id, prefix + path, false);
    openTool("git", false);
  };

  // One stop for the Tab key, on the row last reached. The arrows go from row to row.
  const tree = useRef<HTMLDivElement>(null);
  const entries = useMemo(() => rows.filter((row) => row.kind === "entry"), [rows]);
  const selectedIndex = selected && entries.findIndex((row) => row.entry.path === selected.path);
  useEffect(() => {
    const view = tree.current;
    const row = view?.querySelector<HTMLElement>('[role="treeitem"][aria-selected="true"]');
    if (view && row) return followSelection(view, row);
  }, [selected, selectedIndex]);
  const stop = [reached, selected?.path].find((path) => entries.some((row) => row.entry.path === path)) ?? entries[0]?.entry.path;
  const onKeyDown = (e: KeyboardEvent) => {
    const items = [...tree.current!.querySelectorAll<HTMLElement>("[role=treeitem]")];
    const i = items.indexOf(e.target as HTMLElement);
    const step = treeStep(e.key, entries, i, open);
    if (step === null) return;
    e.preventDefault();
    if (step === "toggle") toggle(entries[i]!.entry.path);
    else items[step]!.focus();
  };

  const openMenu = (e: MouseEvent<HTMLElement>, { path, kind }: FileEntry) => {
    e.preventDefault();
    const copy = { id: "copy", label: t.files.copyPath, icon: <IconCopy width={16} height={16} />, onSelect: () => void copyText(path) };
    const edit = { id: "editor", label: t.git.openInEditor, icon: <IconExternal width={16} height={16} />, onSelect: () => attempt(call("files.open", { threadId: thread.id, path })) };
    const change = { id: "change", label: t.files.showInChanges, icon: <IconDiff width={16} height={16} />, onSelect: () => showChange(path) };
    openContextMenu(menuPoint(e), path, [...(changed.has(path) ? [change] : []), ...(here && kind === "file" ? [edit] : []), copy], e.currentTarget);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex min-w-0 items-center gap-2 border-b border-cloud-line px-4 py-2.5">
        <IconFolder width={15} height={15} className="shrink-0 text-ink-mute" />
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink-soft" title={thread.cwd}>
          {basename(thread.cwd)}
        </span>
        <button
          type="button"
          data-quick-open=""
          onClick={openFilePalette}
          className="shrink-0 rounded-icon p-1 text-ink-mute hover:bg-cloud-line hover:text-ink"
          aria-label={t.shortcuts.items.quickOpen}
          title={`${t.shortcuts.items.quickOpen} (${kbd("Mod+P")})`}
        >
          <IconSearch width={16} height={16} />
        </button>
        {here && (
          <button
            type="button"
            onClick={() => attempt(call("files.reveal", { threadId: thread.id }))}
            className="shrink-0 rounded-icon p-1 text-ink-mute hover:bg-cloud-line hover:text-ink"
            aria-label={reveal}
            title={reveal}
          >
            <IconExplorer width={16} height={16} />
          </button>
        )}
        <button
          type="button"
          data-refresh-files=""
          onClick={reloadOpen}
          className="shrink-0 rounded-icon p-1 text-ink-mute hover:bg-cloud-line hover:text-ink"
          aria-label={t.common.refresh}
          title={t.common.refresh}
        >
          <IconRefresh width={16} height={16} />
        </button>
      </header>

      <div ref={column} data-code-scope tabIndex={-1} className="flex min-h-0 flex-1 flex-col">
      <div
        ref={tree}
        role="tree"
        aria-label={t.tools.files}
        onKeyDown={onKeyDown}
        className={cx("yume-scroll overflow-y-auto p-1.5", selected ? "shrink-0 border-b border-cloud-line" : "min-h-0 flex-1")}
        style={selected ? { height: `${split.value * 100}%` } : undefined}
      >
        {root === "loading" || root === undefined ? (
          <p className="px-2.5 py-2 text-sm text-ink-mute">{t.common.loading}</p>
        ) : "error" in root ? (
          <p className="px-2.5 py-2 text-sm text-ember-ink">{root.error}</p>
        ) : root.entries.length === 0 ? (
          <div className="flex min-h-full flex-col items-center justify-center gap-2 px-6 py-10 text-center">
            <span className="grid size-10 place-items-center rounded-full bg-sky/10 text-sky-ink" aria-hidden>
              <IconFolder width={18} height={18} />
            </span>
            <p className="text-sm font-medium text-ink">{t.files.empty}</p>
            <p className="max-w-xs text-xs text-ink-mute">{t.files.emptyHint}</p>
          </div>
        ) : (
          rows.map((row) =>
            row.kind === "note" ? (
              <p key={row.key} className="py-1 text-xs text-ink-mute" style={{ paddingLeft: indent(row.depth) + 22 }}>
                {row.text === "loading" ? t.common.loading : row.text === "more" ? t.files.more : row.text === "deep" ? t.files.tooDeep : row.text}
              </p>
            ) : (
              <TreeRow
                key={`${row.depth}:${row.entry.path}`}
                entry={row.entry}
                depth={row.depth}
                open={open.has(row.entry.path)}
                selected={selected?.path === row.entry.path}
                status={changed.get(row.entry.path)}
                leads={leading.has(row.entry.path)}
                tabStop={row.entry.path === stop}
                onFocus={() => setReached(row.entry.path)}
                onToggle={() => toggle(row.entry.path)}
                onSelect={() => setSelected({ path: row.entry.path })}
                onMenu={(e) => openMenu(e, row.entry)}
              />
            ),
          )
        )}
      </div>

      {selected && <SplitHandle container={column} split={split} label={t.files.resize} />}
      {selected && (
        <Preview
          key={JSON.stringify([thread.id, selected.path])}
          threadId={thread.id}
          version={version}
          place={selected}
          onShowChange={changed.has(selected.path) ? () => showChange(selected.path) : undefined}
          onClose={() => setSelected(null)}
        />
      )}
      </div>
    </div>
  );
}

/** A file, and the line to show in it. */
interface Place {
  path: string;
  line?: number;
}

const indent = (depth: number) => 8 + depth * 14;

function TreeRow({
  entry,
  depth,
  open,
  selected,
  status,
  leads,
  tabStop,
  onFocus,
  onToggle,
  onSelect,
  onMenu,
}: {
  entry: FileEntry;
  depth: number;
  open: boolean;
  selected: boolean;
  status?: GitFileChange["status"];
  /** A folder with changes further down. */
  leads: boolean;
  tabStop: boolean;
  onFocus: () => void;
  onToggle: () => void;
  onSelect: () => void;
  onMenu: (e: MouseEvent<HTMLElement>) => void;
}) {
  const t = useT();
  const dir = entry.kind === "dir";
  const off = inert(entry);
  const why = entry.kind === "outside" ? t.files.outside : entry.kind === "loop" ? t.files.loop : entry.kind === "special" ? t.files.special : null;
  return (
    <button
      type="button"
      role="treeitem"
      tabIndex={tabStop ? 0 : -1}
      aria-level={depth + 1}
      aria-expanded={dir ? open : undefined}
      aria-selected={selected}
      aria-disabled={off || undefined}
      onFocus={onFocus}
      onClick={off ? undefined : dir ? onToggle : onSelect}
      onContextMenu={onMenu}
      title={why ? `${entry.path}${t.common.colon}${why}` : entry.path}
      style={{ paddingLeft: indent(depth) }}
      className={cx(
        "flex w-full items-center gap-1.5 rounded-chip py-1 pr-2 text-left text-sm",
        selected ? "bg-sky/12 text-ink" : "text-ink-soft hover:bg-cloud-line/70 hover:text-ink data-[menu-open]:bg-cloud-line/70",
        off && "cursor-default opacity-50 hover:bg-transparent",
      )}
    >
      <span className="grid size-4 shrink-0 place-items-center text-ink-mute">
        {dir && <IconChevron width={14} height={14} className={cx("transition-transform duration-150", !open && "-rotate-90")} />}
      </span>
      {dir || entry.kind === "loop" ? (
        <IconFolder width={16} height={16} className="shrink-0 text-sky-ink/80" />
      ) : status ? (
        <FileStatus status={status} className="size-4" />
      ) : (
        <IconFile width={16} height={16} className="shrink-0 text-ink-mute" />
      )}
      <span className="min-w-0 flex-1 truncate">{entry.name}</span>
      {leads && !open && (
        <span className="mr-1 size-1.5 shrink-0 rounded-full bg-sky">
          <span className="sr-only">{t.tools.changes}</span>
        </span>
      )}
      {entry.kind === "file" && entry.size !== undefined && <span className="shrink-0 text-2xs text-ink-mute">{formatBytes(entry.size)}</span>}
    </button>
  );
}

function Preview({ threadId, place, version, onShowChange, onClose }: { threadId: string; place: Place; version: number; onShowChange?: () => void; onClose: () => void }) {
  const t = useT();
  const { path, line } = place;
  const here = useHere();
  const [preview, setPreview] = useState<FilePreview | { error: string } | null>(null);
  const source = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    call("files.read", { threadId, path })
      .then((p) => !cancelled && setPreview(p))
      .catch((err: unknown) => !cancelled && setPreview({ error: err instanceof Error ? err.message : String(err) }));
    return () => {
      cancelled = true;
    };
  }, [threadId, path, version]);

  const text = preview && !("error" in preview) && preview.kind === "text" ? preview.content : undefined;
  const highlighter = useHighlighter(Boolean(text));
  const html = useMemo(() => text ? highlighter?.highlight(path, text) ?? null : null, [highlighter, path, text]);

  return (
    <section className="flex min-h-0 flex-1 flex-col" aria-label={path}>
      <div className="flex min-w-0 items-center gap-2 px-4 pt-2.5 pb-1.5">
        <FilePath path={path} className="text-xs" />
        {text !== undefined && <ReviewButton target={() => ({ path, lines: selectedLines(source.current, text) })} />}
        {preview && !("error" in preview) && <span className="shrink-0 text-2xs text-ink-mute">{formatBytes(preview.size)}</span>}
        {onShowChange && (
          <button
            type="button"
            onClick={onShowChange}
            className="shrink-0 rounded-icon p-1 text-ink-mute hover:bg-cloud-line hover:text-ink"
            aria-label={t.files.showInChanges}
            title={t.files.showInChanges}
          >
            <IconDiff width={15} height={15} />
          </button>
        )}
        {here && (
          <button
            type="button"
            onClick={() => attempt(call("files.open", { threadId, path, line }))}
            className="shrink-0 rounded-icon p-1 text-ink-mute hover:bg-cloud-line hover:text-ink"
            aria-label={t.git.openInEditor}
            title={t.git.openInEditor}
          >
            <IconExternal width={15} height={15} />
          </button>
        )}
        <button
          type="button"
          onClick={() => void copyText(path)}
          className="shrink-0 rounded-icon p-1 text-ink-mute hover:bg-cloud-line hover:text-ink"
          aria-label={t.files.copyPath}
          title={t.files.copyPath}
        >
          <IconCopy width={15} height={15} />
        </button>
        <button
          type="button"
          onClick={onClose}
          className="shrink-0 rounded-icon p-1 text-ink-mute hover:bg-cloud-line hover:text-ink"
          aria-label={t.files.closePreview}
          title={t.files.closePreview}
        >
          <IconClose width={15} height={15} />
        </button>
      </div>
      {text !== undefined && <FindInCode view={scroller} kind="file" />}
      <div ref={source} className="min-h-0 flex-1 px-3 pb-3">
        {!preview ? (
          <p className="px-1 text-sm text-ink-mute">{t.common.loading}</p>
        ) : "error" in preview ? (
          <Notice>{preview.error}</Notice>
        ) : preview.kind === "binary" ? (
          <Notice>{t.files.binary}</Notice>
        ) : preview.kind === "large" ? (
          <Notice>{t.files.large(formatBytes(preview.size))}</Notice>
        ) : preview.kind === "image" ? (
          <div className="yume-checker grid h-full place-items-center overflow-auto rounded-control p-3">
            <img src={preview.dataUrl} alt={path} className="max-h-full max-w-full object-contain" />
          </div>
        ) : (
          <Code text={preview.content ?? ""} html={html} truncated={preview.truncated ? t.files.truncated : null} place={place} scroller={scroller} />
        )}
      </div>
    </section>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return <p className="rounded-control bg-cloud-warm px-4 py-3 text-sm text-ink-soft ring-1 ring-cloud-line">{children}</p>;
}

/** A text selection takes precedence over the line opened from search or reached with the keyboard. */
function selectedLines(box: HTMLElement | null, text: string) {
  const selected = reviewSelection(box);
  if (selected) return selected;
  const lit = box?.querySelector<HTMLElement>("[data-file-line]");
  if (lit) return sourceLines(text, Number(lit.dataset.fileLine), Number(lit.dataset.anchor));
}

/** Code on a piece of night sky, with line numbers. It scrolls to the line of `place`, which stays lit. */
export function Code({ text, html, truncated = null, place, scroller }: {
  text: string;
  html: string | null;
  truncated?: string | null;
  place?: Place;
  scroller?: React.RefObject<HTMLDivElement | null>;
}) {
  const t = useT();
  const review = useReview();
  const { count, numbers } = useMemo(() => {
    const n = Math.max(1, text.split("\n").length - (text.endsWith("\n") ? 1 : 0));
    return { count: n, numbers: Array.from({ length: n }, (_, i) => i + 1).join("\n") };
  }, [text]);
  const local = useRef<HTMLDivElement>(null);
  const box = scroller ?? local;
  const lit = useRef<HTMLSpanElement>(null);
  const [selection, select] = useState<{ place: Place; cursor: ReviewCursor }>();
  const initial = Math.max(1, Math.min(place?.line ?? 1, count)) - 1;
  const chosen = selection && selection.place === place && Math.max(selection.cursor.anchor, selection.cursor.head) < count ? selection.cursor : null;
  const cursor = chosen ?? { head: initial, anchor: initial };
  const first = Math.min(cursor.anchor, cursor.head) + 1;
  const last = Math.max(cursor.anchor, cursor.head) + 1;
  const top = (index: number) => `calc(0.75rem + ${index * 1.65}em)`;
  const move = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!place || e.altKey || e.ctrlKey || e.metaKey) return;
    const next = reviewStep(e.key, cursor, count, e.shiftKey);
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    select({ place, cursor: next });
  };
  // One keyboard stop for the whole file, regardless of how many lines it contains.
  const comment = (e: MouseEvent<HTMLButtonElement>) => {
    if (!place || !review) return;
    if (!e.detail) return review({ path: place.path, lines: sourceLines(text, first, last) });
    const el = e.currentTarget;
    const style = getComputedStyle(el);
    const y = e.clientY - el.getBoundingClientRect().top - parseFloat(style.paddingTop);
    const index = Math.floor(y / parseFloat(style.lineHeight));
    if (index < 0 || index >= count) return;
    select({ place, cursor: { anchor: index, head: index } });
    review({ path: place.path, lines: sourceLines(text, index + 1) });
  };
  useLayoutEffect(() => {
    if (box.current && lit.current) return followSelection(box.current, lit.current, chosen ? "nearest" : "line");
  }, [place, chosen, count, box]);
  const gutter = "sticky left-0 shrink-0 bg-night py-3 pr-3 pl-4 text-right whitespace-pre text-night-mute/60 select-none";
  return (
    <div ref={box} className="yume-scroll-sky h-full overflow-auto rounded-control bg-night shadow-[var(--shadow-ink-sm)]">
      <div className="relative flex min-w-max font-mono text-[0.8125rem] leading-[1.65]">
        {review && place ? (
          <button
            type="button" data-review-gutter title={t.git.lineKeys}
            aria-label={`${t.git.comment}, ${first === last ? t.git.line(first) : t.git.lines(first, last)}`}
            aria-description={t.git.lineKeys}
            onKeyDown={move}
            onClick={comment}
            onFocus={(e) => { if (e.currentTarget.matches(":focus-visible")) select({ place, cursor }); }}
            className={cx(gutter, "cursor-pointer hover:text-night-ink focus-visible:text-glow focus-visible:outline-offset-[-2px]")}
          >
            <span aria-hidden>{numbers}</span>
          </button>
        ) : <pre className={gutter} aria-hidden>{numbers}</pre>}
        {html !== null ? (
          <pre data-review-source className="yume-code py-3 pr-5 text-night-ink" dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <pre data-review-source className="py-3 pr-5 text-night-ink">{text}</pre>
        )}
        {first !== last && (
          <span aria-hidden className="pointer-events-none absolute inset-x-0 bg-glow/10"
            style={{ top: top(first - 1), height: `${(last - first + 1) * 1.65}em` }} />
        )}
        {(chosen || place?.line) && (
          <span
            ref={lit}
            data-file-line={cursor.head + 1}
            data-anchor={cursor.anchor + 1}
            aria-hidden
            className="pointer-events-none absolute inset-x-0 h-[1.65em] bg-glow/15"
            style={{ top: top(cursor.head) }}
          />
        )}
      </div>
      {truncated && <p className="sticky left-0 px-4 pb-3 text-xs text-night-mute">{truncated}</p>}
    </div>
  );
}
