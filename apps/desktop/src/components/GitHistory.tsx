import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { GitLogEntry } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { copyText } from "../lib/clipboard.ts";
import { formatMoment, relativeTime } from "../lib/format.ts";
import { findCommits } from "../lib/git-history.ts";
import { isComposing } from "../lib/shortcuts.ts";
import { attempt, call, getState, set } from "../state/store.ts";
import { GitReview, IconButton, ReadError } from "./GitReview.tsx";
import { IconBack, IconCheck, IconCopy, IconRefresh, IconSearch } from "./icons.tsx";

/** Read on demand. A late answer from a previous view cannot replace the one on screen. */
function useHistoryRead<T>(load: () => Promise<T>) {
  const [version, setVersion] = useState(0);
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let current = true;
    setError(undefined);
    setData(undefined);
    load().then(
      (value) => current && setData(value),
      (e) => current && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => { current = false; };
  }, [load, version]);
  return { data, error, refresh: () => setVersion((v) => v + 1) };
}

function CommitDetails({ threadId, entry, onBack }: { threadId: string; entry: GitLogEntry; onBack: () => void }) {
  const t = useT();
  const back = useRef<HTMLButtonElement>(null);
  const { hash, author, subject, timestamp } = entry;
  const { data: files, error, refresh } = useHistoryRead(useCallback(() => call("git.commitFiles", { threadId, commit: hash }), [threadId, hash]));
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);
  useLayoutEffect(() => back.current?.focus({ preventScroll: true }), []);
  return (
    <>
      <header className="shrink-0 border-b border-cloud-line px-3 py-2">
        <div className="flex items-center gap-2 text-xs">
          <button ref={back} type="button" onClick={onBack} className="yume-item flex h-7 items-center gap-1 rounded-chip pr-1.5 text-ink-soft hover:bg-cloud-line">
            <IconBack width={16} height={16} />{t.git.history}
          </button>
          <button
            type="button"
            aria-label={copied ? t.common.copied : t.git.copyHash}
            title={hash}
            onClick={() => attempt(copyText(hash).then(() => setCopied(true)))}
            className="yume-item ml-auto flex h-7 shrink-0 items-center gap-1.5 rounded-chip bg-sky/8 px-2 font-mono text-sky-ink hover:bg-sky/15"
          >
            {hash.slice(0, 8)}
            {copied ? <IconCheck width={14} height={14} /> : <IconCopy width={14} height={14} />}
          </button>
        </div>
        <p title={subject} className="mt-1 line-clamp-2 text-sm font-medium text-ink [overflow-wrap:anywhere]">{subject || hash.slice(0, 8)}</p>
        <p title={formatMoment(timestamp)} className="mt-1 truncate text-xs text-ink-mute">{author} · {formatMoment(timestamp)}</p>
      </header>
      {error ? <ReadError title={t.git.historyFailed} error={error} retry={refresh} /> : files?.length ? (
        <GitReview threadId={threadId} commit={hash} committedFiles={files} />
      ) : (
        <p role="status" className="p-4 text-sm text-ink-mute">{files ? t.git.noChanges : t.common.loading}</p>
      )}
    </>
  );
}

