import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode, type RefObject } from "react";
import { StreamingMark, cx } from "@yume/ui";
import type { Baku, BakuDialog, BakuInput, BakuState, BakuTab, Message } from "@yume/protocol";
import { useT } from "../../i18n/index.ts";
import { addressOrSearch, askOf, toolTitle } from "../../lib/baku.ts";
import { buttonOf, keyInput, modifiersOf, pointIn, slideOf } from "../../lib/baku-input.ts";
import { displayUrl } from "../../lib/browser-url.ts";
import { hasMod, kbd } from "../../lib/kbd.ts";
import { touchOnly } from "../../lib/phone.ts";
import { isTypingTarget } from "../../lib/shortcuts.ts";
import { takeMouse, useBakus, useShot } from "../../state/bakus.ts";
import { attempt, call, onDaemonEvent, respondApproval, useApp, useHere } from "../../state/store.ts";
import { IconBack, IconClose, IconExternal, IconForward, IconHand, IconRefresh } from "../icons.tsx";
import { Tooltip } from "../Tooltip.tsx";
import { COATS } from "./BakuFace.tsx";
import { BakuFigure } from "./BakuFigure.tsx";
import { NoBrowser } from "./Den.tsx";
import { DreamSky, useBakuNow } from "./parts.tsx";

/** Its browser, live, on the night of its dreams: the Baku looks over the window and says what it does. */
export function Screen({ baku }: { baku: Baku }) {
  const { thread, state, mood } = useBakuNow(baku);
  const browser = useBakus((d) => d.browser);
  const held = state?.holder === "user";
  // The mouse and the address bar are the Baku's while it works.
  const free = held || thread?.status !== "running";
  // A real window has the shape the user gives it.
  const [ratio, setRatio] = useState(1.6);

  return (
    <div className="relative h-full overflow-hidden [container-type:size]">
      <DreamSky coat={baku.look.coat} />
      <div
        // With little height the window comes first: the Baku leaves while the user types on a phone, and sits beside it on a phone on its side.
        className="relative mx-auto flex h-full w-(--window) flex-col justify-center [--above:14.75rem] in-data-keyboard:[--above:8.25rem] short:w-auto short:flex-row short:items-center short:gap-3 short:px-4 short:[--above:5.75rem]"
        style={{ "--window": `min(100cqw - 2rem, (100cqh - var(--above) - ${browser ? 0 : 5.5}rem) * ${ratio})` } as CSSProperties}
      >
        <div className="short:min-w-0 short:flex-1">
          {!browser && <NoBrowser />}
          <div className="flex items-end gap-3 px-2 short:items-center">
            {/* Sitting on the window, its paws over the edge. */}
            <BakuFigure look={baku.look} mood={mood} size={124} curious className="z-10 -mb-2 text-white in-data-keyboard:hidden!" />
            <Bubble baku={baku} state={state} />
          </div>
        </div>
        <div className={cx("relative overflow-hidden rounded-control bg-cloud shadow-[var(--shadow-ink-lg)] transition-shadow short:w-(--window) short:shrink-0", held && "ring-3 ring-glow")}>
          {state && state.tabs.length > 1 && <Tabs baku={baku} tabs={state.tabs} active={state.activeTab} disabled={!free} />}
          <AddressBar baku={baku} state={state} disabled={!free || !browser} />
          <Page baku={baku} state={state} held={held} free={free} ratio={ratio} onRatio={setRatio} />
        </div>
      </div>
    </div>
  );
}

