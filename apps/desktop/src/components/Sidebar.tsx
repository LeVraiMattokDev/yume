import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import type { ThreadGroup } from "../lib/compare.ts";
import { kbd } from "../lib/kbd.ts";
import { preferences } from "../lib/preferences.ts";
import { agentState, displayProject, familyState, holdOrder, MAX_LEVEL, numberedThread, projectRows, rowsOf, rowState, sidebarGroups, switchTargets, toggleId, withActivity, type ActivityFilter, type SidebarRow, type SwitchTarget } from "../lib/sidebar.ts";
import { openScreen, startNewThread, toggleFold, useApp } from "../state/store.ts";
import { ApprovalCards } from "./ApprovalCards.tsx";
import { Archived } from "./Archived.tsx";
import { BakuStrip } from "./baku/BakuStrip.tsx";
import { openPalette } from "./CommandPalette.tsx";
import { CompareRow } from "./CompareRow.tsx";
import { IconGauge, IconPanel, IconPin, IconPlus, IconSearch, IconSettings } from "./icons.tsx";
import { MoonPhaseButton } from "./MoonPhase.tsx";
import { Moon } from "./Moon.tsx";
import { RowList } from "./RowList.tsx";
import { ProjectRow, SidebarControls } from "./SidebarControls.tsx";
import { T3Offer } from "./T3Import.tsx";
import { ThreadRow } from "./ThreadRow.tsx";
import { Tooltip } from "./Tooltip.tsx";
import { UpdateCard } from "./Update.tsx";

/** How long the order waits after the pointer or the keyboard last moved in the list. */
const HOLD_MS = 2500;

interface Held {
  order: string[];
  threads: Set<string>;
}

function snapshot({ all, recent }: { all: { id: string }[]; recent: ThreadGroup[] }): Held {
  return { order: recent.map((g) => g.key), threads: new Set(all.map((t) => t.id)) };
}

/** Rows as they are on screen, for the shortcuts that go from one to the next. */
let targets: SwitchTarget[] = [];
export const threadsOnScreen = () => targets;

const HOLD_NUMBERS = "yume:hold-thread-numbers";
export const holdThreadNumbers = () => window.dispatchEvent(new Event(HOLD_NUMBERS));
let numbered: SwitchTarget[] | null = null;
export const threadByNumber = (digit: number) => numberedThread(targets, numbered, digit);

/** The groups to list. Nothing changes place while the user is about to click on it, and nothing new pushes it away. */
function useGroups() {
  const all = useApp((s) => s.threads);
  const comparisons = useApp((s) => s.comparisons);
  const pins = useApp((s) => s.pinnedThreads);
  const activeThreadId = useApp((s) => s.activeThreadId);
  const activeComparisonId = useApp((s) => s.activeComparisonId);
  const [hovered, setHovered] = useState<Held | null>(null);
  const [keys, setKeys] = useState<Held | null>(null);
  const [numbers, setNumbers] = useState<Map<string, number>>();
  const held = keys ?? hovered;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const groups = useMemo(() => {
    const shown = held && new Set([...held.threads, activeThreadId, ...(comparisons.find((c) => c.id === activeComparisonId)?.threadIds ?? [])]);
    // The Bakus have a place of their own.
    const threads = all.filter((t) => !t.bakuId && (!shown || shown.has(t.id)));
    const { pinned, recent, archived } = sidebarGroups(threads, comparisons, pins);
    return { pinned, recent: held ? holdOrder(recent, held.order) : recent, archived };
  }, [all, comparisons, pins, held, activeThreadId, activeComparisonId]);

  const latest = useRef({ all, recent: groups.recent });
  latest.current = { all, recent: groups.recent };
  const release = useCallback(() => {
    clearTimeout(timer.current);
    setHovered(null);
  }, []);
  const hold = useCallback(() => {
    clearTimeout(timer.current);
    // An empty list has nothing to keep still, and its first threads are what the user waits for.
    if (!latest.current.recent.length) return;
    timer.current = setTimeout(release, HOLD_MS);
    setHovered((h) => h ?? snapshot(latest.current));
  }, [release]);
  useEffect(() => release, [release]);

  // Capture the shortcuts immediately. Only freeze the list and draw hints on a deliberate hold,
  // so a quick copy or paste does not rebuild every group.
  useEffect(() => {
    let hints: ReturnType<typeof setTimeout>;
    const start = () => {
      if (numbered || !targets.length) return;
      const rows = targets.slice(0, 9);
      numbered = rows;
      const current = latest.current;
      hints = setTimeout(() => {
        setKeys(snapshot(current));
        setNumbers(new Map(rows.map((row, i) => [row.id, i + 1])));
      }, 250);
    };
    const stop = () => {
      if (!numbered) return;
      clearTimeout(hints);
      numbered = null;
      setKeys(null);
      setNumbers(undefined);
    };
    const up = (e: KeyboardEvent) => { if (!e.metaKey && !e.ctrlKey) stop(); };
    const down = (e: KeyboardEvent) => {
      if (numbered && !["Control", "Meta", "Shift"].includes(e.key) && !/^Digit[1-9]$/.test(e.code)) stop();
    };
    window.addEventListener(HOLD_NUMBERS, start);
    window.addEventListener("keyup", up, true);
    window.addEventListener("keydown", down, true);
    window.addEventListener("blur", stop);
    document.addEventListener("visibilitychange", stop);
    return () => {
      window.removeEventListener(HOLD_NUMBERS, start);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("blur", stop);
      document.removeEventListener("visibilitychange", stop);
      stop();
    };
  }, []);

  return { groups, comparisons, hold, release, numbers };
}

