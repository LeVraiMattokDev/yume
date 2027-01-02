import { AgentMark } from "./AgentMark.tsx";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { StreamingMark, cx } from "@yume/ui";
import type { Comparison, ContenderChanges, GitDiff, GitFileChange, Message, Thread } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { contenderState, totalsOf, workTime, type ContenderState } from "../lib/compare.ts";
import { useFollow } from "../lib/follow.ts";
import { formatClock, formatTokens, formatUsd } from "../lib/format.ts";
import { useDraft } from "../lib/use-draft.ts";
import { useThreadUsage } from "../lib/use-thread-usage.ts";
import { agentColor } from "../lib/usage.ts";
import { keepContender } from "../state/compare.ts";
import { askToSolve, call, getState, isConflict, loadThread, promptAccepted, reopenThread, resend, selectThread, send, useApp } from "../state/store.ts";
import { BinaryDiff } from "./BinaryDiff.tsx";
import { DiffView } from "./DiffView.tsx";
import { effortLabel } from "./EffortPicker.tsx";
import { IconAlert, IconArchive, IconCheck, IconExternal, IconMessage, IconRefresh, IconStop, IconUnarchive } from "./icons.tsx";
import { MessageView } from "./MessageView.tsx";
import { contenderName, modelLabel } from "./ModelPicker.tsx";
import { Moon } from "./Moon.tsx";
import { Phase } from "./Phase.tsx";
import { QueueStrip } from "./QueueStrip.tsx";
import { Tooltip } from "./Tooltip.tsx";

const EMPTY: Message[] = [];
/** A confirm button that just appeared ignores clicks this soon after, so a double click never confirms. */
const ARM_GUARD_MS = 400;

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * One contender: who it is, how it is doing, then its conversation, or its changes to the file being
 * compared, on its own sheet of cloud paper.
 */
