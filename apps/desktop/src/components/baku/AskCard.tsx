import type { ReactNode } from "react";
import { cx } from "@yume/ui";
import type { MessagePart } from "@yume/protocol";
import { useLocale, useT } from "../../i18n/index.ts";
import { siteOf, triggerText, type AskKind, type BakuAsk } from "../../lib/baku.ts";
import { kbd } from "../../lib/kbd.ts";
import { useApproval } from "../../lib/use-approval.ts";
import { showView, takeMouse, useBakus } from "../../state/bakus.ts";
import { attempt } from "../../state/store.ts";
import { IconCheck, IconClock, IconFile, IconHand, IconMessage, IconSend, IconStar, IconTrash } from "../icons.tsx";
import { BakuFigure } from "./BakuFigure.tsx";

type ApprovalPart = Extract<MessagePart, { kind: "approval" }>;

const ICONS: Record<AskKind, ReactNode> = {
  buy: <IconStar />,
  send: <IconSend />,
  publish: <IconMessage />,
  delete: <IconTrash />,
  sign: <IconCheck />,
  upload: <IconFile />,
  hand_over: <IconHand />,
  routine: <IconClock />,
};

/** A Baku asks before something that counts, or gives the mouse for what only the user can do. */
export function AskCard({ part, ask, threadId, entering }: { part: ApprovalPart; ask: BakuAsk; threadId: string; entering: boolean }) {
  const t = useT();
  const locale = useLocale();
  const pending = part.status === "pending";
  const baku = useBakus((d) => d.bakus?.find((b) => b.threadId === threadId));
  const held = useBakus((d) => (baku ? d.states[baku.id]?.holder === "user" : false));
  const { kind, about } = ask;
  const site = siteOf(ask);
  const { card, busy, decide } = useApproval(threadId, part.requestId, pending, kind !== "hand_over" || held);
  const title = t.baku.ask[kind];
  const words = kind === "hand_over" ? { allowed: t.baku.ask.handled, denied: t.baku.ask.skipped } : t.message;
  // Said for one site only: money, routines and the mouse are asked for every time.
  const scoped = part.toolName.includes("@");

  const take = () => {
    if (!baku) return;
    showView("screen");
    attempt(takeMouse(baku.id));
  };

  const quiet = "yume-press rounded-chip px-3 py-1.5 text-sm font-medium text-ink-soft hover:bg-cloud-line hover:text-ink disabled:opacity-60";
  const strong = "yume-press flex items-center gap-2 rounded-chip bg-sky px-3.5 py-1.5 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)] hover:-translate-y-px disabled:opacity-60";

  return (
    <div
      ref={card}
      tabIndex={pending ? -1 : undefined}
      data-approval-pending={pending ? threadId : undefined}
      role={pending ? "alertdialog" : undefined}
      aria-label={pending ? `${title} ${about}` : undefined}
      className={cx(
        "overflow-hidden rounded-control bg-cloud-warm ring-1 outline-none",
        entering && "yume-unfold",
        pending ? "shadow-[var(--shadow-ink)] ring-glow/70 focus-visible:ring-2 focus-visible:ring-glow" : "ring-cloud-shade",
      )}
    >
      <div className="flex items-start gap-3 px-4 py-3.5">
        {pending && baku ? (
          <BakuFigure look={baku.look} mood="asking" size={72} className="-my-1 -ml-1" />
        ) : (
          <span className="grid size-7 shrink-0 place-items-center rounded-chip bg-cloud-line text-ink-soft [&>svg]:size-4">{ICONS[kind]}</span>
        )}
        <div className="min-w-0 flex-1">
          <p className="font-medium text-ink">{title}</p>
          <p className="text-sm break-words text-ink-soft">
            {about}
            {site && <span className="text-ink-mute">{` · ${site}`}</span>}
          </p>
          {ask.trigger && <p className="mt-1 text-sm text-ink-soft">{triggerText(ask.trigger, t, locale)}</p>}
          {ask.prompt && <p className="yume-scroll mt-2 max-h-28 overflow-y-auto rounded-icon bg-cloud-line/60 px-3 py-2 text-xs break-words whitespace-pre-wrap text-ink-soft">{ask.prompt}</p>}
        </div>
        {!pending && (
          <span
            className={cx(
              "shrink-0 rounded-full px-2 py-0.5 text-2xs font-medium",
              part.status === "allowed" ? "bg-leaf/12 text-leaf-ink" : part.status === "denied" ? "bg-ember/10 text-ember-ink" : "bg-cloud-line text-ink-mute",
            )}
          >
            {part.status === "allowed" ? words.allowed : part.status === "denied" ? words.denied : t.message.expired}
          </span>
        )}
      </div>
      {pending && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-cloud-line bg-cloud px-3 py-2.5">
          <button type="button" disabled={busy} onClick={() => void decide("deny")} className={quiet}>
            {kind === "hand_over" ? t.baku.ask.skip : t.baku.ask.no}
          </button>
          {scoped && (
            <button type="button" disabled={busy} onClick={() => void decide("allow", true)} title={t.baku.ask.alwaysHint(ask.site)} className={cx(quiet, "ring-1 ring-cloud-shade")}>
              {t.baku.ask.always}
            </button>
          )}
          {kind === "hand_over" && !held ? (
            <button type="button" disabled={busy} onClick={take} className={strong}>
              <IconHand width={16} height={16} />
              {t.baku.screen.take}
            </button>
          ) : (
            <button type="button" disabled={busy} onClick={() => void decide("allow")} className={strong}>
              {kind === "hand_over" ? t.baku.ask.done : kind === "routine" ? t.baku.ask.save : t.baku.ask.yes}
              <kbd className="font-sans text-2xs text-white/85 pointer-coarse:hidden">{kbd("Y")}</kbd>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
