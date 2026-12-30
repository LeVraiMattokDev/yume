import { AgentMark } from "../AgentMark.tsx";
import { Suspense, lazy, useState, type ReactNode } from "react";
import { cx } from "@yume/ui";
import type { Baku } from "@yume/protocol";
import { useLocale, useT } from "../../i18n/index.ts";
import { askOf, inOrder, moment, moodOf, plainText, siteOf, statusOf, TEMPLATES } from "../../lib/baku.ts";
import type { ShareCardInput } from "../../lib/share-card.ts";
import { getBakus, loadBakus, makeBaku, openBaku, useBakus, useShot } from "../../state/bakus.ts";
import { attempt, getState, useApp } from "../../state/store.ts";
import { IconAlert, IconClock, IconMore, IconPlus, IconShare } from "../icons.tsx";
import { modelLabel } from "../ModelPicker.tsx";
import { menuPoint, openContextMenu, openMenuFrom } from "../ContextMenu.tsx";
import { Tooltip } from "../Tooltip.tsx";
import { BakuFace } from "./BakuFace.tsx";
import { BakuFigure } from "./BakuFigure.tsx";
import { DreamSky, StatusText, useBakuNow } from "./parts.tsx";
import { useBakuMenu } from "./menu.tsx";

const ShareCardModal = lazy(() => import("../ShareCardModal.tsx").then((m) => ({ default: m.ShareCardModal })));

/** Every Baku at a glance: what it looks at, what it last said, when it wakes up next. */
export function Den() {
  const t = useT();
  const bakus = useBakus((d) => d.bakus);
  const approvals = useApp((s) => s.approvals);
  const waiting = new Set(approvals.map((a) => a.threadId));
  const browser = useBakus((d) => d.browser);
  const loadError = useBakus((d) => d.loadError);
  const [shareInput, setShareInput] = useState<ShareCardInput | null>(null);

  const openSquadShare = () => {
    if (!bakus?.length) return;
    const { states: curStates } = getBakus();
    const { threads, approvals, providers } = getState();
    setShareInput({
      kind: "bakus",
      mode: "squad",
      bakus: inOrder(bakus).map((baku) => {
        const thread = threads.find((th) => th.id === baku.threadId);
        const asking = approvals.some((a) => a.threadId === baku.threadId);
        const st = curStates[baku.id];
        const mood = moodOf(st, thread, asking);
        const status = statusOf(mood, st, t);
        const agent = thread ? modelLabel(providers, { providerId: thread.providerId, model: thread.model }, t) : null;
        return {
          id: baku.id,
          name: baku.name,
          look: baku.look,
          mood,
          status,
          job: baku.job,
          agentLabel: agent ? agent.provider : "",
          active: mood !== "asleep",
        };
      }),
    });
  };

  if (!bakus) {
    return loadError ? (
      <div className="mx-auto max-w-[760px] px-6 pt-10">
        <Reload action={t.common.retry}>
          {t.baku.loadFailed} <span className="text-ink-mute">{loadError}</span>
        </Reload>
      </div>
    ) : null;
  }

  return (
    <section className="yume-scroll-sky h-full overflow-y-auto px-6 pb-10">
      <header className="mx-auto flex max-w-[1180px] items-end gap-4 pt-5 pb-6 text-white">
        <div className="min-w-0 flex-1">
          <h1 className="flex flex-wrap items-baseline gap-2.5 font-display text-3xl font-normal">
            {t.baku.title}
            <span lang="ja" aria-hidden className="font-sans text-xl text-white/65">
              獏
            </span>
            <span className="self-center rounded-full bg-white/16 px-2 py-0.5 font-sans text-2xs font-medium">{t.baku.beta}</span>
            {bakus.length > 0 && <SquadCountPill bakus={bakus} />}
          </h1>
          <p className="mt-1 text-sm text-white/85">{t.baku.tagline}</p>
        </div>
        {bakus.length > 0 && (
          <div className="flex shrink-0 items-center gap-2">
            <Tooltip label={t.share.card} side="bottom">
              <button
                type="button"
                onClick={openSquadShare}
                aria-label={t.share.card}
                className="yume-press grid size-10 place-items-center rounded-control bg-white/16 text-white hover:bg-white/24"
              >
                <IconShare width={18} height={18} />
              </button>
            </Tooltip>
            <button
              type="button"
              onClick={() => makeBaku()}
              className="yume-press flex items-center gap-1.5 rounded-control bg-cloud py-2.5 pr-4 pl-3 text-sm font-medium text-ink shadow-[var(--shadow-ink-sm)] hover:-translate-y-px"
            >
              <IconPlus width={18} height={18} className="text-sky-ink" />
              {t.baku.create}
            </button>
          </div>
        )}
      </header>
      <div className="mx-auto max-w-[1180px]">
        {!browser && <NoBrowser />}
        {bakus.length === 0 ? (
          <FirstBaku />
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(264px,1fr))] gap-5">
            {inOrder(bakus).sort((a, b) => Number(waiting.has(b.threadId)) - Number(waiting.has(a.threadId))).map((baku) => (
              <li key={baku.id} className="yume-enter min-w-0">
                <Card baku={baku} />
              </li>
            ))}
          </ul>
        )}
      </div>
      {shareInput && (
        <Suspense fallback={null}>
          <ShareCardModal input={shareInput} onClose={() => setShareInput(null)} />
        </Suspense>
      )}
    </section>
  );
}