export function CompareColumn({ comparison, thread, place, changes, path, fastest }: { comparison: Comparison; thread: Thread; place: number; changes?: ContenderChanges; path: string | null; fastest?: boolean }) {
  const t = useT();
  const providers = useApp((s) => s.providers);
  const loaded = useApp((s) => s.messages[thread.id]);
  const messages = loaded ?? EMPTY;
  const [open, setOpen] = useState<"keep" | "followUp" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The form closed from the keyboard: the focus goes back to the button that opened it.
  const back = useRef<"keep" | "followUp" | null>(null);
  useEffect(() => {
    back.current = null;
  });
  const close = () => {
    back.current = open;
    setOpen(null);
  };

  const { provider, model } = modelLabel(providers, thread, t);
  const name = contenderName(providers, thread, t);
  const agent = [thread.model ? provider : model, thread.effort && effortLabel(thread.effort, t)].filter(Boolean).join(", ");
  const state = contenderState(thread, messages);
  const working = state === "working" || state === "waiting";
  const kept = comparison.keptThreadId === thread.id;
  const outcome = !working && !kept && comparison.keptThreadId !== null;
  // One already merged can be again, once its agent did something more.
  const canKeep = !working && state !== "archived" && (kept ? Boolean(changes?.uncommitted) : comparison.keptThreadId === null && Boolean(changes?.files?.length));

  // It went back to work: what is on offer is out of date.
  useEffect(() => {
    if (working) setOpen((now) => (now === "keep" ? null : now));
  }, [working]);

  const act = (run: () => Promise<unknown>) => () => {
    setError(null);
    run().catch((e: unknown) => setError(errorText(e)));
  };

  return (
    <section
      aria-label={`${provider}, ${model}`}
      data-contender={thread.id}
      style={{ animationDelay: `${place * 70}ms`, animationFillMode: "backwards" }}
      className={cx(
        "yume-enter flex min-h-0 min-w-[280px] flex-1 snap-start flex-col overflow-hidden rounded-panel bg-cloud shadow-[var(--shadow-ink-sm)] transition-opacity duration-300",
        path === null && "chat-sheet",
        kept && "ring-2 ring-leaf/70",
        outcome && "opacity-80 focus-within:opacity-100 hover:opacity-100",
      )}
    >
      <div aria-hidden className="h-[3px] shrink-0" style={{ background: agentColor(thread.providerId) }} />
      <header className="bg-cloud px-5 pt-4 pb-2">
        <div className="flex items-center gap-3">
          {kept ? <Moon size={30} className="yume-result" /> : <Phase place={place} size={30} className="text-sky-ink" />}
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-base leading-snug font-semibold text-ink" title={model}>
              <AgentMark id={thread.providerId} size={18} /> {name}
            </h2>
            <p className="truncate text-xs text-ink-mute" title={agent}>
              {agent}
            </p>
          </div>
          <StateLabel state={state} />
        </div>
        {/* The files need the room more. */}
        {path === null && <Stats thread={thread} messages={messages} working={working} changes={changes} fastest={fastest} />}
      </header>

      {path === null ? (
        <Replies key={loaded ? "loaded" : "loading"} thread={thread} messages={loaded} provider={provider} failed={state === "failed"} />
      ) : (
        <ContenderDiff comparisonId={comparison.id} threadId={thread.id} path={path} change={changes?.files?.find((f) => f.path === path)} />
      )}

      <footer className="bg-cloud px-4 pt-2 pb-4">
        <QueueStrip threadId={thread.id} />
        {changes?.files === null && <p className="px-1 pb-2 text-xs text-ink-mute">{t.compare.branchGone}</p>}
        {error && (
          <p role="alert" className="yume-unfold px-1 pb-2 text-xs text-ember-ink">
            {error}
          </p>
        )}
        {open === "keep" && changes ? (
          <KeepForm comparison={comparison} threadId={thread.id} changes={changes} onClose={close} />
        ) : open === "followUp" ? (
          <FollowUp label={t.compare.followUpWith(name)} threadId={thread.id} running={working} onClose={close} onLeave={() => setOpen(null)} />
        ) : (
          <div className="flex items-center gap-1">
            {kept && !working && !canKeep ? (
              <span className="yume-result flex min-w-0 items-center gap-1.5 px-1 text-sm font-medium text-leaf-ink">
                <IconCheck width={16} height={16} className="shrink-0" />
                <span className="truncate">{t.compare.kept(comparison.baseRef)}</span>
              </span>
            ) : state === "archived" ? (
              <FooterAction icon={<IconUnarchive width={16} height={16} />} onClick={act(() => reopenThread(thread.id))}>
                {t.sidebar.reopen}
              </FooterAction>
            ) : thread.status === "running" ? (
              <FooterAction icon={<IconStop width={16} height={16} />} onClick={act(() => call("threads.interrupt", { threadId: thread.id }))}>
                {t.composer.stop}
              </FooterAction>
            ) : canKeep ? (
              <FooterAction accent autoFocus={back.current === "keep"} icon={<IconCheck width={16} height={16} />} onClick={() => setOpen("keep")}>
                {t.compare.keep}
              </FooterAction>
            ) : null}
            <span className="ml-auto" />
            {state !== "archived" && (
              <FooterIcon label={t.compare.followUpWith(name)} autoFocus={back.current === "followUp"} onClick={() => setOpen("followUp")}>
                <IconMessage width={17} height={17} />
              </FooterIcon>
            )}
            <FooterIcon label={t.compare.openThread} onClick={() => void selectThread(thread.id)}>
              <IconExternal width={17} height={17} />
            </FooterIcon>
          </div>
        )}
      </footer>
    </section>
  );
}