/** What it is doing now, and who has the mouse. */
function Bubble({ baku, state }: { baku: Baku; state: BakuState | undefined }) {
  const t = useT();
  const { mood, status } = useBakuNow(baku);
  const step = useApp((s) => currentStep(s.messages[baku.threadId]));
  const turn = useApp((s) => s.approvals.find((a) => a.threadId === baku.threadId && askOf(a)?.kind === "hand_over"));
  const available = useBakus((d) => d.browser !== null);
  const held = state?.holder === "user";
  const signin = state?.browser === "signin";
  const words = turn ? askOf(turn)!.about : signin ? t.baku.screen.signinHint : held ? t.baku.screen.yours : mood === "busy" && step ? toolTitle(step, t) : status;

  return (
    <div className="mb-3 flex min-w-0 flex-1 items-center gap-3 @max-[480px]:flex-wrap @max-[480px]:gap-2 short:flex-wrap short:gap-2">
      {mood !== "asleep" && (
        <p
          // Not each step of its work: the conversation tells the outcome.
          role={mood === "busy" ? undefined : "status"}
          title={words}
          className="relative min-w-0 rounded-bubble rounded-bl-icon bg-cloud px-3.5 py-2 text-sm wrap-anywhere text-ink shadow-[var(--shadow-ink-sm)] in-data-keyboard:hidden"
        >
          <span className="line-clamp-2 phone:line-clamp-none">{words}</span>
        </p>
      )}
      <div className="ml-auto shrink-0">
        {signin ? (
          <Action onClick={() => attempt(call("bakus.signIn", { bakuId: baku.id, open: false }))}>{t.baku.screen.signinDone}</Action>
        ) : held ? (
          turn ? (
            <Action onClick={() => attempt(respondApproval(baku.threadId, turn.requestId, "allow"))}>{t.baku.ask.done}</Action>
          ) : (
            <Action onClick={() => attempt(call("bakus.hold", { bakuId: baku.id, holder: "baku" }))}>{t.baku.screen.give}</Action>
          )
        ) : (
          available && (
            <button
              type="button"
              disabled={state?.browser === "starting"}
              onClick={() => attempt(takeMouse(baku.id))}
              className="yume-press flex items-center gap-1.5 rounded-control bg-cloud py-2 pr-3.5 pl-2.5 text-sm font-medium text-ink shadow-[var(--shadow-ink-sm)] hover:-translate-y-px disabled:translate-y-0 disabled:opacity-60"
            >
              <IconHand width={17} height={17} className="text-sky-ink" />
              {t.baku.screen.take}
            </button>
          )
        )}
      </div>
    </div>
  );
}

function Action({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="yume-press rounded-control bg-glow px-4 py-2 text-sm font-semibold text-night-deep shadow-[var(--shadow-ink-sm)] hover:-translate-y-px">
      {children}
    </button>
  );
}

/** The latest thing it did in the turn under way. */
function currentStep(messages: Message[] | undefined): string | null {
  const last = messages?.at(-1);
  if (last?.role !== "assistant" || last.state !== "streaming") return null;
  const tool = last.parts.findLast((p) => p.kind === "tool");
  return tool?.kind === "tool" ? tool.title : null;
}

function Tabs({ baku, tabs, active, disabled }: { baku: Baku; tabs: BakuTab[]; active: string | null; disabled: boolean }) {
  const t = useT();
  const act = (tabId: string, action: "show" | "close") => attempt(call("bakus.tab", { bakuId: baku.id, tabId, action }));
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.querySelector("[aria-current]")?.parentElement!.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);
  return (
    <ul ref={list} className="flex gap-1 overflow-x-auto bg-cloud-line/70 px-1.5 pt-1.5 [scrollbar-width:none]">
      {tabs.map((tab) => {
        const front = tab.id === active;
        const title = tab.title || t.baku.screen.emptyTab;
        return (
          <li key={tab.id} className={cx("group flex max-w-[180px] min-w-[72px] flex-1 items-center rounded-t-chip", front ? "bg-cloud text-ink" : "text-ink-mute hover:bg-cloud/50")}>
            <button type="button" disabled={disabled} onClick={() => act(tab.id, "show")} aria-current={front ? "page" : undefined} title={title} className="min-w-0 flex-1 truncate py-1.5 pl-2.5 text-left text-xs">
              {title}
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => act(tab.id, "close")}
              aria-label={t.baku.screen.closeTab(title)}
              className="mr-1 grid size-5 shrink-0 place-items-center rounded-icon hover:bg-cloud-shade disabled:invisible"
            >
              <IconClose width={12} height={12} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function AddressBar({ baku, state, disabled }: { baku: Baku; state: BakuState | undefined; disabled: boolean }) {
  const t = useT();
  const here = useHere();
  const current = state?.tabs.find((tab) => tab.id === state.activeTab)?.url;
  const address = !current || current === "about:blank" ? "" : displayUrl(current);
  const [typed, setTyped] = useState<string | null>(null);
  const off = state?.browser !== "on";
  const go = (to: "back" | "forward" | "reload" | { url: string }) => attempt(call("bakus.go", { bakuId: baku.id, to }, 60_000));

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!typed?.trim()) return;
    go({ url: addressOrSearch(typed) });
    setTyped(null);
    (document.activeElement as HTMLElement | null)?.blur();
  };

  return (
    <form onSubmit={submit} className="flex items-center gap-0.5 border-b border-cloud-line px-1.5 py-1.5">
      <NavButton label={t.browser.back} disabled={disabled || off} onClick={() => go("back")}>
        <IconBack width={15} height={15} />
      </NavButton>
      <NavButton label={t.browser.forward} disabled={disabled || off} onClick={() => go("forward")}>
        <IconForward width={15} height={15} />
      </NavButton>
      <NavButton label={t.browser.reload} disabled={disabled || off} onClick={() => go("reload")}>
        <IconRefresh width={15} height={15} />
      </NavButton>
      <input
        value={typed ?? address}
        onChange={(e) => setTyped(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={() => setTyped(null)}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          e.currentTarget.blur();
        }}
        disabled={disabled}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        aria-label={t.baku.screen.address}
        placeholder={t.baku.screen.addressHint}
        className="mx-1 h-7 min-w-0 flex-1 rounded-full bg-cloud-line/70 px-3 text-xs text-ellipsis text-ink outline-none placeholder:text-ink-mute focus:bg-cloud-warm focus:ring-2 focus:ring-sky/30 disabled:text-ink-mute"
      />
      {here && (
        <NavButton label={t.baku.screen.byHand} disabled={state?.browser === "signin"} onClick={() => attempt(call("bakus.signIn", { bakuId: baku.id, open: true }, 60_000))}>
          <IconExternal width={15} height={15} />
        </NavButton>
      )}
    </form>
  );
}

function NavButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip label={label} side="bottom">
      <button
        type="button"
        disabled={disabled}
        onClick={onClick}
        aria-label={label}
        className="yume-press grid size-7 shrink-0 place-items-center rounded-chip text-ink-soft hover:bg-cloud-line hover:text-ink disabled:pointer-events-none disabled:opacity-40"
      >
        {children}
      </button>
    </Tooltip>
  );
}