/** Keep the list mounted so its scroll position, filters and keyboard targets survive a resize. */
export function DesktopSidebar({ compact, onToggle }: { compact: boolean; onToggle: () => void }) {
  const t = useT();
  const pending = useApp((s) => s.approvals.length);
  const unread = useApp((s) => s.unread.length);
  const label = compact ? t.sidebar.expand : t.sidebar.collapse;
  const status = compact && (pending ? t.approvals.waiting(pending) : unread && t.sidebar.unread);
  return (
    <>
      <Tooltip label={label} keys="Mod+B" side="bottom">
        <button
          type="button" data-toggle-sidebar
          aria-label={status ? `${label}, ${status}` : label}
          aria-expanded={!compact}
          aria-controls="desktop-threads"
          onClick={onToggle}
          className={cx(
            "yume-item absolute z-10 grid place-items-center rounded-chip text-white/85 hover:bg-white/12 hover:text-white",
            compact ? "top-3 right-2 size-10" : "top-5 right-3 size-8 short:top-4",
          )}
        >
          <IconPanel className="-scale-x-100" />
          {!!status && <span aria-hidden className="absolute top-2 right-1.5 size-2 rounded-full bg-glow" />}
        </button>
      </Tooltip>
      {compact && <CompactSidebar />}
      <div id="desktop-threads" hidden={compact} className="h-full min-h-0">
        <Sidebar />
      </div>
    </>
  );
}

function CompactSidebar() {
  const t = useT();
  const button = "yume-item grid size-10 shrink-0 place-items-center rounded-control hover:bg-white/14";
  return (
    <aside data-compact-sidebar aria-label={t.sidebar.nav} className="yume-scroll-sky flex h-full flex-col items-center gap-1 overflow-y-auto pt-16 pb-3 text-white">
      <Tooltip label={t.sidebar.newThread} keys="Mod+N">
        <button type="button" aria-label={t.sidebar.newThread} onClick={() => startNewThread()}
          className="yume-press grid size-10 shrink-0 place-items-center rounded-control bg-cloud text-sky-ink shadow-[var(--shadow-ink-sm)] hover:bg-cloud-line">
          <IconPlus />
        </button>
      </Tooltip>
      <Tooltip label={t.sidebar.search} keys="Mod+K">
        <button type="button" aria-label={t.sidebar.search} aria-haspopup="dialog" className={button} onClick={openPalette}>
          <IconSearch />
        </button>
      </Tooltip>
      <div className="mt-auto">
        <Tooltip label={t.sidebar.usage}>
          <button type="button" aria-label={t.sidebar.usage} className={button} onClick={() => openScreen("usage")}>
            <IconGauge />
          </button>
        </Tooltip>
      </div>
      <Tooltip label={t.sidebar.settings} keys="Mod+,">
        <button type="button" aria-label={t.sidebar.settings} className={button} onClick={() => openScreen("settings")}>
          <IconSettings />
        </button>
      </Tooltip>
    </aside>
  );
}