function StateLabel({ state }: { state: ContenderState }) {
  const t = useT();
  const mark =
    state === "working" ? (
      <StreamingMark label="" />
    ) : state === "done" ? (
      <IconCheck width={14} height={14} />
    ) : state === "failed" ? (
      <IconAlert width={14} height={14} />
    ) : state === "archived" ? (
      <IconArchive width={13} height={13} />
    ) : null;
  return (
    <span
      role="status"
      key={state}
      className={cx(
        "yume-result flex shrink-0 items-center gap-1.5 text-xs font-medium",
        state === "waiting" ? "rounded-full bg-glow px-2 py-0.5 text-night-deep" : state === "done" ? "text-leaf-ink" : state === "failed" ? "text-ember-ink" : "text-ink-mute",
      )}
    >
      {mark}
      {t.compare.states[state]}
    </span>
  );
}

/** The figures to weigh against each other, at the same place in every column. */
function Stats({ thread, messages, working, changes, fastest }: { thread: Thread; messages: Message[]; working: boolean; changes?: ContenderChanges; fastest?: boolean }) {
  const t = useT();
  const now = useNow(working);
  const usage = useThreadUsage(thread.id);
  const totals = totalsOf(changes?.files ?? []);
  const isFastest = Boolean(fastest && !working);
  return (
    <dl className="mt-3.5 grid grid-cols-[1.75fr_1fr_1fr_1.2fr] gap-x-1.5">
      <Figure
        label={
          totals.files > 0 ? (
            <span className="font-mono">
              <span className="text-leaf-ink">+{totals.additions}</span> <span className="text-ember-ink">−{totals.deletions}</span>
            </span>
          ) : (
            "\u00a0"
          )
        }
      >
        {changes ? t.compare.changed(totals.files) : "\u00a0"}
      </Figure>
      <Figure label={t.compare.time} title={isFastest ? t.compare.fastest : undefined} valueClass={isFastest ? "font-semibold text-sky-ink" : undefined}>
        <span className="tabular-nums">{formatClock(workTime(messages, now))}</span>
      </Figure>
      {usage && usage.outputTokens > 0 && <Figure label={t.compare.tokens}>{formatTokens(usage.outputTokens)}</Figure>}
      {usage && usage.costUsd !== null && <Figure label={t.compare.cost}>{formatUsd(usage.costUsd, undefined, "narrowSymbol")}</Figure>}
    </dl>
  );
}

function Figure({ label, title, valueClass, children }: { label: ReactNode; title?: string; valueClass?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col-reverse" title={title}>
      <dt className="truncate text-2xs text-ink-mute">{label}</dt>
      <dd className={cx("truncate text-sm font-medium text-ink", valueClass)}>{children}</dd>
    </div>
  );
}

/** The time, every second while `ticking`. */
function useNow(ticking: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!ticking) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);
  return now;
}