type PageProps = { baku: Baku; state: BakuState | undefined; held: boolean; free: boolean; ratio: number; onRatio: (ratio: number) => void };

function Page({ baku, state, held, free, ratio, onRatio }: PageProps) {
  const t = useT();
  const picture = useRef<HTMLImageElement>(null);
  const live = useRef(false);
  const [seen, setSeen] = useState(false);
  const [pointer, setPointer] = useState<{ x: number; y: number; clicks: number } | null>(null);
  const connected = useApp((s) => s.connection.state === "open");
  const shot = useShot(baku.id);
  const browser = state?.browser ?? "off";
  const blank = browser === "on" && state?.tabs.find((tab) => tab.id === state.activeTab)?.url === "about:blank";

  const show = (src: string) => {
    if (!picture.current) return;
    picture.current.src = src;
    setSeen(true);
  };
  const showRef = useRef(show);
  showRef.current = show;

  useEffect(() => {
    if (!connected) return;
    const off = onDaemonEvent((e) => {
      if (e.type === "baku.frame" && e.bakuId === baku.id) {
        live.current = true;
        showRef.current(`data:image/jpeg;base64,${e.data}`);
      } else if (e.type === "baku.pointer" && e.bakuId === baku.id) {
        setPointer((p) => ({ x: e.x, y: e.y, clicks: (p?.clicks ?? 0) + (e.click ? 1 : 0) }));
      }
    });
    void call("bakus.watch", { bakuId: baku.id, on: true }).catch(() => {});
    return () => {
      off();
      live.current = false;
      void call("bakus.watch", { bakuId: baku.id, on: false }).catch(() => {});
    };
  }, [baku.id, connected]);

  useEffect(() => {
    if (browser !== "on") live.current = false;
    if (shot && !live.current) showRef.current(shot);
  }, [shot, browser]);

  return (
    <div className="relative overflow-hidden" style={{ aspectRatio: ratio }}>
      {(!seen || browser !== "on") && (
        <div className="absolute -inset-px">
          <DreamSky coat={baku.look.coat} />
        </div>
      )}
      <img
        ref={picture}
        alt={t.baku.screen.live(baku.name)}
        draggable={false}
        hidden={!seen}
        onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => onRatio(naturalWidth / naturalHeight)}
        className={cx("relative size-full transition-[filter,opacity] duration-300 select-none", browser !== "on" && "opacity-20 blur-xs")}
      />
      {blank && <p className="absolute inset-0 grid place-items-center bg-cloud-warm text-sm text-ink-mute">{t.baku.screen.emptyTab}</p>}
      {pointer && browser === "on" && !held && !blank && <Cursor baku={baku} {...pointer} />}
      {held && browser === "on" && !state?.dialog && <Hands bakuId={baku.id} picture={picture} label={t.baku.screen.hands(baku.name, kbd("Mod+Shift+D"))} />}
      {browser === "starting" ? (
        <Veil title={t.baku.screen.starting} mark />
      ) : browser === "signin" ? (
        <Veil title={t.baku.screen.signin} note={t.baku.screen.signinHint} />
      ) : browser === "off" ? (
        <Veil title={t.baku.screen.asleep(baku.name)} note={t.baku.screen.asleepHint} />
      ) : (
        state?.dialog && <Dialog key={state.dialog.message} baku={baku} dialog={state.dialog} disabled={!free} />
      )}
    </div>
  );
}

