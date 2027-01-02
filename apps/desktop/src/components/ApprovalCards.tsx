import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { cx } from "@yume/ui";
import type { PendingApproval } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { askOf, siteOf, toolTitle } from "../lib/baku.ts";
import { clickCounts } from "../lib/context-menu.ts";
import { usePhone } from "../lib/phone.ts";
import { prefersReducedMotion } from "../lib/presence.ts";
import { FOCUS_COMPOSER_EVENT } from "../lib/shortcuts.ts";
import { commandOf, mcpInputOf, purposeOf } from "../lib/work.ts";
import { useArtifacts } from "../state/artifacts.ts";
import { useBakus } from "../state/bakus.ts";
import { NEW_DRAFT, postponeApproval, respondApproval, resumeApprovals, selectThread, showNotice, useApp, type AppState } from "../state/store.ts";
import { BakuFace } from "./baku/BakuFace.tsx";
import { ContenderModel } from "./ContenderModel.tsx";
import { IconClose, IconShield } from "./icons.tsx";
import { closeModals, modalOpen } from "./Modal.tsx";

/** Cards shown at once where they cover nothing. Elsewhere one is enough: the others wait behind a line. */
const SHOWN = 3;
/** Height of a card with a one line request, and the gap below it. */
const CARD_PX = 125;
/** From this width of the thread, the cards stand beside its text. */
const BESIDE_PX = 1480;
/** Under this height (the terminal open in a small window), a card would leave nothing of the messages to read. */
const ROOM_PX = 260;
/** Leave several thread rows visible even with Bakus and the archive above the card. */
const LIST_PX = 720;

type Place = "thread" | "list" | "window";

/** The thread on screen; none on the home screen, or while a panel covers it. */
const threadInFront = (s: AppState) => (s.screen || s.mcpOpen || !s.threads.some((t) => t.id === s.activeThreadId) ? null : s.activeThreadId);

/** The comparison on screen, in the same way: each column shows the requests of its own thread. */
const comparisonInFront = (s: AppState) => (s.screen || s.mcpOpen ? undefined : s.comparisons.find((c) => c.id === s.activeComparisonId));

/**
 * Approval requests of the threads out of sight, in the bottom right corner. Over a thread they sit
 * at the end of its messages (`place="thread"`), clear of the composer, the terminal and the tools.
 * Under the list of threads of a phone (`place="list"`), which makes room for them.
 * Anywhere else, in the corner of the window, under the menus of the home screen's composer.
 * Folded to a line over a comparison, whose columns may have cards of their own to answer, over a panel,
 * and over a thread that asks something itself: its own card needs the room.
 */
export function ApprovalCards({ place }: { place: Place }) {
  const artifact = useArtifacts((d) => d.full);
  const review = useApp((s) => s.reviewThreadId);
  const inFront = useApp((s) => (artifact || review ? null : threadInFront(s)));
  const comparison = useApp(comparisonInFront);
  const panel = useApp((s) => Boolean(s.screen || s.mcpOpen));
  const phone = usePhone();
  const phoneList = useApp((s) => s.phoneList);
  const connected = useApp((s) => s.connection.state === "open");
  const approvals = useApp((s) => s.approvals);
  const waiting = approvals.filter((a) => a.threadId !== inFront && !comparison?.threadIds.includes(a.threadId));
  // Show the hidden conversation first, keeping chronological order within each group.
  if (review) waiting.sort((a, b) => Number(b.threadId === review) - Number(a.threadId === review));
  const asking = approvals.some((a) => a.threadId === inFront);
  const overPanel = panel || artifact;
  const here: Place = inFront || comparison ? "thread" : phone && phoneList && !overPanel ? "list" : "window";
  // On a phone a panel is the whole screen: the line would cover the end of it, one step away from the list.
  if (!connected || !waiting.length || place !== here || (phone && overPanel)) return null;
  return <Stack waiting={waiting} place={place} overPanel={overPanel} folded={overPanel || Boolean(comparison)} asking={asking} />;
}

