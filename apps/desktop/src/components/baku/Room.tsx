import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cx } from "@yume/ui";
import type { Baku, Thread } from "@yume/protocol";
import { useLocale, useT } from "../../i18n/index.ts";
import { moment } from "../../lib/baku.ts";
import { usePhone } from "../../lib/phone.ts";
import type { ShareCardInput } from "../../lib/share-card.ts";
import { FOCUS_COMPOSER_EVENT } from "../../lib/shortcuts.ts";
import { hear, leaveMouse, ROOM_VIEWS, showView, useBakus, type RoomView } from "../../state/bakus.ts";
import { setComposerDraft, useApp } from "../../state/store.ts";
import { ApprovalCards } from "../ApprovalCards.tsx";
import { openMenuFrom } from "../ContextMenu.tsx";
import { Conversation, conversationMenu } from "../Conversation.tsx";
import { FilesTool } from "../FilesTool.tsx";
import { IconChat, IconClock, IconFolder, IconMore, IconNote, IconScreen, IconSettings, IconShare } from "../icons.tsx";
import { modelLabel } from "../ModelPicker.tsx";
import { BackButton } from "../PhoneShell.tsx";
import { Segmented } from "../Segmented.tsx";
import { SplitHandle, useSplit } from "../Splitter.tsx";
import { Tooltip } from "../Tooltip.tsx";
import { BakuFace } from "./BakuFace.tsx";
import { BakuFigure } from "./BakuFigure.tsx";
import { BakuSettings } from "./BakuSettings.tsx";
import { Memory } from "./Memory.tsx";
import { useBakuMenu } from "./menu.tsx";
import { StatusText, useBakuNow } from "./parts.tsx";
import { Routines } from "./Routines.tsx";
import { Screen } from "./Screen.tsx";

const ShareCardModal = lazy(() => import("../ShareCardModal.tsx").then((m) => ({ default: m.ShareCardModal })));

/** Narrower than this, the conversation and the panel take turns. */
const SIDE_BY_SIDE = 760;
/** Narrower than this, the names of the views do not fit in every language. */
const NAMED_VIEWS = 540;
/** Narrower than this, the views go under the name of the Baku: it would be cut. */
const ONE_LINE = 480;

const VIEW_ICONS: Record<RoomView, ReactNode> = {
  chat: <IconChat />,
  screen: <IconScreen />,
  routines: <IconClock />,
  memory: <IconNote />,
  files: <IconFolder />,
  settings: <IconSettings />,
};

/** The room of a Baku: what you tell each other on one side, its screen on the other. */
export function BakuRoom({ thread }: { thread: Thread }) {
  const baku = useBakus((d) => d.bakus?.find((b) => b.id === thread.bakuId));
  return baku ? <Room key={baku.id} baku={baku} thread={thread} /> : <BackButton className="bg-white/10 text-white" />;
}

function Room({ baku, thread }: { baku: Baku; thread: Thread }) {
  const t = useT();
  const view = useBakus((d) => d.view);
  const area = useRef<HTMLElement>(null);
  const width = useWidth(area);
  const split = useSplit("yume.bakuSplit", 0.42);
  // On its side, a phone is wide enough but far too low.
  const wide = !usePhone() && width >= SIDE_BY_SIDE;
  const chat = wide || view === "chat";
  const shown = wide && view === "chat" ? "screen" : view;
  const { unheard, mood } = useBakuNow(baku);

  // A message picked in the search is in the chat.
  const jumping = useApp((s) => s.jump?.threadId === thread.id);
  useEffect(() => {
    if (jumping && !chat) showView("chat");
  }, [jumping, chat]);

  const saidAt = useBakus((d) => d.states[baku.id]?.said?.at);
  useEffect(() => {
    const listen = () => chat && document.hasFocus() && hear(baku.id);
    listen();
    window.addEventListener("focus", listen);
    return () => window.removeEventListener("focus", listen);
  }, [baku.id, saidAt, chat]);

  useEffect(() => () => leaveMouse(baku.id), [baku.id]);

  const views = ROOM_VIEWS.filter((v) => v !== "chat" || !wide);
  const named = wide && width * (1 - split.value) >= NAMED_VIEWS;
  const stacked = width < ONE_LINE;
  // Something in the chat is for the user, who looks at another view.
  const news = chat ? null : mood === "asking" ? "asking" : unheard ? "unread" : null;
  const tabs = (
    <Segmented<RoomView>
      label={t.baku.room.show}
      value={shown}
      onChange={showView}
      className={cx(stacked && "flex w-full *:flex-auto")}
      options={views.map((id) => {
        const name = t.baku.room.views[id];
        const marked = id === "chat" && news;
        return {
          id,
          icon: marked ? <News asking={news === "asking"} /> : VIEW_ICONS[id],
          label: named || (stacked && id === shown) ? name : null,
          name: marked ? `${name}, ${news === "asking" ? t.baku.status.asking : t.baku.unread}` : name,
          title: named ? undefined : name,
        };
      })}
    />
  );

  return (
    <section ref={area} className={cx("flex h-full min-h-0 overflow-hidden rounded-panel chat-sheet bg-cloud text-ink shadow-[var(--shadow-ink-lg)]", !wide && "flex-col")}>
      {width > 0 && !wide && (
        <Header baku={baku} thread={thread} stacked={stacked}>
          {tabs}
        </Header>
      )}
      {width > 0 && chat && (
        <div className="flex min-h-0 min-w-[340px] flex-1 flex-col" style={wide ? { flex: `0 1 ${split.value * 100}%` } : undefined}>
          {wide && <Header baku={baku} thread={thread} />}
          <Conversation thread={thread} agentName={baku.name} placeholder={t.baku.room.ask(baku.name)} empty={<Hello baku={baku} />} />
        </div>
      )}
      {width > 0 && wide && <SplitHandle axis="x" container={area} split={split} label={t.baku.room.resize} />}
      {width > 0 && (wide || !chat) && (
        <aside className={cx("bg-cloud flex min-h-0 min-w-0 flex-1 flex-col", wide && "min-w-[380px] border-l border-cloud-line")} aria-label={t.baku.room.views[shown]}>
          {wide && <div className="flex h-15 shrink-0 items-center border-b border-cloud-line px-4">{tabs}</div>}
          <div key={shown} className="yume-tool-in relative min-h-0 flex-1">
            {shown === "screen" ? (
              <Screen baku={baku} />
            ) : shown === "routines" ? (
              <Routines baku={baku} />
            ) : shown === "memory" ? (
              <Memory baku={baku} />
            ) : shown === "files" ? (
              <FilesTool thread={thread} />
            ) : (
              <BakuSettings baku={baku} />
            )}
            {!wide && <ApprovalCards place="thread" />}
          </div>
        </aside>
      )}
    </section>
  );
}

