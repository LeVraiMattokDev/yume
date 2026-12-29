import { useEffect, useMemo, useState, type ReactNode } from "react";
import { StreamingMark, cx } from "@yume/ui";
import type { Baku, Message } from "@yume/protocol";
import { useT } from "../../i18n/index.ts";
import { inOrder, toolTitle } from "../../lib/baku.ts";
import { withoutUi } from "../../lib/chat-ui.ts";
import { quoted, readErrand, type Errand, type ErrandNow } from "../../lib/errand.ts";
import { usePhone } from "../../lib/phone.ts";
import { FOCUS_COMPOSER_EVENT } from "../../lib/shortcuts.ts";
import { closeErrand, hear, openBaku, useBakus, useRecipient } from "../../state/bakus.ts";
import { draftKeyOf, getState, setComposerDraft, useApp } from "../../state/store.ts";
import { IconClose } from "../icons.tsx";
import { Markdown } from "../Markdown.tsx";
import { Tooltip } from "../Tooltip.tsx";
import { BakuFigure } from "./BakuFigure.tsx";
import { useBakuNow } from "./parts.tsx";

const NO_ERRANDS: Errand[] = [];
const NO_MESSAGES: Message[] = [];
const NO_THREAD_IDS: string[] = [];

let nextRefId = 1;
const refIds = new WeakMap<object, number>();
const refId = (value: object | undefined): number => {
  if (!value) return 0;
  let id = refIds.get(value);
  if (id === undefined) {
    id = nextRefId++;
    refIds.set(value, id);
  }
  return id;
};
/** Side by side on the edge: more would leave no room for what they say. */
const MOST_PERCHED = 4;
const MOST_RESTING = 8;
const FIGURE_PX = 56;
/** All of them still fit across a phone. */
const PHONE_FIGURE_PX = 40;
/** Their paws reach over the edge of the composer. */
const FIGURE = "relative z-10 -mb-1";

/** Someone on the edge of the composer. `now` is null when it only gets the message being written. */
interface Seat {
  baku: Baku;
  now: ErrandNow | null;
}

const toComposer = () => window.dispatchEvent(new CustomEvent(FOCUS_COMPOSER_EVENT));

/**
 * The Bakus on the top edge of the composer below: the one its message is for, and those that were
 * asked something from it, until the user closes their answer. One speaks at a time, beside them.
 * `resting`: when none has anything to say, all of them wait there to be chosen (home screen).
 */
export function Perch({ resting = false }: { resting?: boolean }) {
  const t = useT();
  const key = useApp(draftKeyOf);
  const bakus = useBakus((d) => d.bakus);
  const errands = useBakus((d) => d.errands[key]) ?? NO_ERRANDS;
  const errandThreadIds = useMemo(
    () =>
      !bakus?.length || !errands.length
        ? NO_THREAD_IDS
        : errands.flatMap((errand) => {
            const baku = bakus.find((b) => b.id === errand.bakuId);
            return baku ? [baku.threadId] : [];
          }),
    [bakus, errands],
  );
  // Only re-render when a perched Baku's own messages or queue change, never for unrelated threads.
  const errandRev = useApp((s) => {
    if (!errandThreadIds.length) return "";
    let rev = "";
    for (const threadId of errandThreadIds) {
      rev += `${refId(s.messages[threadId])}:${refId(s.queues[threadId])},`;
    }
    return rev;
  });
  const recipient = useRecipient(key);
  const [picked, setPicked] = useState<string | null>(null);
  const seats = useMemo(() => {
    if (!bakus?.length || !errands.length) return [];
    const { messages, queues } = getState();
    return errands.flatMap((errand): Seat[] => {
      const baku = bakus.find((b) => b.id === errand.bakuId);
      const now = baku && readErrand(errand, messages[baku.threadId] ?? NO_MESSAGES, queues[baku.threadId]);
      return now ? [{ baku, now }] : [];
    });
  }, [bakus, errands, errandRev]);
  if (!bakus?.length) return null;
  const allSeats = recipient && !seats.some((s) => s.baku === recipient.baku) ? [...seats, { baku: recipient.baku, now: null }] : seats;
  const perched = allSeats.slice(-MOST_PERCHED);
  const speaker = perched.find((s) => s.baku.id === (recipient?.baku.id ?? picked)) ?? perched.at(-1);

  if (!speaker) return resting ? <Resting bakus={inOrder(bakus).slice(0, MOST_RESTING)} composer={key} /> : null;
  return (
    <section aria-label={t.baku.title} className={cx("flex items-end gap-2 px-3", resting ? "text-white" : "text-ink-mute")}>
      {perched.map((seat) => (
        <Perched key={seat.baku.id} seat={seat} alone={perched.length === 1} speaking={seat === speaker} onPick={() => setPicked(seat.baku.id)} />
      ))}
      <Bubble key={speaker.baku.id} seat={speaker} composer={key} />
    </section>
  );
}