/** Everything after the task itself, which the comparison shows once for everyone. */
function Replies({ thread, messages, provider, failed }: { thread: Thread; messages?: Message[]; provider: string; failed: boolean }) {
  const t = useT();
  const { box } = useFollow();
  const loadError = useApp((s) => s.loadErrors[thread.id]);
  const error = useApp((s) => failed ? s.turnErrors[thread.id] : undefined);
  const [before] = useState(messages?.length ?? 0);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const asked = messages?.findLast((m) => m.role === "user");
  const retry = async () => {
    if (retrying) return;
    setRetryError(null);
    setRetrying(true);
    try {
      if (loadError) await loadThread(thread.id);
      else if (asked) await resend(asked);
    } catch (e) {
      setRetryError(errorText(e));
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div
      {...box}
      className="yume-scroll min-h-0 flex-1 overflow-y-auto [mask-image:linear-gradient(transparent,black_0.75rem,black_calc(100%-0.75rem),transparent)] [overflow-anchor:none]"
    >
      {/* A step smaller than in a thread: a column is narrow. */}
      <div className="chat-messages space-y-4 px-5 py-3 text-sm [--text-md:var(--text-sm)]">
        {messages?.slice(1).map((m, i) => (
          <MessageView key={m.id} message={m} entering={i + 1 >= before} latest={i + 2 === messages.length} providerLabel={provider} cwd={thread.cwd} />
        ))}
        {(loadError || (failed && !thread.archivedAt)) && (
          <div role="alert" className="yume-enter rounded-control bg-ember/8 px-3.5 py-3 text-sm">
            <p className="break-words whitespace-pre-wrap text-ink-soft">{loadError ? `${t.thread.loadFailed} ${loadError}` : retryError ?? error ?? t.message.noReply}</p>
            {(loadError || asked) && (
              <button
                type="button"
                disabled={retrying}
                onClick={() => void retry()}
                className="yume-press mt-2 flex items-center gap-1.5 rounded-chip bg-cloud px-2.5 py-1 text-xs font-medium text-ink ring-1 ring-cloud-shade hover:bg-cloud-line disabled:opacity-60"
              >
                <IconRefresh width={14} height={14} />
                {t.common.retry}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** What this contender did to the file being compared. */
function ContenderDiff({ comparisonId, threadId, path, change }: { comparisonId: string; threadId: string; path: string; change?: GitFileChange }) {
  const t = useT();
  const [diff, setDiff] = useState<GitDiff | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Read again with the changes: a line reworded leaves their count as it was.
  useEffect(() => {
    if (!change) return;
    let live = true;
    call("compare.diff", { comparisonId, threadId, path, oldPath: change.oldPath }).then(
      (d) => {
        if (!live) return;
        setDiff(d);
        setError(null);
      },
      (e: unknown) => live && setError(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, [comparisonId, threadId, path, change]);

  if (!change) return <p className="grid min-h-0 flex-1 place-items-center px-5 text-center text-sm text-ink-mute">{t.compare.untouched}</p>;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <p className="flex justify-between gap-2 px-5 pt-1.5 pb-2 text-xs text-ink-soft">
        {t.git.status[change.status]}
        {!diff?.binary && (
          <span className="font-mono tabular-nums">
            <span className="text-leaf-ink">+{change.additions ?? 0}</span> <span className="text-ember-ink">−{change.deletions ?? 0}</span>
          </span>
        )}
      </p>
      {error ? (
        <p role="alert" className="px-5 text-xs text-ember-ink">
          {t.git.diffFailed}. {error}
        </p>
      ) : diff?.path !== path ? null : diff.binary ? (
        <BinaryDiff key={path} diff={diff.diff} read={() => call("compare.diff", { comparisonId, threadId, path, oldPath: change.oldPath, images: true })} className="px-5 text-xs" />
      ) : (
        <DiffView key={path} diff={diff.diff} path={path} truncated={diff.truncated} className="yume-tool-in min-h-0 flex-1" />
      )}
    </div>
  );
}

/** Merging changes the user's own branch: says what goes where, and names the commit when there is one to make. */
function KeepForm({ comparison, threadId, changes, onClose }: { comparison: Comparison; threadId: string; changes: ContenderChanges; onClose: () => void }) {
  const t = useT();
  const [message, setMessage] = useState(comparison.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shownAt = useRef(performance.now());
  const cancel = useRef<HTMLButtonElement>(null);
  // Also after a merge that did not go through: Escape still closes.
  useEffect(() => {
    if (!busy) cancel.current?.focus();
  }, [busy]);
  const conflict = error !== null && isConflict(error);
  const question = t.compare.keepQuestion(comparison.keptThreadId ? changes.uncommitted : changes.files!.length, comparison.baseRef);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || performance.now() - shownAt.current < ARM_GUARD_MS) return;
    setBusy(true);
    setError(null);
    try {
      if (conflict) await askToSolve(threadId, error, comparison.baseRef);
      else await keepContender(comparison.id, threadId, message.trim() || comparison.title);
      onClose();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <form
      role="group"
      aria-label={question}
      onSubmit={(e) => void submit(e)}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
      className="yume-unfold rounded-control bg-cloud-line/60 p-3 text-sm text-ink"
    >
      <p>{question}</p>
      {changes.uncommitted > 0 && (
        <label className="mt-2 block text-2xs text-ink-mute">
          {t.git.commitMessage}
          <input
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            disabled={busy}
            className="mt-0.5 block w-full rounded-chip bg-cloud-warm px-2.5 py-1.5 text-sm text-ink ring-1 ring-cloud-shade outline-none focus:ring-2 focus:ring-sky/50"
          />
        </label>
      )}
      {error && (
        <p role="alert" className="yume-unfold mt-2 text-xs break-words text-ember-ink">
          {error}
        </p>
      )}
      <div className="mt-2.5 flex justify-end gap-1">
        <button ref={cancel} type="button" onClick={onClose} disabled={busy} className="h-8 rounded-chip px-3 font-medium text-ink-soft hover:bg-cloud-shade hover:text-ink">
          {t.common.cancel}
        </button>
        <button type="submit" disabled={busy} className="yume-press h-8 rounded-chip bg-sky px-3 font-medium text-white shadow-[var(--shadow-ink-sm)] disabled:opacity-60">
          {busy ? t.git.working : conflict ? t.artifacts.fix : t.git.merge}
        </button>
      </div>
    </form>
  );
}

/** A message to this contender alone. `onLeave`: the user went elsewhere without writing anything. */
function FollowUp({ label, threadId, running, onClose, onLeave }: { label: string; threadId: string; running: boolean; onClose: () => void; onLeave: () => void }) {
  const t = useT();
  const [text, setText, forget, revision] = useDraft(`followUp:${threadId}`, () => "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !text.trim()) return;
    const { connection, computerId } = getState();
    setBusy(true);
    setError(null);
    try {
      await send(threadId, { text: text.trim(), files: [] }, running ? "steer" : "auto", { key: "follow-up", ...revision });
      if (getState().connection === connection) promptAccepted();
      if (forget() && getState().computerId === computerId) onClose();
    } catch (err) {
      if (getState().computerId === computerId) setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="yume-unfold">
      {error && (
        <p role="alert" className="px-1 pb-2 text-xs text-ember-ink">
          {error}
        </p>
      )}
      <div className="flex items-center gap-1 rounded-control bg-cloud-warm p-1 ring-1 ring-cloud-shade focus-within:ring-2 focus-within:ring-sky/50">
        <input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => !text && onLeave()}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }}
          placeholder={label}
          aria-label={label}
          className="h-8 min-w-0 flex-1 bg-transparent px-2 text-sm text-ink outline-none placeholder:text-ink-mute"
        />
        <button type="submit" disabled={busy || !text.trim()} className="yume-press h-8 shrink-0 rounded-chip bg-sky px-3 text-sm font-medium text-white disabled:bg-cloud-line disabled:text-ink-mute">
          {t.composer.send}
        </button>
      </div>
    </form>
  );
}

function FooterAction({ icon, accent, autoFocus, onClick, children }: { icon: ReactNode; accent?: boolean; autoFocus?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      autoFocus={autoFocus}
      onClick={onClick}
      className={cx(
        "yume-press flex h-8 min-w-0 items-center gap-1.5 rounded-chip pr-3 pl-2.5 text-sm font-medium",
        accent ? "bg-sky/12 text-sky-ink hover:bg-sky/20" : "bg-cloud-line/70 text-ink-soft hover:bg-cloud-line hover:text-ink",
      )}
    >
      {icon}
      <span className="truncate">{children}</span>
    </button>
  );
}

function FooterIcon({ label, autoFocus, onClick, children }: { label: string; autoFocus?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip label={label}>
      <button
        type="button"
        autoFocus={autoFocus}
        onClick={onClick}
        aria-label={label}
        className="yume-press grid size-8 shrink-0 place-items-center rounded-chip text-ink-mute hover:bg-cloud-line hover:text-ink"
      >
        {children}
      </button>
    </Tooltip>
  );
}