/** Sidebar painted directly on the sky: white text, no card. */
export function Sidebar() {
  const { groups, comparisons, hold, release, numbers } = useGroups();
  const activeThreadId = useApp((s) => s.activeThreadId);
  const activeComparisonId = useApp((s) => s.activeComparisonId);
  const approvals = useApp((s) => s.approvals);
  const unread = useApp((s) => s.unread);
  const showMoonPhase = useApp((s) => s.showMoonPhase);
  const projects = useApp((s) => s.projects);
  const activeProject = useApp((s) => s.activeProjectId);
  const [grouped, setGrouped] = useState(() => preferences.getItem("yume.groupByProject") === "true");
  const [folded, setFolded] = useState<string[]>([]);
  const pinnedThreads = useApp((s) => s.pinnedThreads);
  const foldedThreads = useApp((s) => s.foldedThreads);
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const t = useT();
  const waiting = useMemo(() => new Set(approvals.map((a) => a.threadId)), [approvals]);
  const unreadIds = useMemo(() => new Set(unread), [unread]);
  const current = activeComparisonId ?? activeThreadId ?? undefined;
  const shownProject = useMemo(
    () => (current ? displayProject(groups.recent, current) : activeProject),
    [groups.recent, current, activeProject],
  );
  useEffect(() => {
    if (grouped && shownProject) setFolded((ids) => ids.includes(shownProject) ? toggleId(ids, shownProject, false) : ids);
  }, [grouped, shownProject, current]);

  const lists = useMemo(() => {
    const unfolded = ({ key, threads }: ThreadGroup) => key === activeComparisonId || threads.some((x) => x.id === activeThreadId);
    const shut = new Set(foldedThreads);
    // A filter shows what it found, without changing what the user folded.
    const rows = (list: ThreadGroup[]) => rowsOf(withActivity(list, filter, waiting, unreadIds), comparisons, unfolded, filter === "all" ? shut : undefined);
    const recent = rows(groups.recent);
    const extra = filter === "all" ? projects.filter((p) => !p.scratch).map((p) => p.id) : [];
    return {
      pinned: rows(groups.pinned),
      recent: grouped ? projectRows(recent, new Set(folded), extra, filter !== "all") : recent,
      archived: rowsOf(groups.archived, comparisons, unfolded, shut),
    };
  }, [groups, comparisons, activeThreadId, activeComparisonId, filter, waiting, unreadIds, grouped, folded, foldedThreads, projects]);
  const archivedCount = useMemo(() => groups.archived.reduce((n, g) => n + (g.comparison ? 1 : g.threads.length), 0), [groups]);
  const onFold = filter === "all" ? toggleFold : undefined;
  useLayoutEffect(() => {
    targets = switchTargets([...lists.pinned, ...lists.recent]);
  }, [lists]);

  const pinnedIds = useMemo(() => new Set(pinnedThreads), [pinnedThreads]);
  const draw = useCallback(
    (row: SidebarRow, archived = false) => (
      <Row row={row} foldable={archived || filter === "all"} current={current} waiting={waiting} unread={unreadIds} pinned={pinnedIds}
        number={archived || ("nested" in row && row.nested) ? undefined : numbers?.get(row.key)} />
    ),
    [current, waiting, unreadIds, pinnedIds, numbers, filter],
  );

  return (
    <aside className="thread-rail flex h-full min-h-0 flex-col text-white">
      <header className="flex items-center gap-2.5 pt-5 pr-3 pb-4 pl-5 short:hidden">
        {showMoonPhase ? <MoonPhaseButton /> : <Moon size={30} />}
        <span className="font-display text-xl font-medium">Yume</span>
        <span className="text-sm text-white/70" lang="ja" aria-hidden="true">
          夢
        </span>
      </header>

      <div className="thread-actions flex flex-col gap-2 px-3 short:flex-row short:pt-3">
        <button
          type="button"
          onClick={() => startNewThread()}
          className="flex w-full items-center gap-2 rounded-control bg-cloud px-3.5 py-2.5 text-sm font-medium text-ink shadow-[var(--shadow-ink-sm)] transition-transform duration-150 hover:-translate-y-px active:translate-y-0 active:scale-[0.98] disabled:opacity-60"
        >
          <IconPlus className="text-sky-ink" />
          {t.sidebar.newThread}
          <kbd className="ml-auto font-sans text-2xs font-normal text-ink-mute pointer-coarse:hidden">{kbd("Mod+N")}</kbd>
        </button>
        <button
          type="button"
          onClick={openPalette}
          aria-haspopup="dialog"
          aria-label={t.sidebar.search}
          className="flex w-full items-center gap-2 rounded-chip yume-item bg-white/10 px-2.5 py-1.5 text-sm text-white/80 transition-colors hover:bg-white/14 hover:text-white"
        >
          <IconSearch width={16} height={16} className="shrink-0" />
          <span className="flex-1 text-left">{t.sidebar.search}</span>
          <kbd className="font-sans text-2xs text-white/70 pointer-coarse:hidden">{kbd("Mod+K")}</kbd>
        </button>
      </div>

      <BakuStrip />
      <SidebarControls
        grouped={grouped}
        onGroup={() => {
          preferences.setItem("yume.groupByProject", String(!grouped));
          setGrouped(!grouped);
        }}
        filter={filter}
        onFilter={setFilter}
      />

      <nav className="[container-type:size] mt-1 flex min-h-0 flex-1 flex-col" aria-label={t.sidebar.nav}>
        <div data-scroll-box onPointerMove={hold} onPointerLeave={release} onKeyDown={hold} className="yume-scroll-sky min-h-0 flex-initial overflow-x-hidden overflow-y-auto px-3 pb-2">
          {/* As wide with a scrollbar as without: it takes its room in the padding. */}
          <div className="w-[calc(100cqw-1.5rem)]">
            {lists.pinned.length > 0 && (
              <section className="mb-3">
                <h2 className="mb-1 flex items-center gap-1.5 px-2 text-xs font-medium text-white/75">
                  <IconPin width={13} height={13} />
                  {t.sidebar.pinned}
                </h2>
                <RowList rows={lists.pinned} current={current} label={t.sidebar.pinned} onFold={onFold} className="transition-[height] duration-[260ms] ease-drift">
                  {draw}
                </RowList>
              </section>
            )}
            <RowList key={String(grouped)} rows={lists.recent} current={lists.pinned.some((row) => row.key === current) ? undefined : current} label={t.sidebar.nav} onFold={onFold}>
              {(row) => "projectId" in row ? (
                <ProjectRow row={row} active={shownProject === row.projectId} onFold={filter === "all" ? () => setFolded((ids) => toggleId(ids, row.projectId)) : undefined} />
              ) : grouped ? (
                <div className="ml-2.5 h-full border-l border-white/15 pl-1">{draw(row)}</div>
              ) : draw(row)}
            </RowList>
            {lists.pinned.length + lists.recent.length === 0 && (filter !== "all" ? (
              <div className="px-2 py-3 text-sm text-white/85">
                <p role="status">{t.sidebar.noMatches}</p>
                <button type="button" className="yume-item mt-1 rounded-chip py-1 text-xs text-white underline underline-offset-2" onClick={() => setFilter("all")}>
                  {t.sidebar.clearFilter}
                </button>
              </div>
            ) : (
              <>
                <div className="yume-enter px-2 py-1 [animation-delay:400ms] [animation-fill-mode:backwards]">
                  <p className="text-sm font-medium text-white/85">{t.sidebar.empty}</p>
                  <p className="mt-0.5 text-xs text-white/65">{t.sidebar.emptyHint}</p>
                </div>
                {lists.archived.length === 0 && <T3Offer />}
              </>
            ))}
          </div>
        </div>
        <Archived rows={lists.archived} count={archivedCount} current={current}>
          {(row) => draw(row, true)}
        </Archived>
      </nav>

      <ApprovalCards place="list" />
      <UpdateCard />
      {/* The desktop rail names Usage and Settings. The phone keeps its compact buttons. */}
      <footer className="flex items-center gap-1.5 px-3 pt-2 pb-3">
        <div className="ml-auto flex shrink-0 items-center rounded-full bg-cloud/95 p-0.5 shadow-[var(--shadow-ink-sm)] ring-1 ring-ink/5">
          <FooterButton label={t.sidebar.usage} onClick={() => openScreen("usage")}>
            <IconGauge className="compact-link" width={18} height={18} />
          </FooterButton>
          <FooterButton label={t.sidebar.settings} onClick={() => openScreen("settings")}>
            <IconSettings className="compact-link" width={18} height={18} />
          </FooterButton>
        </div>
      </footer>
    </aside>
  );
}

