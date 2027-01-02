import { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cx } from "@yume/ui";
import type { Comparison, ContenderChanges, Thread } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { contendersOf, contenderState, totalsOf, touchedFiles, workTime } from "../lib/compare.ts";
import { prefersReducedMotion } from "../lib/presence.ts";
import type { CompareShareContender, ShareCardInput } from "../lib/share-card.ts";
import { archiveContenders, renameComparison, sendToAll, stopComparison } from "../state/compare.ts";
import { attempt, call, getState, onDaemonEvent, set, useApp } from "../state/store.ts";
import { ApprovalCards } from "./ApprovalCards.tsx";
import { Perch } from "./baku/Perch.tsx";
import { CompareColumn } from "./CompareColumn.tsx";
import { CompareFiles } from "./CompareFiles.tsx";
import { comparisonEntries } from "./CompareRow.tsx";
import { Composer } from "./Composer.tsx";
import { openMenuFrom } from "./ContextMenu.tsx";
import { effortLabel } from "./EffortPicker.tsx";
import { IconBranch, IconChevron, IconClose, IconMore, IconPencil, IconShare } from "./icons.tsx";
import { MessageView } from "./MessageView.tsx";
import { contenderName, modelLabel } from "./ModelPicker.tsx";
import { Phase } from "./Phase.tsx";
import { Popover } from "./Popover.tsx";
import { Segmented } from "./Segmented.tsx";
import { RenameInput, useRename } from "./SidebarRow.tsx";
import { Tooltip } from "./Tooltip.tsx";

const ShareCardModal = lazy(() => import("./ShareCardModal.tsx").then((m) => ({ default: m.ShareCardModal })));

/** How a contender is called and drawn wherever the comparison names it. */
export interface ContenderName {
  id: string;
  name: string;
  place: number;
}