function Resting({ bakus, composer }: { bakus: Baku[]; composer: string }) {
  const t = useT();
  const sending = useApp((s) => Boolean(s.sending[composer]));
  return (
    <ul aria-label={t.baku.title} className="flex items-end gap-2.5 px-4 text-white phone:gap-0 phone:px-1">
      {bakus.map((baku) => (
        <li key={baku.id}>
          <Rested
            baku={baku}
            disabled={sending}
            onPick={() => {
              setComposerDraft(composer, { text: `@${baku.name} ${getState().drafts[composer]?.text ?? ""}` });
              toComposer();
            }}
          />
        </li>
      ))}
    </ul>
  );
}

function Rested({ baku, disabled, onPick }: { baku: Baku; disabled: boolean; onPick: () => void }) {
  const t = useT();
  const { mood } = useBakuNow(baku);
  const size = usePhone() ? PHONE_FIGURE_PX : FIGURE_PX;
  return (
    <Tooltip label={t.baku.perch.ask(baku.name)}>
      <button type="button" disabled={disabled} onClick={onPick} aria-label={t.baku.perch.ask(baku.name)} className={cx(FIGURE, "group block rounded-control")}>
        <BakuFigure look={baku.look} mood={mood} size={size} />
      </button>
    </Tooltip>
  );
}

function Perched({ seat: { baku, now }, alone, speaking, onPick }: { seat: Seat; alone: boolean; speaking: boolean; onPick: () => void }) {
  const { mood } = useBakuNow(baku);
  // Being called wakes it up.
  const figure = <BakuFigure look={baku.look} mood={now === null && mood === "asleep" ? "awake" : mood} size={FIGURE_PX} curious className="baku-arrive" />;
  if (alone) return <span className={FIGURE}>{figure}</span>;
  return (
    <Tooltip label={baku.name}>
      <button type="button" onClick={onPick} aria-label={baku.name} aria-pressed={speaking} className={cx(FIGURE, "block origin-bottom rounded-control transition-transform", !speaking && "scale-[0.78] hover:scale-[0.86]")}>
        {figure}
        {!speaking && now?.stage === "done" && <span aria-hidden className="absolute top-1 right-0.5 size-3 rounded-full bg-sky ring-2 ring-cloud" />}
      </button>
    </Tooltip>
  );
}