function FooterButton({ label, count, onClick, children }: { label: string; count?: number; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip label={label}>
      <button
        type="button"
        onClick={onClick}
        className="yume-press relative grid size-8 shrink-0 place-items-center rounded-full phone:size-10 text-ink-soft transition-colors hover:bg-cloud-line hover:text-ink active:bg-cloud-shade active:text-ink"
        aria-label={count ? `${label}, ${count}` : label}
      >
        {children}
        <span className="rail-label">{label}</span>
      </button>
    </Tooltip>
  );
}

/** How far each level of sub-agents stands from the one above. */
const INDENT = 22;
/** Where a guide line comes down: under the middle of the icon of the row above. */
const GUIDE = 15;

/** Lines from a thread down to its sub-agents, with a turn into each of them. */
function Guides({ guides }: { guides: boolean[] }) {
  const own = guides.length - 1;
  return guides.map((goesOn, i) => {
    const left = i * INDENT + GUIDE;
    return (
      <span key={i} aria-hidden className="pointer-events-none">
        {goesOn && <span className="absolute -top-px bottom-0 w-px bg-white/25" style={{ left }} />}
        {i === own && (goesOn
          ? <span className="absolute top-1/2 h-px w-1.5 bg-white/25" style={{ left: left + 1 }} />
          : <span className="absolute -top-px h-[calc(50%+2px)] w-[7px] rounded-bl-[6px] border-b border-l border-white/25" style={{ left }} />)}
      </span>
    );
  });
}