/** Words over a screen with nothing to show. */
function Veil({ title, note, mark }: { title: string; note?: string; mark?: boolean }) {
  return (
    <div className="absolute inset-0 grid place-content-center justify-items-center gap-1 bg-night/40 px-6 text-center text-white">
      {mark && <StreamingMark label="" className="mb-1" />}
      <p className="font-display text-lg font-medium">{title}</p>
      {note && <p className="text-sm text-white/80">{note}</p>}
    </div>
  );
}

/** Where the Baku points, in the color of its coat. */
function Cursor({ baku, x, y, clicks }: { baku: Baku; x: number; y: number; clicks: number }) {
  const coat = COATS[baku.look.coat];
  return (
    <div aria-hidden className="pointer-events-none absolute z-10 transition-[left,top] duration-300 ease-out" style={{ left: `${x * 100}%`, top: `${y * 100}%` }}>
      {clicks > 0 && <span key={clicks} className="baku-ripple absolute size-9 -translate-1/2 rounded-full border-2" style={{ borderColor: coat.base }} />}
      <svg width="20" height="22" viewBox="0 0 20 22" className="drop-shadow-[0_1px_2px_rgb(0_0_0/0.35)]">
        <path d="M2 1.8v15.4l4.4-3.8 2.9 6.3 3-1.4-2.9-6.1 5.9-.5z" fill={coat.base} stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" />
      </svg>
      <span className="absolute top-5 left-4 rounded-full px-2 py-0.5 text-2xs font-medium whitespace-nowrap text-white" style={{ backgroundColor: coat.shade }}>
        {baku.name}
      </span>
    </div>
  );
}

const MOVE_MS = 40;

/** Holds back what comes faster than the screen can show; `flush` sends at once what waits. */
function pace(send: (input: BakuInput) => void) {
  let waiting: BakuInput | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (waiting) send(waiting);
    waiting = null;
  };
  return {
    flush,
    push(input: BakuInput) {
      if (waiting?.type === "wheel" && input.type === "wheel") waiting = { ...input, dx: waiting.dx + input.dx, dy: waiting.dy + input.dy };
      else {
        if (waiting && waiting.type !== input.type) flush();
        waiting = input;
      }
      timer ??= setTimeout(flush, MOVE_MS);
    },
  };
}