/** Isolated so state ticks on individual Bakus do not re-render the whole Den grid. */
function SquadCountPill({ bakus }: { bakus: Baku[] }) {
  const t = useT();
  const states = useBakus((d) => d.states);
  const activeCount = useApp((s) => {
    let count = 0;
    for (const baku of bakus) {
      const thread = s.threads.find((th) => th.id === baku.threadId);
      const asking = s.approvals.some((a) => a.threadId === baku.threadId);
      if (moodOf(states[baku.id], thread, asking) !== "asleep") count++;
    }
    return count;
  });
  return <span className="self-center rounded-full bg-white/14 px-2.5 py-0.5 font-sans text-2xs font-medium text-white/90">{t.baku.squadCount(bakus.length, activeCount)}</span>;
}

function Card({ baku }: { baku: Baku }) {
  const t = useT();
  const locale = useLocale();
  const { thread, state, unheard, mood, status } = useBakuNow(baku);
  const providers = useApp((s) => s.providers);
  const shot = useShot(baku.id);
  const menu = useBakuMenu();
  const agent = thread && modelLabel(providers, { providerId: thread.providerId, model: thread.model }, t);
  const said = state?.said && plainText(state.said.text);
  const request = useApp((s) => s.approvals.find((a) => a.threadId === baku.threadId));
  const ask = request && askOf(request);

  return (
    <article
      onContextMenu={(e) => {
        e.preventDefault();
        openContextMenu(menuPoint(e), baku.name, menu(baku, state), e.currentTarget);
      }}
      className="group relative flex h-full flex-col overflow-hidden rounded-2xl border border-cloud-line bg-cloud text-ink shadow-[var(--shadow-ink-sm)] transition-transform duration-200 focus-within:-translate-y-1 hover:-translate-y-1"
    >
      <button type="button" onClick={() => openBaku(baku)} title={baku.name} aria-label={[baku.name, status, unheard && t.baku.unread].filter(Boolean).join(", ")} className="absolute inset-0 z-10 rounded-panel focus-visible:outline-offset-[-3px]" />
      <div className="relative aspect-[16/9] overflow-hidden bg-night">
        <DreamSky coat={baku.look.coat} />
        {/* Asleep, it dreams of its last page. */}
        {shot && <img src={shot} alt="" className={cx("relative size-full object-cover object-top transition-opacity duration-300", mood === "asleep" && "opacity-40")} />}
        <StatusText mood={mood} className="absolute top-3 right-3 max-w-[calc(100%-1.5rem)] rounded-full bg-cloud/95 px-2.5 py-1 text-2xs font-medium text-ink-soft shadow-[var(--shadow-ink-sm)]">
          {status}
        </StatusText>
      </div>
      <div className="relative flex flex-1 flex-col px-5 pt-2.5 pb-4">
        <div className="flex items-end gap-3">
          <BakuFigure look={baku.look} mood={mood} size={100} className="-mt-18 -ml-1.5 text-white" />
          <h2 className="min-w-0 flex-1 truncate pb-1 font-display text-lg font-medium">{baku.name}</h2>
          <button
            type="button"
            onClick={(e) => openMenuFrom(e.currentTarget, baku.name, menu(baku, state))}
            aria-label={t.baku.actionsFor(baku.name)}
            className="relative z-20 mb-1 grid size-7 shrink-0 place-items-center rounded-chip text-ink-mute opacity-0 group-hover:opacity-100 hover:bg-cloud-line hover:text-ink focus-visible:opacity-100 data-[menu-open]:bg-cloud-line data-[menu-open]:opacity-100 pointer-coarse:opacity-100 phone:size-9"
          >
            <IconMore width={16} height={16} />
          </button>
        </div>
        <p className={cx("mt-1.5 line-clamp-3 min-h-[3.9em] text-sm wrap-anywhere", ask ? "text-ink-soft" : said ? (unheard ? "font-medium text-ink" : "text-ink-soft") : "text-ink-mute")}>
          {ask ? (
            <>
              <span className="block font-medium text-ink">{t.baku.ask[ask.kind]}</span>
              {[ask.about, siteOf(ask)].filter(Boolean).join(" · ")}
            </>
          ) : (
            <>
              {unheard && <span aria-hidden className="mr-1.5 inline-block size-2 rounded-full bg-sky-ink align-[0.08em]" />}
              {said || baku.job || t.baku.noJob}
            </>
          )}
        </p>
        <p className="mt-auto flex items-center gap-1.5 pt-3 text-xs text-ink-mute">
          {state?.nextRunAt ? (
            <span className="flex shrink-0 items-center gap-1.5" title={t.baku.nextRun}>
              <IconClock width={14} height={14} />
              {moment(state.nextRunAt, locale)}
            </span>
          ) : null}
          <span className="ml-auto truncate">{thread && <AgentMark id={thread.providerId} size={14} />} {agent?.provider}</span>
        </p>
      </div>
    </article>
  );
}