/** One line of the sidebar: a comparison, or a thread under whatever holds it. */
const Row = memo(function Row({ row, foldable, current, waiting, unread, pinned, number }: {
  row: SidebarRow; foldable: boolean; current?: string; waiting: Set<string>; unread: Set<string>; pinned: Set<string>; number?: number;
}) {
  if ("comparison" in row) {
    const state = rowState(row.threads, waiting, unread);
    // Unfolded, the contenders right under it tell which one it is.
    return <CompareRow comparison={row.comparison} number={number} active={row.key === current} state={row.unfolded && state !== "running" ? null : state} />;
  }
  const { thread, depth, nested } = row;
  return (
    // Under a comparison, the lines of the rows touch across the gaps between them.
    <div className={cx("h-full", nested && "relative ml-[15px] pl-2 before:absolute before:inset-y-0 before:-bottom-px before:left-0 before:w-px before:bg-white/20")}>
      <div className="relative h-full" style={{ paddingLeft: Math.min(depth, MAX_LEVEL) * INDENT }}>
        <Guides guides={row.guides} />
        <ThreadRow
          thread={thread}
          number={number}
          active={row.key === current}
          depth={depth}
          agent={depth > 0 ? agentState(thread, waiting.has(thread.id)) : undefined}
          subagents={row.children}
          working={row.working}
          folded={row.folded}
          foldable={foldable}
          family={familyState(row.inside, waiting)}
          holds={row.inside.some((x) => x.id === current)}
          state={rowState([thread], waiting, unread)}
          pinned={pinned.has(thread.id)}
          place={row.place}
          apart={row.apart}
        />
      </div>
    </div>
  );
});