function News({ asking }: { asking: boolean }) {
  return (
    <span className="relative">
      <IconChat width={14} height={14} />
      <span aria-hidden className={cx("absolute -top-1 -right-1 size-2.5 rounded-full ring-2 ring-cloud", asking ? "bg-glow" : "bg-sky")} />
    </span>
  );
}

function useWidth(ref: React.RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    setWidth(el.clientWidth);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

function Header({ baku, thread, stacked, children }: { baku: Baku; thread: Thread; stacked?: boolean; children?: ReactNode }) {
  const t = useT();
  const locale = useLocale();
  const providers = useApp((s) => s.providers);
  const { state, mood, status } = useBakuNow(baku);
  const menu = useBakuMenu();
  const [shareInput, setShareInput] = useState<ShareCardInput | null>(null);

  const openShare = () => {
    const { provider, model } = modelLabel(providers, thread, t);
    setShareInput({
      kind: "bakus",
      mode: "single",
      baku: {
        id: baku.id,
        name: baku.name,
        look: baku.look,
        mood,
        status,
        job: baku.job,
        agentLabel: model ? `${provider} · ${model}` : provider,
        nextRunLabel: state?.nextRunAt ? moment(state.nextRunAt, locale) : null,
      },
    });
  };

  return (
    <header className="baku-header bg-cloud shrink-0 border-b border-cloud-line">
      <div className="flex h-15 items-center gap-3 pr-3 pl-5 phone:gap-2 phone:pl-2">
        <BackButton className="text-ink-soft" />
        <BakuFace look={baku.look} mood={mood} size={42} />
        <div className="min-w-0 flex-1">
          <h1 title={baku.name} className="truncate font-display text-lg leading-tight font-medium">{baku.name}</h1>
          <StatusText mood={mood} className="text-xs text-ink-mute">
            {status}
          </StatusText>
        </div>
        {!stacked && children}
        <Tooltip label={t.thread.more} side="bottom">
          <button
            type="button"
            aria-label={t.baku.actionsFor(baku.name)}
            onClick={(e) =>
              openMenuFrom(e.currentTarget, baku.name, [
                ...conversationMenu(thread, baku.name, t),
                { id: "share", label: t.share.card, icon: <IconShare width={16} height={16} />, onSelect: openShare },
                { id: "sep-baku", separator: true },
                ...menu(baku, state),
              ])
            }
            className="yume-press grid size-9 shrink-0 place-items-center rounded-chip text-ink-soft hover:bg-cloud-line hover:text-ink data-[menu-open]:bg-cloud-line"
          >
            <IconMore width={18} height={18} />
          </button>
        </Tooltip>
      </div>
      {stacked && <div className="px-3 pb-2.5">{children}</div>}
      {shareInput && (
        <Suspense fallback={null}>
          <ShareCardModal input={shareInput} onClose={() => setShareInput(null)} />
        </Suspense>
      )}
    </header>
  );
}

/** How long it waves when it introduces itself: twice. */
const WAVE_MS = 5600;

/** Before the first message: who it is, and a few things to ask. */
function Hello({ baku }: { baku: Baku }) {
  const t = useT();
  const [waving, setWaving] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setWaving(false), WAVE_MS);
    return () => clearTimeout(timer);
  }, []);
  const { begin, compare, routine, check } = t.baku.room.ideas;
  const ideas = baku.job.trim() ? [begin, routine, check] : [compare, routine, check];
  const draft = useApp((s) => s.drafts[baku.threadId]?.text.trim());
  return (
    <div className="flex flex-col items-center pt-4 text-center">
      <BakuFigure look={baku.look} mood={waving ? "asking" : "awake"} size={168} curious className="baku-arrive" />
      <h2 className="mt-4 font-display text-xl font-medium">{t.baku.room.hello(baku.name)}</h2>
      <p className="mt-1.5 max-w-[44ch] text-sm text-ink-soft">{baku.job.trim() || t.baku.room.helloText}</p>
      <ul className="mt-6 w-full max-w-[420px] space-y-2">
        {ideas.map((idea) => (
          <li key={idea}>
            <button
              type="button"
              onClick={() => {
                setComposerDraft(baku.threadId, { text: [draft, idea].filter(Boolean).join("\n") });
                window.dispatchEvent(new CustomEvent(FOCUS_COMPOSER_EVENT));
              }}
              className="yume-press w-full rounded-control bg-cloud-warm px-4 py-2.5 text-left text-sm text-ink-soft ring-1 ring-cloud-shade hover:bg-cloud-line hover:text-ink"
            >
              {idea}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
