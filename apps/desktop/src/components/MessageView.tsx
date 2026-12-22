import { createContext, isValidElement, memo, useContext, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode, type SVGProps } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { StreamingMark, cx } from "@yume/ui";
import { NOTHING_NEW, type Message, type MessagePart, type ToolCategory } from "@yume/protocol";
import { useT, type Messages } from "../i18n/index.ts";
import { isArtifactWrite } from "../lib/artifacts.ts";
import { askOf, toolTitle } from "../lib/baku.ts";
import { fenceClosed, withoutHalfFence } from "../lib/chat-ui.ts";
import { copyText } from "../lib/clipboard.ts";
import { formatTokens } from "../lib/format.ts";
import { highlightCode } from "../lib/highlight.ts";
import { kbd } from "../lib/kbd.ts";
import { openExternal } from "../lib/open-external.ts";
import { usePresence } from "../lib/presence.ts";
import { formatBytes, relativeTo } from "../lib/paths.ts";
import { FOCUS_COMPOSER_EVENT } from "../lib/shortcuts.ts";
import { useApproval } from "../lib/use-approval.ts";
import { useBakus } from "../state/bakus.ts";
import { call, rewindThread, threadCheckpoints, useApp } from "../state/store.ts";
import { ArtifactCard, MakingArtifact } from "./ArtifactCard.tsx";
import { AskCard } from "./baku/AskCard.tsx";
import { ChatUi } from "./ChatUi.tsx";
import { DiffView, diffStats } from "./DiffView.tsx";
import {
  IconAlert,
  IconBrush,
  IconCheck,
  IconCompact,
  IconChevron,
  IconClock,
  IconFile,
  IconGlobe,
  IconHand,
  IconCopy,
  IconMessage,
  IconPencil,
  IconPlan,
  IconPlug,
  IconSearch,
  IconShield,
  IconSparkle,
  IconTerminal,
  IconTool,
} from "./icons.tsx";

const remarkPlugins = [remarkGfm];

type ToolPart = Extract<MessagePart, { kind: "tool" }>;
type AttachmentPart = Extract<MessagePart, { kind: "attachment" }>;
type ApprovalPart = Extract<MessagePart, { kind: "approval" }>;
type ReasoningPart = Extract<MessagePart, { kind: "reasoning" }>;
/** What the agent does between two pieces of text: thinking and tool calls. */
type WorkPart = ToolPart | ReasoningPart;

/** Text of a message's text parts, as the clipboard and the composer get it. */
function messageText(message: Message, separator: string) {
  return message.parts
    .flatMap((p) => (p.kind === "text" && p.text.trim() ? [p.text.trim()] : []))
    .join(separator);
}

/** The daemon ends a stopped reply with "_Interrupted._": the same line in the reader's language. */
function withLocalEnding(text: string, t: Messages) {
  return text.replace(/_([^_]+)_$/, (line, ending: string) => (t.message.endings[ending] ? `_${t.message.endings[ending]}_` : line));
}