/** Nothing here yet: who the Bakus are, and what they are good at. */
function FirstBaku() {
  const t = useT();
  return (
    <div className="flex flex-col items-center pt-4 text-center text-white">
      <div className="flex items-end" aria-hidden>
        <BakuFigure look={{ coat: "rose", mark: "star" }} mood="asleep" size={124} className="mr-2" />
        <BakuFigure look={{ coat: "indigo", mark: "moon" }} curious size={190} className="z-10" />
        <BakuFigure look={{ coat: "amber", mark: "leaf" }} mood="busy" size={130} />
      </div>
      <h2 className="mt-5 font-display text-2xl font-normal">{t.baku.first.title}</h2>
      <p className="mt-2 max-w-[52ch] text-sm leading-relaxed text-balance text-white/90">{t.baku.first.text}</p>
      <button
        type="button"
        onClick={() => makeBaku()}
        className="yume-press mt-5 flex items-center gap-2 rounded-control bg-cloud py-3 pr-5 pl-4 font-medium text-ink shadow-[var(--shadow-ink)] hover:-translate-y-px"
      >
        <IconPlus className="text-sky-ink" />
        {t.baku.first.create}
      </button>
      <ul className="mt-9 grid w-full max-w-[860px] grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3">
        {TEMPLATES.map(({ id, look }) => (
          <li key={id}>
            <button
              type="button"
              onClick={() => makeBaku(id)}
              className="yume-press flex size-full items-start gap-3 rounded-bubble bg-cloud/95 p-3.5 text-left text-ink shadow-[var(--shadow-ink-sm)] hover:-translate-y-px hover:bg-cloud"
            >
              <BakuFace look={look} size={42} />
              <span className="min-w-0">
                <span className="block text-sm font-medium">{t.baku.templates[id].name}</span>
                <span className="block text-xs text-ink-mute">{t.baku.templates[id].hint}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A Baku needs a browser of the Chrome family; Yume uses the one installed and never ships its own. */
export function NoBrowser() {
  const t = useT();
  return <Reload action={t.noAgent.checkAgain}>{t.baku.noBrowser}</Reload>;
}

/** Something is missing: says what, and reads the list again. */
function Reload({ action, children }: { action: string; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  return (
    <div role="alert" className="mb-5 flex items-center gap-3 rounded-bubble bg-cloud px-4 py-3 text-sm text-ink shadow-[var(--shadow-ink-sm)]">
      <IconAlert className="shrink-0 text-ember-ink" />
      <p className="min-w-0 flex-1 text-ink-soft">{children}</p>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          attempt(loadBakus().finally(() => setBusy(false)));
        }}
        className="yume-press shrink-0 rounded-chip px-2.5 py-1.5 font-medium text-sky-ink hover:bg-sky/8 disabled:opacity-60"
      >
        {action}
      </button>
    </div>
  );
}