/** The same task done by several agents: a column each, side by side on the sky. */
export function CompareView({ comparison }: { comparison: Comparison }) {
  const t = useT();
  const all = useApp((s) => s.threads);
  const providers = useApp((s) => s.providers);
  const mode = useApp((s) => s.draft.mode);
  const threads = useMemo(() => contendersOf(comparison, all), [comparison, all]);
  const changes = useChanges(comparison.id, threads);
  const files = useMemo(() => touchedFiles(changes), [changes]);
  const [view, setView] = useState<"agents" | "files">("agents");
  const [picked, setPicked] = useState<string | null>(null);
  const [askArchive, setAskArchive] = useState(false);
  const [shareInput, setShareInput] = useState<ShareCardInput | null>(null);
  const sharingRef = useRef(false);

  const fastestId = useApp((s) => {
    const done: Array<{ id: string; ms: number }> = [];
    for (const th of threads) {
      const msgs = s.messages[th.id] ?? [];
      if (contenderState(th, msgs) === "done") {
        const ms = workTime(msgs, 0);
        if (ms > 0) done.push({ id: th.id, ms });
      }
    }
    if (done.length < 2) return null;
    done.sort((a, b) => a.ms - b.ms);
    return done[0]!.ms < done[1]!.ms ? done[0]!.id : null;
  });

  const openShare = () => {
    if (sharingRef.current || threads.length === 0) return;
    sharingRef.current = true;
    const latestChanges = changes.length > 0 ? Promise.resolve(changes) : call("compare.changes", { comparisonId: comparison.id }).catch(() => [] as ContenderChanges[]);
    Promise.all([latestChanges, Promise.all(threads.map((th) => call("threads.usage", { threadId: th.id }).catch(() => null)))])
      .then(([resolvedChanges, usages]) => {
        const state = getState();
        const shareContenders: CompareShareContender[] = threads.map((th, place) => {
          const msgs = state.messages[th.id] ?? [];
          const { provider, model } = modelLabel(state.providers, th, t);
          const name = contenderName(state.providers, th, t);
          const modelLine = [th.model ? provider : model, th.effort && effortLabel(th.effort, t)].filter(Boolean).join(", ");
          const totals = totalsOf(resolvedChanges.find((c) => c.threadId === th.id)?.files ?? []);
          const usage = usages[place];
          return {
            id: th.id,
            place,
            providerId: th.providerId,
            name,
            modelLine,
            state: contenderState(th, msgs),
            kept: comparison.keptThreadId === th.id,
            files: totals.files,
            additions: totals.additions,
            deletions: totals.deletions,
            elapsedMs: workTime(msgs, Date.now()),
            outputTokens: usage && usage.outputTokens > 0 ? usage.outputTokens : null,
            costUsd: usage ? usage.costUsd : null,
          };
        });
        setShareInput({
          kind: "compare",
          title: comparison.title,
          baseRef: comparison.baseRef,
          contenders: shareContenders,
        });
      })
      .finally(() => {
        sharingRef.current = false;
      });
  };

  const contenders = threads.map((x, place) => ({ id: x.id, name: contenderName(providers, x, t), place }));
  const file = view === "files" ? (files.find((f) => f.path === picked) ?? files[0]) : undefined;
  const open = threads.filter((x) => !x.archivedAt);
  const running = open.some((x) => x.status === "running");
  const recipients = contenders.filter((_, i) => !threads[i]!.archivedAt);
  const others = open.filter((x) => x.id !== comparison.keptThreadId);

  // Once one is kept in front of the user, the others are only in the way: offer to put them away.
  const kept = useRef(comparison.keptThreadId);
  useEffect(() => {
    if (comparison.keptThreadId && !kept.current) setAskArchive(true);
    kept.current = comparison.keptThreadId;
  }, [comparison.keptThreadId]);

  return (
    <section className="comparison-sheet @container/compare flex h-full min-h-0 flex-col" aria-label={`${t.compare.name}, ${comparison.title}`}>
      <Header
        comparison={comparison}
        threads={threads}
        view={file ? "files" : "agents"}
        onView={setView}
        fileCount={files.length}
        onShare={openShare}
      />
      <div className="relative flex min-h-0 flex-1 flex-col gap-3 @min-[52rem]/compare:flex-row">
        {file && <CompareFiles files={files} contenders={contenders} value={file.path} onChange={setPicked} />}
        <Columns contenders={contenders} reviewing={Boolean(file)}>
          {threads.map((thread, place) => (
            <CompareColumn
              key={thread.id}
              comparison={comparison}
              thread={thread}
              place={place}
              changes={changes.find((c) => c.threadId === thread.id)}
              path={file?.path ?? null}
              fastest={thread.id === fastestId}
            />
          ))}
        </Columns>
        <div className="pointer-events-none absolute inset-x-0 top-0 bottom-14">
          <ApprovalCards place="thread" />
        </div>
      </div>
      <WorktreesLeft contenders={contenders} />
      {askArchive && others.length > 0 && <ArchiveOthers comparison={comparison} others={others} onClose={() => setAskArchive(false)} />}
      {!file && open.length > 0 && (
        <div className="mx-auto w-full max-w-[680px] pt-3">
          <Perch />
          <Composer
            selection={open[0]!}
            mode={mode}
            effort={null}
            running={running}
            placeholder={recipients.length > 1 ? t.compare.followUp : t.compare.followUpWith(recipients[0]!.name)}
            target={{
              send: (message, delivery) => sendToAll(open.map((x) => x.id), message, delivery),
              stop: () => stopComparison(comparison.id),
              controls: <Recipients contenders={recipients} />,
              filesOf: open[0]!.id,
            }}
          />
        </div>
      )}
      {shareInput && (
        <Suspense fallback={null}>
          <ShareCardModal input={shareInput} onClose={() => setShareInput(null)} />
        </Suspense>
      )}
    </section>
  );
}

