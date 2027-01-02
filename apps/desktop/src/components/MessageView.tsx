import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { StreamingMark, cx } from "@yume/ui";
import { NOTHING_NEW, type Message, type MessagePart } from "@yume/protocol";
import { workedLabel, workingLabel } from "../lib/reply-time.ts";
import { watchReply } from "../lib/stream-rate.ts";
import { getLocale, useT } from "../i18n/index.ts";
import { askOf, toolTitle } from "../lib/baku.ts";
import { formatElapsed, formatMoment, formatTokens } from "../lib/format.ts";
import { kbd } from "../lib/kbd.ts";
import { usePresence } from "../lib/presence.ts";
import { formatBytes, relativeTo } from "../lib/paths.ts";
import { FOCUS_COMPOSER_EVENT } from "../lib/shortcuts.ts";
import { steeringNotice, stoppedReply } from "../lib/streaming.ts";
import { useApproval } from "../lib/use-approval.ts";
import { textHeight } from "../lib/pieces.ts";
import { groupParts, placeOf, purposeOf, sameGroup, stretchesOf, type ApprovalPart, type Group, type ToolPart } from "../lib/work.ts";
import { useBakus } from "../state/bakus.ts";
import { call, getState, onDaemonEvent, rewindThread, threadCheckpoints, useApp } from "../state/store.ts";
import { ArtifactCard, MakingArtifact } from "./ArtifactCard.tsx";
import { AskCard } from "./baku/AskCard.tsx";
import { CopyButton } from "./CopyButton.tsx";
import { IconBrush, IconCheck, IconChevron, IconClock, IconCompact, IconFile, IconHand, IconMessage, IconPencil, IconShield } from "./icons.tsx";
import { ImageButton } from "./ImageView.tsx";
import { RichText } from "./RichText.tsx";
import { WhenNear } from "./WhenNear.tsx";
import { Work, askedDetails, type Opened } from "./Work.tsx";

type AttachmentPart = Extract<MessagePart, { kind: "attachment" }>;

/** What a reply says, as the clipboard gets it. */
const replyText = (message: Message) =>
  message.parts
    .flatMap((p) => (p.kind === "text" ? (stoppedReply(p.text)?.said ?? p.text).trim() || [] : []))
    .join("\n\n");

/** Where a user message can rewind to: how many messages follow it, and whether files can come back. */
export interface RewindOptions {
  after: number;
  worktree: boolean;
}

/** The confirm button ignores clicks for a moment, so a double click never rewinds by accident. */
const ARM_GUARD_MS = 400;

/**
 * Inline confirm under a user message: rewinding removes it and what follows, and puts its text
 * and files back in the composer. In a worktree thread the files can come back too (opt in).
 */