/** The user's mouse or finger, and keyboard, over the screen. A text field catches the typing, so that dead keys and Paste work. */
function Hands({ bakuId, picture, label }: { bakuId: string; picture: RefObject<HTMLImageElement | null>; label: string }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const finger = useRef<{ clientX: number; clientY: number; slides: boolean } | null>(null);
  const send = useMemo(() => (input: BakuInput) => void call("bakus.input", { bakuId, input }).catch(() => {}), [bakuId]);
  const paced = useMemo(() => pace(send), [send]);

  useEffect(() => {
    const el = field.current;
    if (!el) return;
    if (!touchOnly()) el.focus({ preventScroll: true });
    // React listens to the wheel passively: the panel behind would scroll too.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const scale = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 600 : 1;
      paced.push({ type: "wheel", ...pointIn(el.getBoundingClientRect(), e), dx: e.deltaX * scale, dy: e.deltaY * scale, modifiers: modifiersOf(e) });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [paced]);

  const mouse = (e: React.MouseEvent<HTMLElement>, action: "move" | "down" | "up"): BakuInput => ({
    type: "mouse",
    action,
    ...pointIn(e.currentTarget.getBoundingClientRect(), e),
    button: action !== "move" ? buttonOf(e.button) : e.buttons & 1 ? "left" : e.buttons & 2 ? "right" : e.buttons & 4 ? "middle" : "none",
    clicks: action === "move" ? 0 : Math.min(3, Math.max(1, e.detail)),
    modifiers: modifiersOf(e),
  });

  const slide = (e: React.PointerEvent<HTMLElement>) => {
    const from = finger.current;
    if (e.pointerType !== "touch" || !from) return;
    // A tap is never quite still.
    if (!from.slides && Math.hypot(e.clientX - from.clientX, e.clientY - from.clientY) < 8) return;
    finger.current = { clientX: e.clientX, clientY: e.clientY, slides: true };
    paced.push({ type: "wheel", ...slideOf(e.currentTarget.getBoundingClientRect(), picture.current!.naturalWidth, from, e), modifiers: 0 });
  };

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>, action: "down" | "up") => {
    // The way out for the keyboard: every other key belongs to the page.
    if (hasMod(e) && e.shiftKey && e.key.toLowerCase() === "d") return;
    e.stopPropagation();
    const input = keyInput(e.nativeEvent, action);
    if (!input) return;
    e.preventDefault();
    send(input);
  };

  const sendText = (text: string) => {
    if (text) send({ type: "text", text });
    if (field.current) field.current.value = "";
  };

  return (
    <textarea
      ref={field}
      aria-label={label}
      autoCapitalize="off"
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      className="absolute inset-0 z-10 size-full touch-pinch-zoom cursor-default resize-none opacity-0"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        // Two fingers zoom in.
        finger.current = e.isPrimary ? { clientX: e.clientX, clientY: e.clientY, slides: false } : null;
      }}
      onPointerMove={slide}
      onMouseDown={(e) => {
        // The wheel button would start scrolling the app.
        if (e.button === 1) e.preventDefault();
        paced.flush();
        send(mouse(e, "down"));
      }}
      onMouseUp={(e) => {
        paced.flush();
        send(mouse(e, "up"));
      }}
      onMouseMove={(e) => paced.push(mouse(e, "move"))}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onKeyDown={(e) => onKey(e, "down")}
      onKeyUp={(e) => onKey(e, "up")}
      onInput={(e) => {
        if (!(e.nativeEvent as InputEvent).isComposing) sendText(e.currentTarget.value);
      }}
      onCompositionEnd={(e) => sendText(e.currentTarget.value)}
      onPaste={(e) => {
        e.preventDefault();
        sendText(e.clipboardData.getData("text/plain"));
      }}
    />
  );
}

/** A box of the browser itself (confirm, prompt): it freezes the page and is not in the picture. */
function Dialog({ baku, dialog, disabled }: { baku: Baku; dialog: BakuDialog; disabled: boolean }) {
  const t = useT();
  const [text, setText] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const answer = (accept: boolean) => attempt(call("bakus.dialog", { bakuId: baku.id, accept, ...(dialog.kind === "prompt" ? { text } : {}) }));

  // Not while the user writes a message: the next space would say yes.
  useEffect(() => {
    if (disabled || isTypingTarget(document.activeElement)) return;
    form.current?.querySelector<HTMLElement>("input, [type=submit]")?.focus({ preventScroll: true });
  }, [disabled]);

  return (
    <div className="absolute inset-0 z-10 grid place-items-center bg-[rgb(9_24_61/0.35)] p-4">
      <form
        ref={form}
        role="group"
        aria-label={t.baku.screen.pageAsks}
        onSubmit={(e) => {
          e.preventDefault();
          answer(true);
        }}
        className="yume-enter w-full max-w-[340px] space-y-3 rounded-control bg-cloud p-4 text-sm shadow-[var(--shadow-ink-lg)]"
      >
        <p className="text-xs font-medium text-ink-mute">{t.baku.screen.pageAsks}</p>
        <p className="yume-scroll max-h-32 overflow-y-auto break-words whitespace-pre-wrap">{dialog.message}</p>
        {dialog.kind === "prompt" && (
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={disabled}
            aria-label={dialog.message}
            className="w-full rounded-chip border border-cloud-shade bg-cloud-warm px-3 py-1.5 outline-none focus:border-sky focus:ring-2 focus:ring-sky/20"
          />
        )}
        {!disabled && (
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => answer(false)} className="yume-press rounded-chip px-3 py-1.5 font-medium text-ink-soft hover:bg-cloud-line hover:text-ink">
              {t.common.cancel}
            </button>
            <button type="submit" className="yume-press rounded-chip bg-sky px-4 py-1.5 font-medium text-white shadow-[var(--shadow-ink-sm)]">
              {t.common.confirm}
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