function Stack({ waiting, place, overPanel, folded, asking }: { waiting: PendingApproval[]; place: Place; overPanel: boolean; folded: boolean; asking: boolean }) {
  const t = useT();
  const later = useApp((s) => s.laterApprovals);
  const [all, setAll] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const counter = useRef<HTMLButtonElement>(null);
  const inThread = place === "thread";
  const inList = place === "list";
  // In the list, the stack itself is only as tall as the cards it shows.
  const { width, height } = useSize(area, inList);
  const beside = inThread && width >= BESIDE_PX;
  const cards = waiting.filter((a) => !later.includes(a.requestId));
  // On short home screens or with a growing draft, a floating card can cover Send.
  // Keep the request counter there, but always surface the card over expanded Git.
  const review = useApp((s) => s.reviewThreadId);
  const writing = useApp((s) => Boolean(s.drafts[NEW_DRAFT] || s.lineup));
  const compactHome = place === "window" && !review && !overPanel && (height < 780 || writing);
  // On narrow sheets the actions wrap onto a second row and can cover most of a short conversation.
  const tight = inThread ? height < ROOM_PX || (width < 380 && height < 460) : inList ? height < LIST_PX : compactHome || height < 560;
  const most = folded || tight ? 0 : beside ? Math.min(Math.floor((height * 0.5) / CARD_PX), SHOWN) : asking ? 0 : 1;
  const shown = all ? cards : cards.slice(0, most);
  const rest = waiting.length - shown.length;
  const unfolded = !rest && shown.length > most;
  // Answered one by one: the next request starts folded again.
  if (all && !rest && !unfolded) setAll(false);
  const movedAt = useCardMoves(area, shown);

  // Too narrow to stand beside "Latest" in a thread, or AppShot's messages in the window: the cards leave them the bottom line.
  const narrow = width < (inThread ? 800 : 1200);
  // In a small window, the composer of the home screen comes before a message on two lines.
  const above = narrow && !inThread ? (height < 680 ? "bottom-14" : "bottom-20") : narrow || rest || unfolded ? "bottom-10" : "bottom-0";
  // The empty list still has padding. Switch the observer immediately when the last card goes away.
  useClearance(area, shown.length ? list : counter, inThread && !beside, above, shown.length);

  const toggle = (rest > 0 || unfolded) && (
    <button
      type="button"
      ref={counter}
      aria-expanded={unfolded}
      data-panel-approvals={overPanel || undefined}
      onClick={() => {
        setAll(!unfolded);
        if (!unfolded) resumeApprovals();
      }}
      className={cx(
        "yume-enter yume-press pointer-events-auto flex shrink-0 items-center gap-2 self-end rounded-full bg-cloud-warm px-3 py-1.5 text-xs font-medium text-ink shadow-[var(--shadow-ink-sm)] ring-1 ring-cloud-shade hover:bg-cloud-line",
        !inList && "absolute right-4 bottom-3",
      )}
    >
      {!unfolded && <span className="size-2 rounded-full bg-glow" aria-hidden />}
      {unfolded ? t.approvals.less : shown.length ? t.approvals.more(rest) : t.approvals.waiting(rest)}
    </button>
  );

  return (
    <div ref={area} className={inList ? undefined : cx("pointer-events-none inset-0", inThread ? "absolute" : "fixed", overPanel ? "z-[45]" : "z-10")}>
      <div
        ref={list}
        role="region"
        aria-label={t.approvals.label}
        aria-live="polite"
        className={cx(
          // Oldest at the bottom: a new card never moves the others. Asked for where there is no room, one still shows whole.
          "yume-scroll flex flex-col-reverse gap-2 overflow-y-auto px-3 *:pointer-events-auto",
          inList ? "max-h-[45vh] py-2" : cx("absolute right-1 max-h-[max(calc(100%-3.5rem),10rem)] w-[23rem] max-w-full pt-3 pb-4", above),
        )}
      >
        {shown.map((a) => (
          <Card key={a.requestId} approval={a} movedAt={movedAt} />
        ))}
        {inList && toggle}
      </div>
      {!inList && toggle}
    </div>
  );
}

