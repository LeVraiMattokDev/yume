import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cx } from "@yume/ui";
import type { Comparison, Thread } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import type { ThreadGroup } from "../lib/compare.ts";
import { kbd } from "../lib/kbd.ts";
import { holdOrder, rowsOf, rowState, sidebarGroups, switchTargets, type SidebarRow, type SwitchTarget } from "../lib/sidebar.ts";
import { openMcp, openScreen, startNewThread, useApp } from "../state/store.ts";
import { ApprovalCards } from "./ApprovalCards.tsx";
import { Archived } from "./Archived.tsx";
import { BakuStrip } from "./baku/BakuStrip.tsx";
import { CommandPalette, openPalette } from "./CommandPalette.tsx";
import { CompareRow } from "./CompareRow.tsx";
import { DaemonStatus } from "./DaemonStatus.tsx";
import { IconGauge, IconPin, IconPlug, IconPlus, IconSearch, IconSettings } from "./icons.tsx";
import { Moon } from "./Moon.tsx";
import { MoonPhaseButton } from "./MoonPhase.tsx";
import { RowList } from "./RowList.tsx";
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

/** Rows as they are on screen, for the shortcuts that go from one to the next. */
let targets: SwitchTarget[] = [];
export const threadsOnScreen = () => targets;

/** The groups to list. Nothing changes place while the user is about to click on it, and nothing new pushes it away. */
function useGroups() {
  const all = useApp((s) => s.threads);
  const comparisons = useApp((s) => s.comparisons);
  const pins = useApp((s) => s.pinnedThreads);
  const activeThreadId = useApp((s) => s.activeThreadId);
  const activeComparisonId = useApp((s) => s.activeComparisonId);
  const [held, setHeld] = useState<Held | null>(null);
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
    setHeld(null);
  }, []);
  const hold = useCallback(() => {
    clearTimeout(timer.current);
    // An empty list has nothing to keep still, and its first threads are what the user waits for.
    if (!latest.current.recent.length) return;
    timer.current = setTimeout(release, HOLD_MS);
    setHeld((h) => h ?? { order: latest.current.recent.map((g) => g.key), threads: new Set(latest.current.all.map((t) => t.id)) });
  }, [release]);
  useEffect(() => release, [release]);

  return { groups, comparisons, hold, release };
}

