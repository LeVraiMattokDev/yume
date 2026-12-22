import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cx } from "@yume/ui";
import type { Baku, Thread } from "@yume/protocol";
import { useT } from "../../i18n/index.ts";
import { inOrder } from "../../lib/baku.ts";
import { FOCUS_COMPOSER_EVENT } from "../../lib/shortcuts.ts";
import { hear, leaveMouse, makeBaku, openBaku, ROOM_VIEWS, showView, useBakus, type RoomView } from "../../state/bakus.ts";
import { openDen, setComposerDraft, useApp } from "../../state/store.ts";
import { ApprovalCards } from "../ApprovalCards.tsx";
import { openContextMenu, menuPoint, openMenuFrom } from "../ContextMenu.tsx";
import { Conversation, conversationMenu } from "../Conversation.tsx";
import { FilesTool } from "../FilesTool.tsx";
import { IconBack, IconChat, IconClock, IconFolder, IconMore, IconNote, IconPlus, IconScreen, IconSettings } from "../icons.tsx";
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

/** Narrower than this, the conversation and the panel take turns. */
const SIDE_BY_SIDE = 760;
/** Narrower than this, the names of the views do not fit in every language. */
const NAMED_VIEWS = 540;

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
  if (!baku) return null;
  return (
    <section className="flex h-full min-h-0 overflow-hidden rounded-panel bg-cloud text-ink shadow-[var(--shadow-ink-lg)]">
      <Dock current={baku} />
      <Inside key={baku.id} baku={baku} thread={thread} />
    </section>
  );
}

function Inside({ baku, thread }: { baku: Baku; thread: Thread }) {
  const t = useT();
  const view = useBakus((d) => d.view);
  const area = useRef<HTMLDivElement>(null);
  const width = useWidth(area);
  const split = useSplit("yume.bakuSplit", 0.42);
  const wide = width >= SIDE_BY_SIDE;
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
  // Something in the chat is for the user, who looks at another view.
  const news = chat ? null : mood === "asking" ? "asking" : unheard ? "unread" : null;
  const tabs = (
    <Segmented<RoomView>
      label={t.baku.room.show}
      value={shown}
      onChange={showView}
      options={views.map((id) => {
        const name = t.baku.room.views[id];
        const marked = id === "chat" && news;
        return {
          id,
          icon: marked ? <News asking={news === "asking"} /> : VIEW_ICONS[id],
          label: named ? name : null,
          name: marked ? `${name}, ${news === "asking" ? t.baku.status.asking : t.baku.unread}` : name,
          title: named ? undefined : name,
        };
      })}
    />
  );

  return (
    <div ref={area} className={cx("flex min-h-0 min-w-0 flex-1", !wide && "flex-col")}>
      {width > 0 && !wide && (
        <Header baku={baku} thread={thread}>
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
        <aside className={cx("flex min-h-0 min-w-0 flex-1 flex-col", wide && "min-w-[380px] border-l border-cloud-line")} aria-label={t.baku.room.views[shown]}>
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
    </div>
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

function Header({ baku, thread, children }: { baku: Baku; thread: Thread; children?: ReactNode }) {
  const t = useT();
  const { state, mood, status } = useBakuNow(baku);
  const menu = useBakuMenu();
  return (
    <header className="flex h-15 shrink-0 items-center gap-3 border-b border-cloud-line pr-3 pl-4">
      <BakuFace look={baku.look} mood={mood} size={42} />
      <div className="min-w-0 flex-1">
        <h1 title={baku.name} className="truncate font-display text-lg leading-tight font-medium">{baku.name}</h1>
        <StatusText mood={mood} className="text-xs text-ink-mute">
          {status}
        </StatusText>
      </div>
      {children}
      <Tooltip label={t.thread.more} side="bottom">
        <button
          type="button"
          aria-label={t.baku.actionsFor(baku.name)}
          onClick={(e) => openMenuFrom(e.currentTarget, baku.name, [...conversationMenu(thread, baku.name, t), { id: "sep-baku", separator: true }, ...menu(baku, state)])}
          className="yume-press grid size-9 shrink-0 place-items-center rounded-chip text-ink-soft hover:bg-cloud-line hover:text-ink data-[menu-open]:bg-cloud-line"
        >
          <IconMore width={18} height={18} />
        </button>
      </Tooltip>
    </header>
  );
}

/** The others, one click away, with what each is doing. */
function Dock({ current }: { current: Baku }) {
  const t = useT();
  const bakus = useBakus((d) => d.bakus) ?? [];
  return (
    <nav aria-label={t.baku.title} className="flex w-15 shrink-0 flex-col items-center gap-1 border-r border-cloud-line bg-cloud-warm py-3">
      <Tooltip label={t.baku.room.back} keys="Mod+Shift+D" side="bottom">
        <button type="button" onClick={openDen} aria-label={t.baku.room.back} className="yume-press grid size-9 shrink-0 place-items-center rounded-chip text-ink-soft hover:bg-cloud-line hover:text-ink">
          <IconBack width={18} height={18} />
        </button>
      </Tooltip>
      <span aria-hidden className="my-1 h-px w-7 shrink-0 bg-cloud-shade" />
      <ul className="flex min-h-0 w-full flex-col items-center gap-1.5 overflow-y-auto py-0.5 [scrollbar-width:none]">
        {inOrder(bakus).map((baku) => (
          <li key={baku.id} className="shrink-0">
            <DockFace baku={baku} here={baku.id === current.id} />
          </li>
        ))}
      </ul>
      <Tooltip label={t.baku.create} side="bottom">
        <button
          type="button"
          onClick={() => makeBaku()}
          aria-label={t.baku.create}
          className="yume-press mt-1 grid size-9 shrink-0 place-items-center rounded-full border border-dashed border-cloud-shade text-ink-mute hover:border-sky hover:text-sky-ink"
        >
          <IconPlus width={18} height={18} />
        </button>
      </Tooltip>
    </nav>
  );
}

function DockFace({ baku, here }: { baku: Baku; here: boolean }) {
  const t = useT();
  const { state, unheard, mood, status } = useBakuNow(baku);
  const menu = useBakuMenu();
  const face = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (here) face.current?.scrollIntoView({ block: "nearest" });
  }, [here]);
  const unread = unheard && !here;
  const dot = mood === "asking" || mood === "watching" ? "bg-glow" : unread ? "bg-sky" : mood === "busy" ? "bg-leaf" : null;
  const label = [baku.name, status, unread && t.baku.unread].filter(Boolean).join(", ");
  return (
    <Tooltip label={label} side="bottom">
      <button
        ref={face}
        type="button"
        onClick={() => openBaku(baku)}
        onContextMenu={(e) => {
          e.preventDefault();
          openContextMenu(menuPoint(e), baku.name, menu(baku, state), e.currentTarget);
        }}
        aria-current={here ? "page" : undefined}
        aria-label={label}
        className={cx("yume-press relative grid size-11 place-items-center rounded-control", here ? "bg-sky/16" : "hover:bg-cloud-line/70")}
      >
        <BakuFace look={baku.look} mood={mood} size={38} />
        {dot && <span aria-hidden className={cx("absolute right-0.5 bottom-0.5 size-3 rounded-full ring-2 ring-cloud-warm", dot)} />}
      </button>
    </Tooltip>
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