/** What each contender changed so far: read again when one of them edits, ends or moves, and when the user comes back. */
function useChanges(comparisonId: string, threads: Thread[]): ContenderChanges[] {
  const [changes, setChanges] = useState<ContenderChanges[]>([]);
  const connection = useApp((s) => s.connection.state);
  const states = threads.map((x) => `${x.id} ${x.status} ${x.archivedAt}`).join();
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      call("compare.changes", { comparisonId }).then((next) => live && setChanges(next), () => {});
    };
    if (connection === "open") read();
    const off = onDaemonEvent((e) => {
      if (e.type !== "git.changed" || !states.includes(e.threadId)) return;
      clearTimeout(timer);
      timer = setTimeout(read, 250);
    });
    window.addEventListener("focus", read);
    return () => {
      live = false;
      clearTimeout(timer);
      off();
      window.removeEventListener("focus", read);
    };
  }, [comparisonId, states, connection]);
  return changes;
}

function Header({
  comparison,
  threads,
  view,
  onView,
  fileCount,
  onShare,
}: {
  comparison: Comparison;
  threads: Thread[];
  view: "agents" | "files";
  onView: (view: "agents" | "files") => void;
  fileCount: number;
  onShare: () => void;
}) {
  const t = useT();
  const rename = useRename((title) => attempt(renameComparison(comparison.id, title)), comparison.title);
  const first = useApp((s) => (threads[0] ? s.messages[threads[0].id]?.[0] : undefined));
  const task = first?.parts.flatMap((p) => (p.kind === "text" ? [p.text.trim()] : [])).join(" ") ?? "";
  // The title is the start of the task: nothing more to read when it says it all.
  const more = task !== comparison.title || first?.parts.some((p) => p.kind === "attachment");
  const [wide, setWide] = useState(false);
  const [whole, setWhole] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);

  return (
    <header data-compare={wide ? "wide" : undefined} className="px-2 pt-2 pb-3 text-white">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-64">
          {rename.editing ? (
            <RenameInput value={comparison.title} label={t.compare.title} maxLength={200} onDone={rename.onDone} />
          ) : (
            <h1 className="flex min-w-0">
              <button ref={rename.button} type="button" onClick={rename.start} title={t.compare.title} className="group flex min-w-0 items-center gap-2 rounded-chip px-2 text-left hover:bg-white/10">
                <span className="truncate font-display text-xl">{comparison.title}</span>
                <IconPencil width={15} height={15} className="shrink-0 text-white/80 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
              </button>
            </h1>
          )}
        </div>
        <Segmented
          label={t.compare.view}
          value={view}
          tone="float"
          options={[
            { id: "agents", label: t.compare.agents },
            { id: "files", label: `${t.compare.files}${fileCount ? ` ${fileCount}` : ""}`, disabled: fileCount === 0, title: fileCount ? undefined : t.compare.noFiles },
          ]}
          onChange={onView}
        />
        <button
          type="button"
          className="yume-press rounded-chip bg-cloud px-3 py-2 text-sm font-medium text-ink hover:bg-cloud-line phone:hidden"
          data-review-toggle
          aria-pressed={wide}
          onClick={() => setWide(!wide)}
        >
          {wide ? t.tools.restoreLayout : t.tools.expandReview}
        </button>
        <Tooltip label={t.share.card} side="bottom">
          <button
            type="button"
            onClick={onShare}
            aria-label={t.share.card}
            className="yume-press -ml-2 grid size-9 shrink-0 place-items-center rounded-full bg-cloud/95 text-ink-soft shadow-[var(--shadow-ink-sm)] ring-1 ring-ink/5 hover:text-ink"
          >
            <IconShare width={17} height={17} />
          </button>
        </Tooltip>
        <button
          type="button"
          onClick={(e) => openMenuFrom(e.currentTarget, t.compare.actions, comparisonEntries(t, comparison, threads, rename.start))}
          aria-label={t.compare.actions}
          aria-haspopup="menu"
          className="yume-press -ml-2 grid size-9 shrink-0 place-items-center rounded-full bg-cloud/95 text-ink-soft shadow-[var(--shadow-ink-sm)] ring-1 ring-ink/5 hover:text-ink"
        >
          <IconMore width={18} height={18} />
        </button>
      </div>
      <div className="mt-1 flex items-start gap-2 px-2 text-sm text-white/85">
        <span className="flex shrink-0 items-center gap-1" title={comparison.baseCommit.slice(0, 7)}>
          <IconBranch width={14} height={14} />
          {t.compare.from(comparison.baseRef)}
        </span>
        {first && more && (
          <>
            <button
              ref={anchor}
              type="button"
              onClick={() => setWhole((v) => !v)}
              aria-haspopup="dialog"
              aria-expanded={whole}
              title={t.compare.showTask}
              className="flex min-w-0 items-center gap-1 rounded-icon px-1 text-left hover:bg-white/10"
            >
              <span className="min-w-0 truncate">{task}</span>
              <IconChevron width={14} height={14} className={cx("shrink-0 transition-transform", whole && "rotate-180")} />
            </button>
            <Popover anchor={anchor} open={whole} onClose={() => setWhole(false)} width={520} prefer="down" label={t.compare.showTask}>
              <div className="yume-scroll min-h-0 overflow-y-auto p-4 text-sm">
                <MessageView message={first} providerLabel={t.thread.you} />
              </div>
            </Popover>
          </>
        )}
      </div>
    </header>
  );
}