/** Sidebar painted directly on the sky: white text, no card. */
export function Sidebar() {
  const { groups, comparisons, hold, release } = useGroups();
  const activeThreadId = useApp((s) => s.activeThreadId);
  const activeComparisonId = useApp((s) => s.activeComparisonId);
  const approvals = useApp((s) => s.approvals);
  const unread = useApp((s) => s.unread);
  // Single pass packed primitive: avoids running mcpSummary's filter passes twice per store update.
  const mcpPacked = useApp((s) => {
    let enabled = 0;
    let failing = 0;
    for (const m of s.mcpServers) {
      if (!m.enabled) continue;
      enabled++;
      if (m.state.status === "error") failing++;
    }
    return enabled * 65536 + failing;
  });
  const mcpCount = Math.floor(mcpPacked / 65536);
  const mcpFailing = mcpPacked % 65536;
  const t = useT();
  const showMoonPhase = useApp((s) => s.showMoonPhase);

  const lists = useMemo(() => {
    const unfolded = ({ key, threads }: ThreadGroup) => key === activeComparisonId || threads.some((x) => x.id === activeThreadId);
    const rows = (list: ThreadGroup[]) => rowsOf(list, comparisons, unfolded);
    return { pinned: rows(groups.pinned), recent: rows(groups.recent), archived: rows(groups.archived) };
  }, [groups, comparisons, activeThreadId, activeComparisonId]);
  useEffect(() => {
    targets = switchTargets([...lists.pinned, ...lists.recent]);
  }, [lists]);

  const current = activeComparisonId ?? activeThreadId ?? undefined;
  const pinnedIds = useMemo(() => new Set(groups.pinned.map((g) => g.key)), [groups]);
  const waiting = useMemo(() => new Set(approvals.map((a) => a.threadId)), [approvals]);
  const unreadIds = useMemo(() => new Set(unread), [unread]);
  const draw = useCallback(
    (row: SidebarRow) => <Row row={row} current={current} waiting={waiting} unread={unreadIds} pinned={pinnedIds} />,
    [current, waiting, unreadIds, pinnedIds],
  );

  return (
    <aside className="thread-rail flex h-full min-h-0 flex-col text-white">
      <header className="flex items-center gap-2.5 pt-5 pr-3 pb-4 pl-5 short:hidden">
        <Moon size={30} />
        <span className="font-display text-xl font-medium">Yume</span>
        <span className="text-sm text-white/70" lang="ja" aria-hidden="true">
          夢
        </span>
      </header>

      <div className="flex flex-col gap-2 px-3 short:flex-row short:pt-3">
        <button
          type="button"
          onClick={() => startNewThread()}
          className="start-thread flex w-full items-center gap-2 rounded-control bg-cloud px-3.5 py-2.5 text-sm font-medium text-ink shadow-[var(--shadow-ink-sm)] transition-transform duration-150 hover:-translate-y-px active:translate-y-0 active:scale-[0.98] disabled:opacity-60"
        >
          <IconPlus className="text-sky-ink" />
          {t.sidebar.newThread}
          <kbd className="ml-auto font-sans text-2xs font-normal text-ink-mute pointer-coarse:hidden">{kbd("Mod+N")}</kbd>
        </button>
        <button
          type="button"
          onClick={openPalette}
          aria-haspopup="dialog"
          className="flex w-full items-center gap-2 rounded-chip yume-item bg-white/10 px-2.5 py-1.5 text-sm text-white/80 transition-colors hover:bg-white/14 hover:text-white"
        >
          <IconSearch width={16} height={16} className="shrink-0" />
          <span className="flex-1 text-left">{t.sidebar.search}</span>
          <kbd className="font-sans text-2xs text-white/70 pointer-coarse:hidden">{kbd("Mod+K")}</kbd>
        </button>
      </div>

      <BakuStrip />
      <h2 className="mt-4 px-5 text-xs font-semibold tracking-wide text-ink-mute phone:hidden">{t.sidebar.nav}</h2>

      <nav className="[container-type:size] mt-1 phone:mt-4 flex min-h-0 flex-1 flex-col" aria-label={t.sidebar.nav}>
        <div data-scroll-box onPointerMove={hold} onPointerLeave={release} onKeyDown={hold} className="yume-scroll-sky min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-3 pb-2">
          {/* As wide with a scrollbar as without: it takes its room in the padding. */}
          <div className="w-[calc(100cqw-1.5rem)]">
            {lists.pinned.length > 0 && (
              <section className="mb-3">
                <h2 className="mb-1 flex items-center gap-1.5 px-2 text-xs font-medium text-white/75">
                  <IconPin width={13} height={13} />
                  {t.sidebar.pinned}
                </h2>
                <RowList rows={lists.pinned} current={current} label={t.sidebar.pinned} className="transition-[height] duration-[260ms] ease-drift">
                  {draw}
                </RowList>
              </section>
            )}
            <RowList rows={lists.recent} current={lists.pinned.some((row) => row.key === current) ? undefined : current} label={t.sidebar.nav}>
              {draw}
            </RowList>
            {lists.pinned.length + lists.recent.length === 0 && (
              <>
                <div className="yume-enter px-2 py-1 [animation-delay:400ms] [animation-fill-mode:backwards]">
                  <p className="text-sm font-medium text-white/85">{t.sidebar.empty}</p>
                  <p className="mt-0.5 text-xs text-white/65">{t.sidebar.emptyHint}</p>
                </div>
                {lists.archived.length === 0 && <T3Offer />}
              </>
            )}
          </div>
        </div>
        <Archived rows={lists.archived} current={current}>
          {draw}
        </Archived>
      </nav>

      <ApprovalCards place="list" />
      <UpdateCard />
      {/* The desktop rail names Usage and Settings. The phone keeps its compact buttons. */}
      <footer className="flex items-center gap-1.5 px-3 pt-2 pb-3">
        <DaemonStatus />
        <div className="ml-auto flex shrink-0 items-center rounded-full bg-cloud/95 p-0.5 shadow-[var(--shadow-ink-sm)] ring-1 ring-ink/5">
          {showMoonPhase && <MoonPhaseButton />}
          <FooterButton label={t.sidebar.usage} onClick={() => openScreen("usage")}>
            <IconGauge className="compact-link" width={18} height={18} />
          </FooterButton>
          <FooterButton label={mcpFailing > 0 ? t.sidebar.mcpDown(mcpFailing) : t.sidebar.mcp} count={mcpCount} onClick={() => openMcp()}>
            <IconPlug width={18} height={18} />
            {mcpCount > 0 && (
              <span
                className={cx(
                  "absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full px-1 text-[0.6875rem] leading-none font-semibold text-white ring-2 ring-cloud",
                  mcpFailing > 0 ? "bg-ember" : "bg-sky",
                )}
              >
                {mcpCount}
              </span>
            )}
          </FooterButton>
          <FooterButton label={t.sidebar.settings} onClick={() => openScreen("settings")}>
            <IconSettings className="compact-link" width={18} height={18} />
          </FooterButton>
        </div>
      </footer>
      <CommandPalette />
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

/** One line of the sidebar: a comparison, or a thread under whatever holds it. */
const Row = memo(function Row({ row, current, waiting, unread, pinned }: { row: SidebarRow; current?: string; waiting: Set<string>; unread: Set<string>; pinned: Set<string> }) {
  if ("comparison" in row) {
    const state = rowState(row.threads, waiting, unread);
    // Unfolded, the contenders right under it tell which one it is.
    return <CompareRow comparison={row.comparison} active={row.key === current} state={row.unfolded && state !== "running" ? null : state} />;
  }
  const { thread, depth, nested } = row;
  return (
    // Under a comparison, the lines of the rows touch across the gaps between them.
    <div className={cx("h-full", nested && "relative ml-[15px] pl-2 before:absolute before:inset-y-0 before:-bottom-px before:left-0 before:w-px before:bg-white/20")}>
      <div className="h-full" style={{ paddingLeft: Math.min(depth, 3) * 12 }}>
        <ThreadRow
          thread={thread}
          active={row.key === current}
          child={depth > 0}
          subagents={row.children}
          working={row.working}
          state={rowState([thread], waiting, unread)}
          pinned={pinned.has(thread.id)}
          place={row.place}
          apart={row.apart}
        />
      </div>
    </div>
  );
});