/** Small icon button that copies a text and shows a check for a moment. */
export function CopyButton({ text, label, className }: { text: string; label: string; className?: string }) {
  const t = useT();
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), 1500);
    return () => clearTimeout(timer);
  }, [done]);
  return (
    <button
      type="button"
      onClick={() => void copyText(text).then(() => setDone(true), () => {})}
      aria-label={done ? t.common.copied : label}
      title={done ? t.common.copied : label}
      className={cx("grid size-7 place-items-center rounded-chip transition-[opacity,color,background-color]", className)}
    >
      {done ? <IconCheck width={15} height={15} /> : <IconCopy width={15} height={15} />}
    </button>
  );
}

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
  }, [closing, message.threadId, message.turnId, options.worktree]);

  const confirm = async () => {
    if (performance.now() - armedAt.current < ARM_GUARD_MS) return;
    setBusy(true);
    setError(null);
    try {
      await rewindThread(message.threadId, message.id, canRestore && restore);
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

/** Images already read, by path: rendering the thread again does not ask the daemon again. */
const sentImages = new Map<string, Promise<string | null>>();
const SENT_IMAGES_KEPT = 40;

/** The image sent with a message, as a data URL; null when it cannot be shown (too large, gone). */
function sentImage(threadId: string, path: string): Promise<string | null> {
  const known = sentImages.get(path);
  if (known) return known;
  const names = path.split(/[\\/]/);
  const file = names.slice(names.lastIndexOf(threadId) + 1).join("/");
  const read = call("attachments.read", { threadId, file }).then(
    (p) => (p.kind === "image" && p.dataUrl ? p.dataUrl : null),
    () => {
      // Not kept: the daemon may be back on the next render.
      sentImages.delete(path);
      return null;
    },
  );
  sentImages.set(path, read);
  if (sentImages.size > SENT_IMAGES_KEPT) sentImages.delete(sentImages.keys().next().value!);
  return read;
}

/** A file in a sent message: images show as a preview, the rest (or an image that cannot load) as a chip. */
function SentAttachment({ threadId, file }: { threadId: string; file: AttachmentPart }) {
  const image = file.mime.startsWith("image/");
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

  if (src === undefined) return <li className="h-24 w-32 animate-pulse rounded-control bg-white/14" aria-label={label} />;
  if (src)
    return (
      <li className="max-w-full">
        <img src={src} alt={file.name} title={label} className="block max-h-48 max-w-full rounded-control object-contain" />
      </li>
    );
  return (
    <li className="flex max-w-full items-center gap-1.5 rounded-chip bg-white/14 px-2 py-1 text-xs" title={file.path}>
      <IconFile width={14} height={14} className="shrink-0 opacity-80" />
      <span className="truncate">{file.name}</span>
      <span className="shrink-0 text-white/65">{formatBytes(file.size)}</span>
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

/** User message: a piece of sky resting on the paper, attachments included. */
function UserMessage({ message, rewind }: { message: Message; rewind?: RewindOptions }) {
  const t = useT();
  const [confirming, setConfirming] = useState(false);
  const { mounted, closing } = usePresence(confirming);
  // Text parts only: the attachments would add empty lines under it.
  const text = message.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join("\n");
  const files = message.parts.filter((p): p is AttachmentPart => p.kind === "attachment");
  const design = message.parts.find((p) => p.kind === "design");
  const answer = message.parts.some((p) => p.kind === "answer");
  const origin = message.parts.find((p) => p.kind === "origin");
  if (origin) return <SentBy origin={origin} text={text} />;
  return (
    <div className="space-y-2">
      <div className="group/msg flex items-end justify-end gap-1">
        {rewind && text.trim() && !confirming && (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            title={t.message.editHint}
            className="flex shrink-0 items-center gap-1 rounded-chip px-2 py-1 text-xs text-ink-mute opacity-0 transition-opacity group-hover/msg:opacity-100 hover:bg-cloud-line hover:text-ink focus-visible:opacity-100"
          >
            <IconPencil width={14} height={14} />
            {t.message.edit}
          </button>
        )}
        <div data-select-root className="max-w-[min(82%,620px)] rounded-bubble rounded-br-icon bg-sky px-4 py-2.5 text-white shadow-[var(--shadow-ink-sm)]">
          {design && (
            <p className="mb-1 flex items-center gap-1.5 text-xs text-white/80">
              <IconBrush width={14} height={14} />
              {t.design.kinds[design.of]}
            </p>
          )}
          {answer && (
            <p className="mb-1 flex items-center gap-1.5 text-xs text-white/80">
              <IconHand width={14} height={14} />
              {t.chatUi.answer}
            </p>
          )}
          {text && <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p>}
          {files.length > 0 && (
            <ul className={cx("flex flex-wrap items-end gap-1.5", text && "mt-2")}>
              {files.map((f, i) => (
                <SentAttachment key={i} threadId={message.threadId} file={f} />
              ))}
            </ul>
          )}
        </div>
      </div>
      {mounted && rewind && <RewindStrip closing={closing} message={message} options={rewind} onClose={() => setConfirming(false)} />}
    </div>
  );
}

/** Plain text of a code element's children (react-markdown gives strings). */
function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return "";
}

/** The reply a fenced block is part of; null in other texts, where an interface stays code. */
interface Reply {
  text: string;
  /** The agent still writes this text. */
  growing: boolean;
  id: string;
  threadId: string;
  messageId: string;
}
const ReplyContext = createContext<Reply | null>(null);

/** Fenced block: code, or an interface to draw when the agent wrote one and the daemon can run it. */
function Fence({ children, from, to }: { children?: ReactNode; from: number; to: number }) {
  const reply = useContext(ReplyContext);
  const framed = useApp((s) => Boolean(s.daemon?.frame));
  const code = isValidElement<{ className?: string; children?: ReactNode }>(children) ? children : null;
  const language = /language-([\w+#-]+)/.exec(code?.props.className ?? "")?.[1];
  const text = textOf(code?.props.children ?? children).replace(/\n$/, "");
  if (language !== "ui") return <CodeBlock language={language} text={text} />;
  const source = <CodeBlock language="html" text={text} />;
  if (!framed || !reply) return source;
  const { id, threadId, messageId } = reply;
  const done = !reply.growing || fenceClosed(reply.text.slice(from, to));
  if (done && !text.trim()) return null;
  return (
    <ChatUi id={`${id}:${from}`} source={text} done={done} threadId={threadId} messageId={messageId}>
      {source}
    </ChatUi>
  );
}

/** Colored by language, with a copy button in its corner. */
function CodeBlock({ language, text }: { language?: string; text: string }) {
  const t = useT();
  const html = useMemo(() => highlightCode(language, text), [language, text]);
  // The pre stays the block (the caret rule skips it); its code scrolls, so the button stays put.
  return (
    <pre className="group/code relative" style={{ overflow: "visible", padding: 0 }}>
      {html !== null ? (
        <code className="yume-code yume-scroll block overflow-x-auto px-[1.1rem] py-[0.9rem]" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <code className="yume-scroll block overflow-x-auto px-[1.1rem] py-[0.9rem]">{text}</code>
      )}
      <CopyButton
        text={text}
        label={t.message.copyCode}
        className="absolute top-1.5 right-1.5 bg-night text-night-mute opacity-0 group-hover/code:opacity-100 hover:bg-white/10 hover:text-night-ink focus-visible:opacity-100"
      />
    </pre>
  );
}

/** Links leave the app for the system browser; the webview never navigates away. */
const markdownComponents: Components = {
  a: ({ href, children, node: _node, ...props }) => (
    <a
      {...props}
      href={href}
      onClick={(e) => {
        e.preventDefault();
        if (href && /^(https?:|mailto:)/i.test(href)) void openExternal(href).catch(() => {});
      }}
      title={href}
    >
      {children}
    </a>
  ),
  pre: ({ children, node }) => (
    <Fence from={node!.position!.start.offset!} to={node!.position!.end.offset!}>
      {children}
    </Fence>
  ),
};

/** `caret`: someone is writing at the end of this text. */
export const Markdown = memo(function Markdown({ text, caret = false }: { text: string; caret?: boolean }) {
  return (
    <div data-select-root className={cx("yume-prose", caret && "yume-caret-last")}>
      <ReactMarkdown remarkPlugins={remarkPlugins} components={markdownComponents}>
        {text}
      </ReactMarkdown>
    </div>
  );
});

/** Text of a reply, with the interfaces the agent draws in it. `part`: which part of the message it is. */
function ReplyText({ text: written, caret = false, threadId, messageId, part }: { text: string; caret?: boolean; threadId: string; messageId: string; part: number }) {
  const text = caret ? withoutHalfFence(written) : written;
  const reply = useMemo(() => ({ text, growing: caret, id: `${messageId}:${part}`, threadId, messageId }), [text, caret, threadId, messageId, part]);
  return (
    <ReplyContext value={reply}>
      <Markdown text={text} caret={caret} />
    </ReplyContext>
  );
}

const CATEGORY_ICON: Record<ToolCategory, ComponentType<SVGProps<SVGSVGElement>>> = {
  command: IconTerminal,
  read: IconFile,
  edit: IconPencil,
  search: IconSearch,
  web: IconGlobe,
  mcp: IconPlug,
  agent: IconSparkle,
  plan: IconPlan,
  other: IconTool,
};

function str(input: unknown, ...keys: string[]) {
  if (!input || typeof input !== "object") return undefined;
  for (const k of keys) {
    const v = (input as Record<string, unknown>)[k];
    if (typeof v === "string" && v) return v;
  }
  return undefined;
}

/** A tool call: one compact row that expands to its output, diff or parameters. */
function ToolBlock({ part, cwd }: { part: ToolPart; cwd?: string }) {
  const t = useT();
  const category = part.category ?? "other";
  const Icon = CATEGORY_ICON[category];
  const [verb, ...rest] = part.title.split(" · ");
  const target = relativeTo(rest.join(" · "), cwd);
  const stats = useMemo(() => (part.diff ? diffStats(part.diff) : null), [part.diff]);
  const command = category === "command" ? str(part.input, "command", "CommandLine", "cmd") : undefined;
  const hasBody = Boolean(part.output || part.diff || (category === "mcp" && part.input));
  // A failed call opens by itself: its output says what went wrong.
  const failed = part.status === "error" && hasBody;
  const [open, setOpen] = useState(failed);
  const [unfold, setUnfold] = useState(!failed);
  const [wasRunning] = useState(part.status === "running");
  useEffect(() => {
    if (failed) setOpen(true);
  }, [failed]);

  const row = (
    <>
      <span
        className={cx(
          "grid size-6 shrink-0 place-items-center rounded-chip",
          wasRunning && part.status !== "running" && "yume-result",
          part.status === "error" ? "bg-ember/12 text-ember-ink" : part.status === "running" ? "bg-glow/25 text-ink" : "bg-cloud-line text-ink-soft",
        )}
      >
        {part.status === "error" ? <IconAlert width={14} height={14} /> : <Icon width={14} height={14} />}
      </span>
      <span className="shrink-0 text-ink-soft">{t.message.verbs[verb!] ?? verb}</span>
      {target && <span className="min-w-0 truncate font-mono text-[0.8125rem] text-ink">{target}</span>}
      {stats && (stats.additions > 0 || stats.deletions > 0) && (
        <span className="shrink-0 font-mono text-2xs tabular-nums">
          <span className="text-leaf-ink">+{stats.additions}</span> <span className="text-ember-ink">−{stats.deletions}</span>
        </span>
      )}
      {part.status === "running" && <StreamingMark className="ml-1" label={t.common.running} />}
      {hasBody && <IconChevron width={15} height={15} className={cx("ml-auto shrink-0 text-ink-mute transition-transform", open && "rotate-180")} />}
    </>
  );

  if (!hasBody) return <div className="flex items-center gap-2.5 px-1 py-1 text-sm">{row}</div>;
  return (
    <div className={cx("rounded-control transition-colors", open && "bg-cloud-line/45 pb-2")}>
      <button
        type="button"
        onClick={() => {
          setUnfold(true);
          setOpen((v) => !v);
        }}
        aria-expanded={open}
        className="flex w-full items-center gap-2.5 rounded-control px-1 py-1 text-left text-sm hover:bg-cloud-line/60"
      >
        {row}
      </button>
      {open && (
        <div className={cx("mt-1 space-y-2 px-2", unfold && "yume-unfold")}>
          {category === "command" && (
            <pre className="yume-scroll max-h-80 overflow-auto rounded-icon bg-night px-3 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-night-ink shadow-[var(--shadow-ink-sm)]">
              {command && (
                <span className="text-night-mute">
                  <span className="text-glow select-none">$ </span>
                  {command}
                  {part.output ? "\n" : ""}
                </span>
              )}
              {part.output}
            </pre>
          )}
          {part.diff && (
            <div className="overflow-hidden rounded-icon bg-cloud-warm ring-1 ring-cloud-shade">
              <DiffView diff={part.diff} maxHeight={360} />
            </div>
          )}
          {category === "mcp" && part.input != null && (
            <pre className="yume-scroll max-h-48 overflow-auto rounded-icon bg-cloud-warm px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap text-ink-soft ring-1 ring-cloud-shade">
              {JSON.stringify(part.input, null, 2)}
            </pre>
          )}
          {category !== "command" && part.output && (
            <pre
              className={cx(
                "yume-scroll max-h-64 overflow-auto rounded-icon px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap",
                part.status === "error" ? "bg-ember/8 text-ink" : "bg-cloud-warm text-ink-soft ring-1 ring-cloud-shade",
              )}
            >
              {part.output}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

/** Approval card: the agent waits for an answer before acting. */
function ApprovalCard({ part, threadId, cwd, entering }: { entering: boolean; part: ApprovalPart; threadId: string; cwd?: string }) {
  const t = useT();
  const pending = part.status === "pending";
  const { card, busy, decide } = useApproval(threadId, part.requestId, pending);
  const command = str(part.input, "command", "CommandLine");
  const diff = str(part.input, "diff");
  const file = str(part.input, "file_path", "path", "notebook_path");
  const content = str(part.input, "content", "new_string");
  const [wasPending] = useState(pending);
  const hasDetails = Boolean(command || diff || content);

  const details = hasDetails && (
    <>
      {command ? (
        <pre className="yume-scroll max-h-40 overflow-auto rounded-icon bg-night px-3 py-2 font-mono text-xs whitespace-pre-wrap text-night-ink">
          <span className="text-glow select-none">$ </span>
          {command}
        </pre>
      ) : diff ? (
        <div className="overflow-hidden rounded-icon ring-1 ring-cloud-shade">
          <DiffView diff={diff} maxHeight={240} />
        </div>
      ) : (
        <pre className="yume-scroll max-h-40 overflow-auto rounded-icon bg-cloud-line/60 px-3 py-2 font-mono text-xs whitespace-pre-wrap text-ink-soft">
          {file && <span className="block text-ink-mute">{relativeTo(file, cwd)}</span>}
          {content}
        </pre>
      )}
    </>
  );

  return (
    <div
      ref={card}
      tabIndex={pending ? -1 : undefined}
      data-approval-pending={pending ? threadId : undefined}
      className={cx(
        "@container/approval overflow-hidden rounded-control bg-cloud-warm ring-1 outline-none",
        entering && "yume-unfold",
        pending ? "shadow-[var(--shadow-ink)] ring-glow/70 focus-visible:ring-2 focus-visible:ring-glow" : "ring-cloud-shade",
      )}
      role={pending ? "alertdialog" : undefined}
      aria-label={pending ? t.message.allowTitle(part.title) : undefined}
    >
      <div className="flex items-start gap-3 px-4 pt-3.5 pb-3">
        <span className={cx("mt-0.5 grid size-7 shrink-0 place-items-center rounded-chip", pending ? "bg-glow/30 text-ink" : "bg-cloud-line text-ink-soft")}>
          <IconShield width={16} height={16} />
        </span>
        <p className="min-w-0 flex-1 truncate pt-1 font-mono text-sm text-ink" title={part.title}>
          {relativeTo(part.title, cwd)}
        </p>
        {!pending && (
          <span
            className={cx(
              wasPending && "yume-result",
              "mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-2xs font-medium",
              part.status === "allowed" ? "bg-leaf/12 text-leaf-ink" : part.status === "denied" ? "bg-ember/10 text-ember-ink" : "bg-cloud-line text-ink-mute",
            )}
          >
            {part.status === "allowed" ? t.message.allowed : part.status === "denied" ? t.message.denied : t.message.expired}
          </span>
        )}
      </div>
      {pending && details && <div className="px-4 pb-3">{details}</div>}
      {!pending && details && (
        <details className="group px-4 pb-3 text-xs text-ink-mute">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded-icon hover:text-ink-soft [&::-webkit-details-marker]:hidden">
            {t.message.details}
            <IconChevron width={14} height={14} className="transition-transform group-open:rotate-180" />
          </summary>
          <div className="mt-2">{details}</div>
        </details>
      )}
      {pending && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-cloud-line bg-cloud px-3 py-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void decide("deny")}
            className="flex items-center gap-2 rounded-chip px-3.5 py-1.5 text-sm font-medium text-ink-soft hover:bg-cloud-line hover:text-ink disabled:opacity-60"
          >
            {t.message.deny}
            <kbd className="font-sans text-2xs text-ink-mute">{kbd("N")}</kbd>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void decide("allow", true)}
            title={t.message.allowThreadHint}
            // In a narrow column (Compare) the two short answers stay together, this one goes under them.
            className="rounded-chip px-3.5 py-1.5 text-sm font-medium text-ink-soft ring-1 ring-cloud-shade hover:bg-cloud-line hover:text-ink disabled:opacity-60 @max-sm/approval:order-last @max-sm/approval:w-full"
          >
            {t.message.allowThread}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void decide("allow")}
            className="flex items-center gap-2 rounded-chip bg-sky px-3.5 py-1.5 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)] hover:-translate-y-px disabled:opacity-60"
          >
            {t.message.allow}
            <kbd className="font-sans text-2xs text-white/75">{kbd("Y")}</kbd>
          </button>
        </div>
      )}
    </div>
  );
}

type Group = { kind: "work"; start: number; parts: WorkPart[] } | { kind: "single"; index: number; part: MessagePart };

/**
 * Thinking and tool calls in a row form one work block; text, approvals and notices stand alone. So does
 * an artifact being made; once done its card says it, and only a failed call goes with the others.
 */
function groupParts(parts: MessagePart[], streaming: boolean): Group[] {
  const groups: Group[] = [];
  parts.forEach((part, index) => {
    const last = groups[groups.length - 1];
    if (isArtifactWrite(part) && part.status !== "error") {
      if (part.status === "running" && streaming) groups.push({ kind: "single", index, part });
      return;
    }
    if (part.kind === "tool" || part.kind === "reasoning") {
      if (part.kind === "reasoning" && !part.text.trim()) return;
      if (last?.kind === "work") last.parts.push(part);
      else groups.push({ kind: "work", start: index, parts: [part] });
    } else groups.push({ kind: "single", index, part });
  });
  return groups;
}

/**
 * A work block folded into one line, so the replies stay readable. While it runs, the line shows
 * the current step; once done, how much was done. Failures stay visible on the line. Opens on click.
 */
function WorkGroup({ parts, cwd, live, since }: { parts: WorkPart[]; cwd?: string; live: boolean; since: number }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const tools = parts.filter((p): p is ToolPart => p.kind === "tool");
  const thought = parts.some((p) => p.kind === "reasoning");
  const failed = tools.filter((p) => p.status === "error").length;
  const last = parts[parts.length - 1];
  const done = [thought && t.message.thinking, tools.length > 0 && t.message.steps(tools.length)].filter(Boolean).join(", ");
  const now = live && last ? (last.kind === "tool" ? toolTitle(last.title, t) : t.message.thinking) : null;

  // Inside: thinking as quiet text, each run of calls as before (long runs still fold).
  const inner: ReactNode[] = [];
  for (let i = 0; i < parts.length; ) {
    const part = parts[i]!;
    if (part.kind === "reasoning") {
      inner.push(
        <p key={i} className="border-l-2 border-cloud-shade pl-3 text-sm whitespace-pre-wrap text-ink-mute [overflow-wrap:anywhere]">
          {part.text}
        </p>,
      );
      i++;
      continue;
    }
    const run: ToolPart[] = [];
    const start = i;
    while (i < parts.length && parts[i]!.kind === "tool") run.push(parts[i++] as ToolPart);
    inner.push(<ToolGroup key={start} parts={run} cwd={cwd} />);
  }

  return (
    <div className={cx("rounded-control transition-colors", open && "bg-cloud-line/30 pb-2")}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-2.5 rounded-control px-1 py-1 text-left text-sm text-ink-soft hover:bg-cloud-line/60 hover:text-ink"
      >
        <span className="grid size-6 shrink-0 place-items-center rounded-chip bg-cloud-line">
          {live ? <StreamingMark label={t.common.running} className="scale-75" /> : <IconTool width={14} height={14} />}
        </span>
        <span key={now ?? "done"} className={cx("min-w-0 truncate", live && "yume-tool-in")}>
          {now ?? done}
        </span>
        {live && tools.length > 1 && <span className="shrink-0 text-ink-mute">{t.message.steps(tools.length)}</span>}
        {live && <Elapsed since={since} />}
        {failed > 0 && (
          <span className="flex shrink-0 items-center gap-1 text-ember-ink">
            <IconAlert width={13} height={13} />
            {t.message.stepsFailed(failed)}
          </span>
        )}
        <IconChevron width={15} height={15} className={cx("ml-auto shrink-0 text-ink-mute transition-transform", open && "rotate-180")} />
      </button>
      {open && <div className="yume-unfold mt-1 space-y-2 px-1">{inner}</div>}
    </div>
  );
}

/** Past this many calls in a row, the earlier ones fold into one "12 steps" line. */
const FOLD_AFTER = 6;
/** Calls kept in view under the folded line: the latest progress stays visible. */
const KEEP_VISIBLE = 3;

/** A run of tool calls; a long one folds its beginning into one line that opens it again. */
function ToolGroup({ parts, cwd }: { parts: ToolPart[]; cwd?: string }) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const folds = parts.length > FOLD_AFTER && !expanded;
  const hidden = folds ? parts.slice(0, parts.length - KEEP_VISIBLE) : [];
  const shown = folds ? parts.slice(-KEEP_VISIBLE) : parts;
  const failed = hidden.filter((p) => p.status === "error").length;
  return (
    <div className="space-y-0.5 border-l-2 border-cloud-line pl-2.5">
      {folds && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          aria-expanded={false}
          className="flex w-full items-center gap-2.5 rounded-control px-1 py-1 text-left text-sm text-ink-soft hover:bg-cloud-line/60 hover:text-ink"
        >
          <span className="grid size-6 shrink-0 place-items-center rounded-chip bg-cloud-line">
            <IconTool width={14} height={14} />
          </span>
          {t.message.steps(hidden.length)}
          {failed > 0 && (
            <span className="flex items-center gap-1 text-ember-ink">
              <IconAlert width={13} height={13} />
              {t.message.stepsFailed(failed)}
            </span>
          )}
          <IconChevron width={15} height={15} className="ml-auto shrink-0 text-ink-mute" />
        </button>
      )}
      {shown.map((part) => (
        <ToolBlock key={part.toolId} part={part} cwd={cwd} />
      ))}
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
  const s = Math.floor((now - since) / 1000);
  if (s < 5) return null;
  return <span className="shrink-0 text-ink-mute/80 tabular-nums">{s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`}</span>;
}

/** What a Baku answers when a routine found nothing worth telling. Any other agent simply says so. */
function NothingNew({ threadId }: { threadId: string }) {
  const t = useT();
  const ofBaku = useBakus((d) => d.bakus?.some((b) => b.threadId === threadId));
  if (!ofBaku) return <Markdown text={NOTHING_NEW} />;
  return (
    <p className="flex items-center gap-2 text-sm text-ink-mute">
      <IconCheck width={15} height={15} />
      {t.baku.nothingNew}
    </p>
  );
}

function AssistantMessage({ message, providerLabel, cwd, entering }: { entering: boolean; message: Message; providerLabel: string; cwd?: string }) {
  const t = useT();
  const [initialParts] = useState(entering ? 0 : message.parts.length);
  const streaming = message.state === "streaming";
  const lastTextIndex = message.parts.map((p) => p.kind).lastIndexOf("text");
  const lastIsText = lastTextIndex === message.parts.length - 1;
  const waiting = message.parts.some((p) => p.kind === "approval" && p.status === "pending");
  const reply = streaming ? "" : withLocalEnding(messageText(message, "\n\n"), t);
  const groups = groupParts(message.parts, streaming);
  const lastGroup = groups[groups.length - 1];
  // The live work line already says the agent is busy, as does an artifact being made.
  const making = lastGroup?.kind === "single" && lastGroup.part.kind === "tool";
  const busyLine = streaming && !lastIsText && !waiting && lastGroup?.kind !== "work" && !making;

  return (
    <div className="group/msg space-y-3">
      {groups.map((group) => {
        if (group.kind === "work") return <WorkGroup key={group.start} parts={group.parts} cwd={cwd} live={streaming && group === lastGroup} since={message.createdAt} />;
        const { part, index: i } = group;
        switch (part.kind) {
          case "text":
            if (part.text.trim() === NOTHING_NEW) return <NothingNew key={i} threadId={message.threadId} />;
            return (
              <ReplyText
                key={i}
                text={withLocalEnding(part.text, t)}
                caret={streaming && i === lastTextIndex && lastIsText}
                threadId={message.threadId}
                messageId={message.id}
                part={i}
              />
            );
          case "approval": {
            const ask = askOf(part);
            const props = { part, threadId: message.threadId, entering: i >= initialParts };
            return ask ? <AskCard key={part.requestId} ask={ask} {...props} /> : <ApprovalCard key={part.requestId} cwd={cwd} {...props} />;
          }
          case "context":
            return <ContextNotice entering={i >= initialParts} key={i} part={part} />;
          case "artifact":
            return <ArtifactCard key={part.artifactId} part={part} threadId={message.threadId} entering={i >= initialParts} />;
          case "tool":
            return (
              <MakingArtifact key={part.toolId} part={part}>
                <Elapsed since={message.createdAt} />
              </MakingArtifact>
            );
          case "compaction":
            return <CompactionNotice entering={i >= initialParts} key={i} part={part} />;
          default:
            return null;
        }
      })}
      {busyLine && (
        <div className="flex items-center gap-2.5 pt-1 text-sm text-ink-mute">
          <StreamingMark label={t.common.running} />
          {t.message.working(providerLabel)}
          <Elapsed since={message.createdAt} />
        </div>
      )}
      {message.state === "error" && message.parts.length === 0 && <p className="text-sm text-ink-mute">{t.message.noReply}</p>}
      {reply && (
        <div className="-mt-1 flex" data-find-skip>
          <CopyButton
            text={reply}
            label={t.message.copyReply}
            className="-ml-1.5 text-ink-mute opacity-0 group-hover/msg:opacity-100 hover:bg-cloud-line hover:text-ink focus-visible:opacity-100"
          />
        </div>
      )}
    </div>
  );
}

export const MessageView = memo(function MessageView({
  message,
  entering = false,
  removed = false,
  providerLabel,
  cwd,
  rewindAfter,
  worktree,
}: {
  message: Message;
  entering?: boolean;
  removed?: boolean;
  providerLabel: string;
  cwd?: string;
  /** User message the thread can rewind to ("Edit"): how many messages follow it. Absent while a turn runs or once settled. */
  rewindAfter?: number;
  /** Worktree thread: a rewind can restore the files too. */
  worktree?: boolean;
}) {
  return (
    <div data-message={message.id} inert={removed} data-find-skip={removed || undefined} className={removed ? "yume-removed" : entering ? "yume-enter" : undefined}>
      {message.role === "user" ? (
        <UserMessage message={message} rewind={rewindAfter === undefined ? undefined : { after: rewindAfter, worktree: Boolean(worktree) }} />
      ) : (
        <AssistantMessage entering={entering} message={message} providerLabel={providerLabel} cwd={cwd} />
      )}
    </div>
  );
});