/** The sheets in a row. When they do not all fit they scroll, and their names above lead to each one. */
function Columns({ contenders, reviewing, children }: { contenders: ContenderName[]; reviewing: boolean; children: ReactNode }) {
  const t = useT();
  const row = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  const [inView, setInView] = useState<string[]>([]);

  const measure = () => {
    const el = row.current!;
    setOverflows(el.scrollWidth > el.clientWidth + 1);
    const { left, right } = el.getBoundingClientRect();
    const shown = [...el.querySelectorAll<HTMLElement>("[data-contender]")].filter((column) => {
      const box = column.getBoundingClientRect();
      const middle = box.left + box.width / 2;
      return middle > left && middle < right;
    });
    setInView((before) => {
      const now = shown.map((column) => column.dataset.contender!);
      return now.join() === before.join() ? before : now;
    });
  };
  useLayoutEffect(() => {
    const observer = new ResizeObserver(measure);
    observer.observe(row.current!);
    for (const child of row.current!.children) observer.observe(child);
    return () => observer.disconnect();
  }, [contenders.length]);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {overflows && (
        <nav aria-label={t.compare.agents} className="flex gap-1 overflow-x-auto px-2 pb-2.5 [scrollbar-width:none]">
          {contenders.map(({ id, name, place }) => (
            <button
              key={id}
              type="button"
              aria-current={inView.includes(id) || undefined}
              onClick={() =>
                row.current!.querySelector(`[data-contender="${id}"]`)!.scrollIntoView({ inline: "start", block: "nearest", behavior: prefersReducedMotion() ? "instant" : "smooth" })
              }
              className={cx(
                "yume-press flex h-7 shrink-0 items-center gap-1.5 rounded-full pr-3 pl-2 text-xs font-medium",
                inView.includes(id) ? "bg-white/22 text-white" : "text-white/80 hover:bg-white/12 hover:text-white",
              )}
            >
              <Phase place={place} size={15} />
              {name}
              <TabMark threadId={id} />
            </button>
          ))}
        </nav>
      )}
      {/* The row clips: some room around the sheets lets their ink shadow show, and they slide out up to the window's edge. */}
      <div ref={row} data-reviewing={reviewing || undefined} onScroll={measure} className="yume-scroll-sky -mr-3 -mb-3 -ml-1.5 flex min-h-0 flex-1 snap-x snap-mandatory scroll-pl-1.5 gap-3 overflow-x-auto overflow-y-hidden pr-3 pb-3 pl-1.5">
        {children}
      </div>
    </div>
  );
}