export function useSize(ref: RefObject<HTMLElement | null>, parent = false) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = parent ? ref.current?.parentElement : ref.current;
    if (!el) return;
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, [ref, parent]);
  return size;
}

/** Keeps the end of the thread above the cards that cover it: `--approval-cards` pads the messages (ThreadView). */
function useClearance(area: RefObject<HTMLDivElement | null>, overlay: RefObject<HTMLElement | null>, covering: boolean, above: string, count: number) {
  // Folding can keep the same list and bottom offset. Remeasure when the count changes, before paint.
  useLayoutEffect(() => {
    const layer = area.current;
    const thread = layer?.parentElement;
    const element = overlay.current;
    if (!covering || !layer || !thread || !element) return;
    const measure = () => {
      // Both overlays are positioned relative to the layer. Ignore the counter’s entrance animation.
      thread.style.setProperty("--approval-cards", `${layer.clientHeight - element.offsetTop}px`);
    };
    // The follow observer watches the transcript including its padding. Changing that
    // padding inside a resize notification could resize a shallower observed element.
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    });
    measure();
    observer.observe(element);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      thread.style.removeProperty("--approval-cards");
    };
  }, [area, overlay, covering, above, count]);
}

/** Once a card is gone, those above slide down to its place. Tells when, so that a double click never answers the next one. */
function useCardMoves(area: RefObject<HTMLDivElement | null>, shown: PendingApproval[]) {
  const movedAt = useRef(-Infinity);
  const tops = useRef(new Map<string, number>());
  const ids = shown.map((a) => a.requestId).join();
  useLayoutEffect(() => {
    const cards = [...(area.current?.querySelectorAll<HTMLElement>("[data-card]") ?? [])];
    const next = new Map(cards.map((el) => [el.dataset.card!, el.getBoundingClientRect().top]));
    if ([...tops.current.keys()].some((id) => !next.has(id))) movedAt.current = performance.now();
    for (const el of cards) {
      const from = tops.current.get(el.dataset.card!);
      const shift = from === undefined ? 0 : from - el.getBoundingClientRect().top;
      if (shift && !prefersReducedMotion()) el.animate([{ transform: `translateY(${shift}px)` }, { transform: "none" }], { duration: 200, easing: "ease-out" });
    }
    tops.current = next;
  }, [area, ids]);
  return movedAt;
}