function RewindStrip({ message, options, closing, onClose }: { closing: boolean; message: Message; options: RewindOptions; onClose: () => void }) {
  const t = useT();
  const last = useApp((s) => s.messages[message.threadId]?.at(-1)?.id);
  const [canRestore, setCanRestore] = useState(false);
  const [restore, setRestore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const armedAt = useRef(performance.now());
  const cancel = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (closing) return;
    armedAt.current = performance.now();
    cancel.current?.focus();
    if (!options.worktree || !message.turnId) return;
    let live = true;
    threadCheckpoints(message.threadId).then(
      (turns) => live && setCanRestore(turns.includes(message.turnId!)),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [closing, message.threadId, message.turnId, options.worktree, last]);

  const confirm = async () => {
    if (performance.now() - armedAt.current < ARM_GUARD_MS) return;
    setBusy(true);
    setError(null);
    try {
      await rewindThread(message.threadId, message.id, canRestore && restore, last);
      window.dispatchEvent(new CustomEvent(FOCUS_COMPOSER_EVENT));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const question = t.message.rewindQuestion(options.after);
  return (
    <div
      role="alertdialog"
      aria-label={question}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
      data-closing={closing || undefined}
      inert={closing}
      className="yume-pop origin-top-right [--pop-shift:-4px] ml-auto flex max-w-[min(82%,620px)] flex-wrap items-center gap-x-2 gap-y-1.5 rounded-control bg-glow/12 px-3 py-2 text-xs text-ink"
      data-find-skip
    >
      <span className="min-w-0 flex-1 basis-48">{error ?? question}</span>
      {canRestore && (
        <label className="flex cursor-pointer items-center gap-1.5 text-ink-soft" title={t.message.restoreFilesHint}>
          <input type="checkbox" checked={restore} onChange={(e) => setRestore(e.target.checked)} disabled={busy} className="accent-sky" />
          {t.message.restoreFiles}
        </label>
      )}
      <button ref={cancel} type="button" onClick={onClose} disabled={busy} className="h-7 rounded-chip px-2.5 font-medium text-ink-soft hover:bg-cloud-line">
        {t.common.cancel}
      </button>
      <button type="button" onClick={() => void confirm()} disabled={busy} className="yume-press h-7 rounded-chip bg-sky px-2.5 font-medium text-white disabled:opacity-60">
        {t.message.rewind}
      </button>
    </div>
  );
}

/** Images already read, by daemon and path: rendering the thread again does not ask the daemon again. */
const sentImages = new Map<string, Promise<string | null>>();
const SENT_IMAGES_KEPT = 40;

/** The image sent with a message, as a data URL; null when it cannot be shown (too large, gone). */
function sentImage(threadId: string, path: string): Promise<string | null> {
  const key = `${getState().target?.url ?? ""}\0${path}`;
  const known = sentImages.get(key);
  if (known) {
    sentImages.delete(key);
    sentImages.set(key, known);
    return known;
  }
  const names = path.split(/[\\/]/);
  const file = names.slice(names.lastIndexOf(threadId) + 1).join("/");
  const read = call("attachments.read", { threadId, file }).then(
    (p) => (p.kind === "image" && p.dataUrl ? p.dataUrl : null),
    () => {
      // Not kept: the daemon may be back on the next render.
      sentImages.delete(key);
      return null;
    },
  );
  sentImages.set(key, read);
  if (sentImages.size > SENT_IMAGES_KEPT) sentImages.delete(sentImages.keys().next().value!);
  return read;
}

const isImage = (file: AttachmentPart) => file.mime.startsWith("image/");

/** A file in a sent message: images show as a preview, smaller when there are several, the rest (or an image that cannot load) as a chip. */
function SentAttachment({ threadId, file, small }: { threadId: string; file: AttachmentPart; small: boolean }) {
  const image = isImage(file);
  // undefined while loading, null when there is nothing to show.
  const [src, setSrc] = useState<string | null | undefined>(image ? undefined : null);
  useEffect(() => {
    if (!image) return;
    let live = true;
    void sentImage(threadId, file.path).then((url) => live && setSrc(url));
    return () => {
      live = false;
    };
  }, [image, threadId, file.path]);
  const label = `${file.name}, ${formatBytes(file.size)}`;

  if (src === undefined) return <li className={cx("animate-pulse rounded-control bg-cloud-shade", small ? "h-24 w-40" : "h-48 w-64")} aria-label={label} />;
  if (src)
    return (
      <li className="max-w-full">
        <ImageButton name={file.name} title={label} className="max-w-full rounded-control">
          {/* A very wide or very tall one is cropped: whole, it would be a line. */}
          <img src={src} alt="" className={cx("block min-w-12 rounded-control object-cover", small ? "h-24 max-w-48" : "max-h-48 min-h-12 max-w-full")} />
        </ImageButton>
      </li>
    );
  return (
    <li className="flex max-w-full items-center gap-1.5 rounded-chip bg-cloud-warm px-2 py-1 text-xs ring-1 ring-cloud-shade" title={file.path}>
      <IconFile width={14} height={14} className="shrink-0 text-ink-mute" />
      <span className="truncate">{file.name}</span>
      <span className="shrink-0 text-ink-mute">{formatBytes(file.size)}</span>
    </li>
  );
}

/** Not typed by the user: a routine that ran, or another Baku asking. One quiet line, its words behind a click. */
function SentBy({ origin, text }: { origin: Extract<MessagePart, { kind: "origin" }>; text: string }) {
  const t = useT();
  const Icon = origin.by === "routine" ? IconClock : IconMessage;
  return (
    <details className="group text-sm text-ink-mute">
      <summary className="flex cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
        <span className="h-px flex-1 bg-cloud-line" aria-hidden />
        <span className="flex min-w-0 items-center gap-1.5 rounded-full bg-cloud-line/70 px-3 py-1 text-xs hover:text-ink">
          <Icon width={14} height={14} className="shrink-0" />
          <span className="truncate">{t.baku.origin[origin.by](origin.name)}</span>
          <IconChevron width={13} height={13} className="shrink-0 transition-transform group-open:rotate-180" />
        </span>
        <span className="h-px flex-1 bg-cloud-line" aria-hidden />
      </summary>
      <p data-select-root className="mx-auto mt-2 max-w-[60ch] text-center whitespace-pre-wrap">
        {text}
      </p>
    </details>
  );
}

/** Lines from which a message shows its start only, and letters on a line, more or less. */
const LONG_LINES = 20;
const LINE = 75;
const isLong = (text: string) => text.split("\n").reduce((lines, line) => lines + (Math.ceil(line.length / LINE) || 1), 0) > LONG_LINES;

/** The user's words. A log or a file pasted there would push the replies screens apart: it opens on demand. */
function UserText({ text, threadId }: { text: string; threadId: string }) {
  const t = useT();
  const long = useMemo(() => isLong(text), [text]);
  // Keep plain pasted text literal. Only opt into Markdown when it contains link syntax.
  const links = /\]\s*(?:\(|\[)|^ {0,3}\[.+\]:|<https?:\/\//im.test(text);
  const [open, setOpen] = useState(false);
  return (
    <>
      <div data-folded={(long && !open) || undefined} className="text-pretty whitespace-pre-wrap [overflow-wrap:anywhere] data-folded:line-clamp-12">
        {links ? <RichText text={text} threadId={threadId} /> : text}
      </div>
      {long && (
        <button
          type="button"
          aria-expanded={open}
          onClick={(e) => {
            if (!open) return setOpen(true);
            const message = e.currentTarget.parentElement!;
            flushSync(() => setOpen(false));
            // Folded from its end: its start is far above.
            message.scrollIntoView({ block: "nearest" });
          }}
          className="mt-1 -ml-1.5 rounded-icon px-1.5 py-0.5 text-xs font-medium text-ink-soft hover:bg-cloud-shade hover:text-ink"
        >
          {open ? t.message.less : t.message.more}
        </button>
      )}
    </>
  );
}

/** User message, attachments included. */
function UserMessage({ message, rewind }: { message: Message; rewind?: RewindOptions }) {
  const t = useT();
  const [confirming, setConfirming] = useState(false);
  const { mounted, closing } = usePresence(confirming);
  // Text parts only: the attachments would add empty lines under it.
  const text = message.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join("\n");
  const files = message.parts.filter((p): p is AttachmentPart => p.kind === "attachment");
  const several = files.filter(isImage).length > 1;
  const design = message.parts.find((p) => p.kind === "design");
  const answer = message.parts.some((p) => p.kind === "answer");
  const origin = message.parts.find((p) => p.kind === "origin");
  if (origin) return <SentBy origin={origin} text={text} />;
  return (
    <div className="user-message space-y-2">
      {/* A finger hovers over nothing: the actions stay in view, under the words instead of beside them. */}
      <div className="group/msg flex items-end justify-end gap-1 pointer-coarse:flex-col-reverse">
        <div className="message-actions flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover/msg:opacity-100 has-[:focus-visible]:opacity-100 pointer-coarse:-mb-4 pointer-coarse:opacity-100">
          {text && <CopyButton text={text} label={t.message.copyMessage} />}
          {rewind && !confirming && (
            <button
              type="button"
              onClick={() => setConfirming(true)}
              aria-expanded={false}
              title={t.message.editHint}
              className="yume-press flex items-center gap-1 rounded-chip px-2 py-1 text-xs text-ink-mute hover:bg-cloud-line hover:text-ink"
            >
              <IconPencil width={14} height={14} />
              {t.message.edit}
            </button>
          )}
        </div>
        <div data-select-root className="max-w-[min(82%,620px)] scroll-mt-6 rounded-bubble rounded-br-icon bg-cloud-line px-4 py-2.5 leading-relaxed text-ink">
          {design && (
            <p className="mb-1 flex items-center gap-1.5 text-xs text-ink-soft">
              <IconBrush width={14} height={14} />
              {t.design.kinds[design.of]}
            </p>
          )}
          {answer && (
            <p className="mb-1 flex items-center gap-1.5 text-xs text-ink-soft">
              <IconHand width={14} height={14} />
              {t.chatUi.answer}
            </p>
          )}
          {text && <UserText text={text} threadId={message.threadId} />}
          {files.length > 0 && (
            <ul className={cx("flex flex-wrap items-end gap-1.5", text && "mt-2")}>
              {files.map((f, i) => (
                <SentAttachment key={i} threadId={message.threadId} file={f} small={several} />
              ))}
            </ul>
          )}
        </div>
      </div>
      {mounted && rewind && <RewindStrip closing={closing} message={message} options={rewind} onClose={() => setConfirming(false)} />}
    </div>
  );
}

/** The agent waits for an answer before it acts. Once answered, the question is a word on the step it was about. */
function ApprovalCard({ part, about, threadId, cwd, entering }: { entering: boolean; part: ApprovalPart; about?: ToolPart; threadId: string; cwd?: string }) {
  const t = useT();
  const { card, busy, decide } = useApproval(threadId, part.requestId, true);
  const title = relativeTo(toolTitle(part.title, t), cwd);
  const purpose = purposeOf(part);
  const details = askedDetails(part, cwd, about);
  return (
    <div
      ref={card}
      tabIndex={-1}
      data-approval-pending={threadId}
      className={cx(
        "@container/approval overflow-hidden rounded-control bg-cloud-warm shadow-[var(--shadow-ink)] ring-1 ring-glow/70 outline-none focus-visible:ring-2 focus-visible:ring-glow",
        entering && "yume-unfold",
      )}
      role="alertdialog"
      aria-label={t.message.allowTitle(title)}
    >
      <div className="flex items-start gap-3 px-4 pt-3.5 pb-3">
        <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-chip bg-glow/30 text-ink">
          <IconShield width={16} height={16} />
        </span>
        <p className={cx("min-w-0 flex-1 pt-1 text-sm text-ink", purpose ? "wrap-anywhere" : "truncate font-mono phone:wrap-anywhere phone:whitespace-normal")} title={title}>
          {purpose ?? title}
        </p>
      </div>
      {details && <div className="px-4 pb-3">{details}</div>}
      <p className="px-4 pb-3 text-xs text-ink-soft phone:hidden">
        {t.message.allowThreadHint}
      </p>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-cloud-line bg-cloud px-3 py-2.5">
        <button
          type="button"
          disabled={busy}
          onClick={() => void decide("deny")}
          className="flex items-center gap-2 rounded-chip px-3.5 py-1.5 text-sm font-medium text-ink-soft hover:bg-cloud-line hover:text-ink disabled:opacity-60 pointer-coarse:py-2.5"
        >
          {t.message.deny}
          <kbd className="font-sans text-2xs text-ink-mute pointer-coarse:hidden">{kbd("N")}</kbd>
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void decide("allow", true)}
          title={t.message.allowThreadHint}
          // In a narrow column (Compare) the two short answers stay together, this one goes under them.
          className="rounded-chip px-3.5 py-1.5 text-sm font-medium text-ink-soft ring-1 ring-cloud-shade hover:bg-cloud-line hover:text-ink disabled:opacity-60 @max-sm/approval:order-last @max-sm/approval:w-full pointer-coarse:py-2.5"
        >
          {t.message.allowThread}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void decide("allow")}
          className="flex items-center gap-2 rounded-chip bg-sky px-3.5 py-1.5 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)] hover:-translate-y-px disabled:opacity-60 pointer-coarse:py-2.5"
        >
          <span className="phone:hidden">{t.message.allowOnce}</span>
          <span className="hidden phone:inline">{t.message.allow}</span>
          <kbd className="font-sans text-2xs text-white/85 pointer-coarse:hidden">{kbd("Y")}</kbd>
        </button>
      </div>
    </div>
  );
}

/** Thin divider: this agent got the earlier conversation (or started without it). Details on hover. */
function ContextNotice({ part, entering }: { entering: boolean; part: Extract<MessagePart, { kind: "context" }> }) {
  const t = useT();
  const label = !part.shared ? t.message.contextOff : part.agents.length ? t.message.contextFrom(part.agents.join(", ")) : t.message.contextShared;
  const tokens = part.tokens >= 1000 ? `${Math.round(part.tokens / 1000)}k` : String(part.tokens);
  const detail = part.shared ? t.message.contextDetail(part.messages, tokens, part.omitted) : t.message.contextOffHint;
  return (
    <div className={cx("flex items-center gap-3 text-xs text-ink-mute", entering && "yume-context")} title={detail} role="note" aria-label={`${label}. ${detail}`} data-find-skip>
      <span className="h-px flex-1 bg-cloud-line" aria-hidden />
      <span aria-hidden>{label}</span>
      <span className="h-px flex-1 bg-cloud-line" aria-hidden />
    </div>
  );
}

/** Thin divider: the agent summarized what comes before, and how much room that gave back. */
function CompactionNotice({ part, entering }: { part: Extract<MessagePart, { kind: "compaction" }>; entering: boolean }) {
  const t = useT();
  const { beforeTokens: before, afterTokens: after } = part;
  // A short conversation can come out longer than it was: no sizes then.
  const freed = before !== undefined && after !== undefined && after < before;
  const label =
    part.status === "running"
      ? t.context.running
      : part.status === "failed"
        ? t.context.failed
        : freed
          ? t.context.doneSizes(formatTokens(before)!, formatTokens(after)!)
          : t.context.done;
  return (
    <div className={cx("flex items-center gap-3 text-xs text-ink-mute", entering && "yume-context")} title={part.status === "done" ? t.context.doneHint : undefined} role="note" data-find-skip>
      <span className="h-px flex-1 bg-cloud-line" aria-hidden />
      <span className="flex items-center gap-1.5">
        {part.status === "running" ? <StreamingMark label={t.common.running} /> : <IconCompact width={14} height={14} />}
        {label}
      </span>
      <span className="h-px flex-1 bg-cloud-line" aria-hidden />
    </div>
  );
}

/** Time since a turn started, once it is long enough to wonder. */
function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now - since < 5000 ? null : <span className="shrink-0 tabular-nums">{formatElapsed(now - since)}</span>;
}

/** What a Baku answers when a routine found nothing worth telling. Any other agent simply says so. */
function NothingNew({ threadId }: { threadId: string }) {
  const t = useT();
  const ofBaku = useBakus((d) => d.bakus?.some((b) => b.threadId === threadId));
  if (!ofBaku) return <RichText text={NOTHING_NEW} />;
  return (
    <p className="flex items-center gap-2 text-sm text-ink-mute">
      <IconCheck width={15} height={15} />
      {t.baku.nothingNew}
    </p>
  );
}

interface InReply {
  /** The agent is on it, or on the last of them. */
  live: boolean;
  /** How many parts the reply had when it was first shown: the others came while the reader was there. */
  initialParts: number;
  threadId: string;
  messageId: string;
  /** When the reply started. */
  since: number;
  cwd?: string;
  opened: Opened;
  onOpen: (key: string, open: boolean) => void;
}

/** What can change once a block is there. The rest is the reply's. */
const sameState = (a: InReply, b: InReply) => a.live === b.live && a.cwd === b.cwd && a.opened === b.opened;

/** One block of a reply. */
const ReplyPart = memo(
  function ReplyPart({ group, live, initialParts, threadId, messageId, since, cwd, opened, onOpen }: InReply & { group: Group }) {
    const t = useT();
    if (group.kind === "work") return <Work {...group} threadId={threadId} cwd={cwd} live={live} opened={opened} onOpen={onOpen} />;
    const { part, index } = group;
    const entering = index >= initialParts;
    switch (part.kind) {
      case "text": {
        if (part.text.trim() === NOTHING_NEW) return <NothingNew threadId={threadId} />;
        const stopped = stoppedReply(part.text);
        const text = stopped?.said ?? part.text;
        return (
          <>
            {text && <RichText text={text} caret={live} threadId={threadId} messageId={messageId} part={index} />}
            {stopped && <p className="text-sm text-ink-mute">{t.message.endings[stopped.ending] ?? stopped.ending}</p>}
          </>
        );
      }
      case "approval": {
        const ask = askOf(part);
        const props = { part, threadId, entering };
        return ask ? <AskCard ask={ask} {...props} /> : <ApprovalCard cwd={cwd} about={group.about} {...props} />;
      }
      case "context":
        return <ContextNotice entering={entering} part={part} />;
      case "artifact":
        return <ArtifactCard part={part} threadId={threadId} entering={entering} />;
      case "tool":
        return (
          <MakingArtifact part={part}>
            <Elapsed since={since} />
          </MakingArtifact>
        );
      case "compaction":
        return <CompactionNotice entering={entering} part={part} />;
      default:
        return null;
    }
  },
  (before, after) => sameState(before, after) && sameGroup(before.group, after.group),
);

/** About how tall a block is. */
function heightOf(group: Group): number {
  if (group.kind === "work") return 24;
  return group.part.kind === "text" ? textHeight(group.part.text) : 90;
}

/** Blocks of a reply in a row. The ones already written are left alone while it grows: a long turn has thousands. */
const Stretch = memo(
  function Stretch({ groups, live, ...reply }: InReply & { groups: Group[] }) {
    const last = groups.at(-1)!;
    const waits = groups.some((group) => group.kind === "single" && isBusy(group.part));
    return (
      <WhenNear
        className="space-y-3"
        now={waits || placeOf(last) >= reply.initialParts}
        text={() => groups.flatMap((group) => (group.kind === "single" && group.part.kind === "text" ? [group.part.text] : [])).join("\n\n")}
        height={() => groups.reduce((height, group) => height + heightOf(group) + 12, -12)}
      >
        {groups.map((group) => (
          <ReplyPart key={keyOf(group)} group={group} live={live && group === last} {...reply} />
        ))}
      </WhenNear>
    );
  },
  (before, after) => sameState(before, after) && before.groups.length === after.groups.length && before.groups.every((group, i) => sameGroup(group, after.groups[i]!)),
);

function keyOf(group: Group): string | number {
  if (group.kind === "work") return group.start;
  const { part, index } = group;
  return part.kind === "approval" ? part.requestId : part.kind === "artifact" ? part.artifactId : part.kind === "tool" ? part.toolId : index;
}

function AssistantMessage({ message, providerLabel, cwd, entering, latest }: { entering: boolean; latest: boolean; message: Message; providerLabel: string; cwd?: string }) {
  const t = useT();
  const [initialParts] = useState(entering ? 0 : message.parts.length);
  const [opened, setOpened] = useState<Opened>({});
  const onOpen = useCallback((key: string, open: boolean) => setOpened((all) => ({ ...all, [key]: open })), []);
  const streaming = message.state === "streaming";
  const stretches = stretchesOf(groupParts(message.parts, streaming));
  const lastGroup = stretches.at(-1)?.at(-1);
  const live = streaming && (lastGroup?.kind === "work" || lastGroup?.part === message.parts.at(-1));

  return (
    <div className="group/msg space-y-3">
      {stretches.map((groups, i) => (
        <Stretch
          key={i}
          groups={groups}
          live={live && i === stretches.length - 1}
          initialParts={initialParts}
          threadId={message.threadId}
          messageId={message.id}
          since={message.createdAt}
          cwd={cwd}
          opened={opened}
          onOpen={onOpen}
        />
      ))}
      {message.state === "error" && message.parts.length === 0 && <p className="text-sm text-ink-mute">{t.message.noReply}</p>}
      <ReplyFooter message={message} providerLabel={providerLabel} latest={latest} quiet={lastGroup?.kind === "single" && lastGroup.part.kind !== "tool" && isBusy(lastGroup.part)} />
    </div>
  );
}

/** Whether this part, at the end of a reply, already says what it waits for. */
const isBusy = (part: MessagePart) => part.kind === "tool" || (part.kind === "approval" && part.status === "pending") || (part.kind === "compaction" && part.status === "running");

function ReplyProgress({ message, provider }: { message: Message; provider: string }) {
  const t = useT();
  const [label, setLabel] = useState(() => workingLabel(provider, Date.now() - message.createdAt, null, t, getLocale()));
  useEffect(() => watchReply(message.id, onDaemonEvent, (rate) => {
    setLabel(workingLabel(provider, Date.now() - message.createdAt, rate, t, getLocale()));
  }), [message.id, message.createdAt, provider, t]);
  return <span className="tabular-nums" title={t.thread.liveTps}>{label}</span>;
}

/** Last line of a reply, who is working and since when, then how long it took. */
function ReplyFooter({ message, providerLabel, latest, quiet }: { message: Message; providerLabel: string; latest: boolean; quiet: boolean }) {
  const t = useT();
  const line = "flex min-h-7 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-mute";
  if (message.state === "streaming") {
    return (
      <div className={line} data-find-skip>
        {!quiet && (
          <>
            <StreamingMark label={t.common.running} className="mr-0.5" />
            <ReplyProgress key={message.id} message={message} provider={providerLabel} />
          </>
        )}
      </div>
    );
  }
  const reply = replyText(message);
  const label = workedLabel(providerLabel, message, t, getLocale());
  return (
    <div className={cx(line, "transition-opacity", !latest && "opacity-0 group-hover/msg:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100")} data-find-skip>
      {reply && <CopyButton text={reply} label={t.message.copyReply} className="-ml-2" />}
      {label && (
        <span className="select-none" title={formatMoment(message.updatedAt)}>
          {label}
        </span>
      )}
    </div>
  );
}

export const MessageView = memo(function MessageView({
  message,
  entering = false,
  removed = false,
  latest = false,
  providerLabel,
  cwd,
  rewindAfter,
  worktree,
}: {
  message: Message;
  entering?: boolean;
  removed?: boolean;
  /** Last reply of the thread: what can be done with it stays in view. */
  latest?: boolean;
  providerLabel: string;
  cwd?: string;
  /** User message the thread can rewind to ("Edit"): how many messages follow it. Absent while a turn runs or once settled. */
  rewindAfter?: number;
  /** Worktree thread: a rewind can restore the files too. */
  worktree?: boolean;
}) {
  const t = useT();
  const notice = steeringNotice(message);
  return (
    <div
      data-message={message.id}
      data-steered={notice ? "" : undefined}
      inert={removed}
      data-find-skip={removed || undefined}
      className={cx(removed ? "yume-removed" : entering && "yume-enter", notice && "w-fit max-w-full truncate text-xs text-ink-mute")}
    >
      {notice ? (
        t.message.endings[notice] ?? notice
      ) : message.role === "user" ? (
        <UserMessage message={message} rewind={rewindAfter === undefined ? undefined : { after: rewindAfter, worktree: Boolean(worktree) }} />
      ) : (
        <AssistantMessage entering={entering} latest={latest} message={message} providerLabel={providerLabel} cwd={cwd} />
      )}
    </div>
  );
});