/** Browse a snapshot of the latest commits. Returning from a diff keeps the search and position. */
export function GitHistory({ threadId, onClose }: { threadId: string; onClose: () => void }) {
  const t = useT();
  const { data, error, refresh } = useHistoryRead(useCallback(() => call("git.log", { threadId }), [threadId]));
  const [query, setQuery] = useState("");
  const [selected, select] = useState(() => getState().gitHistoryCommit ?? undefined);
  useEffect(() => set({ gitHistoryCommit: null }), []);
  const matches = useMemo(() => findCommits(data ?? [], query), [data, query]);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const returnTo = useRef<{ index: number; top: number }>(null);
  const open = (index: number) => {
    if (!matches[index]) return;
    returnTo.current = { index, top: list.current?.scrollTop ?? 0 };
    select(matches[index]);
  };
  useLayoutEffect(() => {
    if (selected) return;
    const previous = returnTo.current;
    if (previous && list.current) {
      list.current.scrollTop = previous.top;
      list.current.querySelectorAll("button")[previous.index]?.focus({ preventScroll: true });
      returnTo.current = null;
    } else search.current?.focus({ preventScroll: true });
  }, [selected]);

  return (
    <div
      data-git-history=""
      className="flex h-full min-h-0 flex-col"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented || isComposing(e.nativeEvent)) return;
        e.preventDefault();
        if (selected) select(undefined);
        else if (query) setQuery("");
        else onClose();
      }}
    >
      {selected ? <CommitDetails key={selected.hash} threadId={threadId} entry={selected} onBack={() => select(undefined)} /> : (
        <>
          <header className="shrink-0 border-b border-cloud-line px-3 py-2.5">
            <div className="mb-2 flex items-center gap-1.5">
              <IconButton label={t.tools.changes} onClick={onClose}><IconBack width={16} height={16} /></IconButton>
              <h3 className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{t.git.history}</h3>
              <span className="shrink-0 text-2xs text-ink-mute">{data?.length === 100 ? t.git.latestCommits : data?.length}</span>
              <IconButton label={t.common.refresh} onClick={refresh}><IconRefresh width={16} height={16} /></IconButton>
            </div>
            <label className="flex items-center gap-2 rounded-chip bg-cloud-line/75 px-2.5 text-ink-mute focus-within:ring-2 focus-within:ring-sky/55">
              <IconSearch width={16} height={16} className="shrink-0" />
              <input
                ref={search} type="search" value={query} aria-label={t.git.historySearch} placeholder={t.git.historySearch}
                onChange={(e) => {
                  setQuery(e.target.value);
                  if (list.current) list.current.scrollTop = 0;
                }}
                onKeyDown={(e) => {
                  if (!matches.length || isComposing(e.nativeEvent)) return;
                  if (e.key === "Enter") {
                    e.preventDefault();
                    open(0);
                  } else if (e.key === "ArrowDown") {
                    e.preventDefault();
                    list.current?.querySelector("button")?.focus();
                  }
                }}
                className="h-8 min-w-0 flex-1 bg-transparent text-xs text-ink outline-none placeholder:text-ink-mute focus-visible:outline-none"
              />
            </label>
          </header>
          {error ? <ReadError title={t.git.historyFailed} error={error} retry={refresh} /> : !matches.length ? (
            <p role="status" className="p-4 text-sm text-ink-mute">{!data ? t.common.loading : data.length ? t.palette.noResults : t.git.noCommits}</p>
          ) : (
            <ol ref={list} aria-label={t.git.history} className="yume-scroll min-h-0 flex-1 overflow-y-auto p-1.5">
              {matches.map(({ hash, author, subject, timestamp }, index) => (
                <li key={hash} className="relative pl-5 before:absolute before:inset-y-0 before:left-2.5 before:w-px before:bg-cloud-shade first:before:top-5 last:before:bottom-[calc(100%-1.25rem)]">
                  <span className="absolute top-4 left-[7px] size-2 rounded-full bg-sky ring-2 ring-cloud" aria-hidden />
                  <button
                    type="button" data-commit={hash} onClick={() => open(index)}
                    onKeyDown={(e) => {
                      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
                      e.preventDefault();
                      const next = index + (e.key === "ArrowDown" ? 1 : -1);
                      if (next < 0) search.current?.focus();
                      else list.current?.querySelectorAll("button")[next]?.focus();
                    }}
                    className="yume-item block w-full min-w-0 rounded-chip px-2.5 py-2 text-left hover:bg-cloud-line/80 focus-visible:bg-cloud-line"
                  >
                    <span title={subject} className="line-clamp-2 text-sm font-medium text-ink [overflow-wrap:anywhere]">{subject || hash.slice(0, 8)}</span>
                    <span className="mt-1 flex items-center gap-2 text-xs text-ink-mute">
                      <span className="font-mono text-2xs text-sky-ink">{hash.slice(0, 8)}</span>
                      <span className="min-w-0 flex-1 truncate">{author}</span>
                      <span title={formatMoment(timestamp)} className="shrink-0">{relativeTime(timestamp)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </div>
  );
}