/** In the shared composer: the moons of everyone the message goes to. */
function Recipients({ contenders }: { contenders: ContenderName[] }) {
  const names = contenders.map((c) => c.name).join(", ");
  return (
    <span role="img" aria-label={names} title={names} className="flex gap-1 px-1 text-sky-ink">
      {contenders.map((c) => (
        <Phase key={c.id} place={c.place} size={16} />
      ))}
    </span>
  );
}

/** On a sheet's name: a warm dot while its agent waits for an answer that may be out of view. */
function TabMark({ threadId }: { threadId: string }) {
  const t = useT();
  const waiting = useApp((s) => {
    const thread = s.threads.find((x) => x.id === threadId);
    return Boolean(thread) && contenderState(thread!, s.messages[threadId] ?? []) === "waiting";
  });
  return waiting ? <span role="img" aria-label={t.compare.states.waiting} className="size-2 rounded-full bg-glow" /> : null;
}

/** Offered once a contender is merged. Nothing moves until the user says so. */
function ArchiveOthers({ comparison, others, onClose }: { comparison: Comparison; others: Thread[]; onClose: () => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const archive = (removeWorktrees: boolean) => async () => {
    setBusy(true);
    setError(null);
    try {
      await archiveContenders(comparison.id, others.map((x) => x.id), removeWorktrees);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <div role="group" aria-label={t.compare.archiveOthers(others.length)} className="yume-enter mx-auto mt-3 flex w-full max-w-[680px] flex-wrap items-center gap-x-1 gap-y-2 rounded-bubble bg-cloud py-2.5 pr-2.5 pl-4 text-sm shadow-[var(--shadow-ink)]">
      <p className="min-w-0 flex-1 basis-52 text-ink">
        {t.compare.archiveOthers(others.length)} <span className="text-ink-mute">{t.compare.archiveNote}</span>
        {error && <span role="alert" className="block text-xs text-ember-ink">{error}</span>}
      </p>
      <div className="ml-auto flex flex-wrap justify-end gap-1">
        <button type="button" onClick={onClose} disabled={busy} className="h-8 rounded-chip px-3 font-medium text-ink-soft hover:bg-cloud-line hover:text-ink">
          {t.compare.later}
        </button>
        <button type="button" onClick={() => void archive(true)()} disabled={busy} className="h-8 rounded-chip px-3 font-medium text-ink-soft hover:bg-cloud-line hover:text-ink disabled:opacity-60">
          {t.compare.archiveWorktrees}
        </button>
        <button type="button" onClick={() => void archive(false)()} disabled={busy} className="yume-press h-8 rounded-chip bg-sky px-3 font-medium text-white shadow-[var(--shadow-ink-sm)] disabled:opacity-60">
          {t.sidebar.archive}
        </button>
      </div>
    </div>
  );
}

/** Archived contenders whose worktree had to stay: their last changes could not go to their branch. */
function WorktreesLeft({ contenders }: { contenders: ContenderName[] }) {
  const t = useT();
  const left = useApp((s) => s.worktreesLeft);
  const notes = left.flatMap(({ threadId, reason }) => {
    const contender = contenders.find((c) => c.id === threadId);
    return contender ? [{ ...contender, reason }] : [];
  });
  if (!notes.length) return null;
  return (
    <div role="alert" className="yume-enter mx-auto mt-3 flex w-full max-w-[680px] items-start gap-2 rounded-bubble bg-cloud py-3 pr-2.5 pl-4 text-sm text-ink-soft shadow-[var(--shadow-ink)]">
      <div className="min-w-0 flex-1 space-y-1">
        {notes.map((note) => (
          <p key={note.id} className="break-words">
            {t.compare.worktreeLeft(note.name, note.reason)}
          </p>
        ))}
      </div>
      <button type="button" onClick={() => set({ worktreesLeft: [] })} aria-label={t.common.close} className="yume-press grid size-7 shrink-0 place-items-center rounded-icon text-ink-mute hover:bg-cloud-line hover:text-ink">
        <IconClose width={14} height={14} />
      </button>
    </div>
  );
}