function Bubble({ seat: { baku, now }, composer }: { seat: Seat; composer: string }) {
  const t = useT();
  const { state, mood } = useBakuNow(baku);
  const sending = useApp((s) => Boolean(s.sending[composer]));
  const answer = now?.answer ?? "";
  const words = withoutUi(answer);

  // Read here, it is not news any more in the sidebar.
  const said = state?.said;
  const readAt = said && answer.includes(said.text) ? said.at : null;
  useEffect(() => {
    if (!readAt) return;
    const listen = () => document.hasFocus() && hear(baku.id);
    listen();
    window.addEventListener("focus", listen);
    return () => window.removeEventListener("focus", listen);
  }, [readAt, baku.id]);

  const close = () => {
    if (now) closeErrand(composer, baku.id);
    else setComposerDraft(composer, { text: getState().drafts[composer]!.text.slice(baku.name.length + 1).replace(/^[\s,:]+/, "") });
    toComposer();
  };
  const use = () => {
    const text = getState().drafts[composer]?.text.trimEnd();
    setComposerDraft(composer, { text: `${text ? `${text}\n\n` : ""}${quoted(baku.name, words)}` });
    close();
  };
  const closeLabel = now ? t.common.close : t.baku.perch.back;
  const room = now && now.stage !== "queued" && (
    <TextButton onClick={() => openBaku(baku, "chat")}>{t.baku.perch.room}</TextButton>
  );

  return (
    <div className="yume-enter mb-2 min-w-0 flex-1 rounded-bubble rounded-bl-icon bg-cloud-warm text-sm text-ink shadow-[var(--shadow-ink-sm)] ring-1 ring-cloud-shade">
      <div className="flex h-10 items-center gap-2 pr-1.5 pl-3.5">
        <p className="shrink-0 truncate font-medium">{baku.name}</p>
        {!words && <Line baku={baku} now={now} />}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {!words && room}
          <Tooltip label={closeLabel}>
            <button type="button" disabled={!now && sending} onClick={close} aria-label={closeLabel} className="yume-press grid size-7 place-items-center rounded-full text-ink-mute hover:bg-cloud-line hover:text-ink">
              <IconClose width={15} height={15} />
            </button>
          </Tooltip>
        </span>
      </div>
      {words && (
        <>
          <div className="baku-answer yume-scroll max-h-44 overflow-y-auto pr-3 pl-3.5">
            <Markdown text={words} />
          </div>
          <div className="flex flex-wrap items-center gap-1 px-1.5 pt-1 pb-1.5">
            <TextButton onClick={use} strong>
              {t.baku.perch.use}
            </TextButton>
            {room}
          </div>
        </>
      )}
      <p role="status" className="sr-only">
        {answer ? t.baku.perch.answered(baku.name) : mood === "asking" ? `${baku.name}: ${t.baku.status.asking}` : ""}
      </p>
    </div>
  );
}

/** Where it stands, on one line. */
function Line({ baku, now }: { baku: Baku; now: ErrandNow | null }) {
  const t = useT();
  const { mood, status } = useBakuNow(baku);
  const error = useApp((s) => s.turnErrors[baku.threadId]);
  const words = () => {
    if (now?.stage === "done") return now.answer ? t.baku.perch.drawn : t.baku.perch.stopped;
    if (now?.stage === "failed") return [t.baku.perch.failed, error].filter(Boolean).join(t.common.colon);
    if (!now) return mood === "busy" || mood === "asking" ? t.baku.perch.goesLater : t.baku.perch.goes;
    if (mood !== "busy") return status;
    if (now.stage === "queued") return t.baku.perch.queued;
    return now.step ? toolTitle(now.step, t) : status;
  };
  const line = words();
  return (
    <>
      {now?.stage === "working" && mood === "busy" && <StreamingMark label="" className="shrink-0 scale-75" />}
      {now && mood === "asking" && <span aria-hidden className="size-2 shrink-0 rounded-full bg-glow" />}
      <p className="min-w-0 truncate text-ink-soft" title={line}>
        {line}
      </p>
    </>
  );
}

function TextButton({ onClick, strong = false, children }: { onClick: () => void; strong?: boolean; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={cx("yume-press rounded-chip px-2 py-1 text-xs font-medium whitespace-nowrap hover:bg-cloud-line", strong ? "text-sky-ink" : "text-ink-soft hover:text-ink")}>
      {children}
    </button>
  );
}