function Card({ approval, movedAt }: { approval: PendingApproval; movedAt: RefObject<number> }) {
  const t = useT();
  const { threadId, requestId } = approval;
  const thread = useApp((s) => s.threads.find((x) => x.id === threadId));
  const [shownAt] = useState(() => performance.now());
  const [busy, setBusy] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  // The whole command: the title cuts a long one.
  const asked = mcpInputOf(approval);
  const command = asked ? undefined : commandOf(approval.input);
  const purpose = purposeOf(approval);
  const ask = askOf(approval);
  const baku = useBakus((d) => d.bakus?.find((b) => b.threadId === threadId));
  // Only the user can do it, on the Baku's screen: nothing to answer from here.
  const handOver = ask?.kind === "hand_over";

  /** A card that just came or moved under the pointer takes no click yet. */
  const onSettled = (run: () => void) => () => clickCounts(Math.max(shownAt, movedAt.current), performance.now()) && run();

  const answer = async (decision: "allow" | "deny") => {
    // From the keyboard: the focus leaves with the buttons, back to the message box.
    const hadFocus = card.current?.contains(document.activeElement);
    setBusy(true);
    try {
      await respondApproval(threadId, requestId, decision);
    } catch (err) {
      setBusy(false);
      return showNotice(err instanceof Error ? err.message : String(err));
    }
    if (hadFocus && !modalOpen()) window.dispatchEvent(new CustomEvent(FOCUS_COMPOSER_EVENT));
  };
  const open = () => {
    closeModals();
    void selectThread(threadId);
  };

  return (
    <div
      ref={card}
      data-card={requestId}
      role="group"
      aria-label={thread?.title}
      className="yume-enter shrink-0 rounded-control bg-cloud-warm p-3 text-sm text-ink shadow-[var(--shadow-ink-sm)] ring-1 ring-glow/70"
    >
      <div className="flex items-center gap-2">
        {baku ? (
          <BakuFace look={baku.look} mood="asking" size={30} />
        ) : (
          <span className="grid size-6 shrink-0 place-items-center rounded-chip bg-glow/30">
            <IconShield width={14} height={14} />
          </span>
        )}
        <p className="min-w-0 flex-1 truncate font-medium" title={thread?.title}>
          {thread?.title}
        </p>
        <ContenderModel threadId={threadId} />
        <button
          type="button"
          onClick={onSettled(() => postponeApproval(requestId))}
          aria-label={t.approvals.later}
          title={t.approvals.later}
          className="yume-press grid size-6 shrink-0 place-items-center rounded-icon text-ink-mute hover:bg-cloud-line hover:text-ink"
        >
          <IconClose width={14} height={14} />
        </button>
      </div>
      {purpose && (
        <p className="mt-2 line-clamp-2 text-xs wrap-anywhere text-ink-soft" title={purpose}>
          {purpose}
        </p>
      )}
      {command ? (
        <pre className="yume-scroll mt-2 max-h-24 overflow-auto rounded-icon bg-night px-2.5 py-1.5 font-mono text-xs break-words whitespace-pre-wrap text-night-ink">
          <span className="text-glow select-none">$ </span>
          {command}
        </pre>
      ) : ask ? (
        <p className="mt-2 text-xs break-words text-ink-soft">
          <span className="font-medium text-ink">{t.baku.ask[ask.kind]}</span> {[ask.about, siteOf(ask)].filter(Boolean).join(" · ")}
        </p>
      ) : (
        <>
          <p className="mt-2 font-mono text-xs break-words text-ink-soft">{toolTitle(approval.title, t)}</p>
          {asked && <pre className="yume-scroll mt-1.5 max-h-24 overflow-auto rounded-icon bg-cloud px-2.5 py-1.5 font-mono text-xs break-words whitespace-pre-wrap text-ink-soft">{asked}</pre>}
        </>
      )}
      {/* The mouse leaves the focus where it was: in the middle of a message, typing goes on. */}
      <div className="mt-2.5 flex flex-wrap items-center justify-end gap-1.5" onMouseDown={(e) => e.preventDefault()}>
        <button type="button" onClick={onSettled(open)} className="mr-auto rounded-chip px-2.5 py-1 font-medium text-ink-soft hover:bg-cloud-line hover:text-ink pointer-coarse:py-2">
          {t.approvals.open}
        </button>
        {!handOver && (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={onSettled(() => void answer("deny"))}
              className="rounded-chip px-2.5 py-1 font-medium text-ink-soft ring-1 ring-cloud-shade hover:bg-cloud-line hover:text-ink disabled:opacity-60 pointer-coarse:px-4 pointer-coarse:py-2"
            >
              {t.message.deny}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={onSettled(() => void answer("allow"))}
              className="rounded-chip bg-sky px-3 py-1 font-medium text-white shadow-[var(--shadow-ink-sm)] disabled:opacity-60 pointer-coarse:px-4 pointer-coarse:py-2"
            >
              <span className="phone:hidden">{t.message.allowOnce}</span>
              <span className="hidden phone:inline">{t.message.allow}</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}
