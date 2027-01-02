import { createContext, isValidElement, memo, useContext, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import ReactMarkdown, { defaultUrlTransform, type Components, type ExtraProps } from "react-markdown";
import remarkGfm from "remark-gfm";
import { fileType } from "@yume/protocol";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { fenceClosed } from "../lib/chat-ui.ts";
import { copyText } from "../lib/clipboard.ts";
import { openExternal } from "../lib/open-external.ts";
import { fileIn, fileLink } from "../lib/paths.ts";
import { isPhone } from "../lib/phone.ts";
import { soFar } from "../lib/streaming.ts";
import { useHighlighter } from "../lib/use-highlighter.ts";
import { call, getState, selectThread, set, showFile, useApp } from "../state/store.ts";
import { ChatUi } from "./ChatUi.tsx";
import { menuPoint, openContextMenu } from "./ContextMenu.tsx";
import { CopyButton } from "./CopyButton.tsx";
import { IconCheck, IconCopy } from "./icons.tsx";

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
  /** Character offset of the rendered markdown chunk within `text`. */
  offset: number;
}
const LinkThread = createContext<string | undefined>(undefined);
const ReplyContext = createContext<Reply | null>(null);

/** Fenced block: code, or an interface to draw when the agent wrote one and the daemon can run it. */
function Fence({ children, from, to }: { children?: ReactNode; from: number; to: number }) {
  const reply = useContext(ReplyContext);
  const framed = useApp((s) => Boolean(s.daemon?.frame));
  const code = isValidElement<{ className?: string; children?: ReactNode }>(children) ? children : null;
  const language = /language-([\w+#-]+)/.exec(code?.props.className ?? "")?.[1];
  const text = textOf(code?.props.children ?? children).replace(/\n$/, "");
  const offset = reply?.offset ?? 0;
  const start = from + offset;
  const end = to + offset;
  const streamingFence = Boolean(reply?.growing && !fenceClosed(reply.text.slice(start, end)));
  if (language !== "ui") return <CodeBlock language={language} text={text} streaming={streamingFence} />;
  const source = <CodeBlock language="html" text={text} streaming={streamingFence} />;
  if (!framed || !reply) return source;
  const { id, threadId } = reply;
  const done = !streamingFence;
  if (done && !text.trim()) return null;
  return (
    <ChatUi id={`${id}:${start}`} source={text} done={done} threadId={threadId}>
      {source}
    </ChatUi>
  );
}

/** Code on a sheet of its own, with its language and a copy button above. */
function CodeBlock({ language, text, streaming = false }: { language?: string; text: string; streaming?: boolean }) {
  const t = useT();
  const highlighter = useHighlighter(Boolean(language && text && !streaming));
  const html = useMemo(() => (streaming ? null : highlighter?.highlightCode(language, text) ?? null), [highlighter, language, text, streaming]);
  const code = "yume-code-paper yume-scroll overflow-x-auto px-4 pb-3.5 font-mono text-xs leading-[1.65] text-ink";
  return (
    <div className="group/code relative overflow-hidden rounded-control bg-cloud-warm ring-1 ring-cloud-shade">
      {language && (
        <p className="flex h-9 items-center px-4 text-xs text-ink-mute select-none" data-find-skip>
          {language}
        </p>
      )}
      {html !== null ? <pre className={code} dangerouslySetInnerHTML={{ __html: html }} /> : <pre className={cx(code, !language && "pt-3.5 pointer-coarse:pr-10")}>{text}</pre>}
      <CopyButton
        text={text}
        label={t.message.copyCode}
        className="absolute top-1 right-1 bg-cloud-warm opacity-0 group-hover/code:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
      />
    </div>
  );
}

/** Only project source links can use the active thread's review tools. */
export function sourceLink(href: string, cwd?: string) {
  const local = cwd && fileIn(href, cwd);
  return local && !fileType(local.path) ? local : null;
}

/** A comparison has no Files panel. Select the contender that owns the link first.
 * selectThread updates the active thread synchronously before loading messages. */
export function openSourceLink(threadId: string, href: string) {
  const state = getState();
  const comparison = state.comparisons.find((c) => c.id === state.activeComparisonId);
  if (isPhone() || (state.activeThreadId !== threadId && !comparison?.threadIds.includes(threadId))) return false;
  const thread = state.threads.find((t) => t.id === threadId && !t.bakuId);
  const local = sourceLink(href, thread?.cwd);
  if (!local) return false;
  if (state.activeThreadId !== threadId) void selectThread(threadId);
  showFile(threadId, local.path, local.line);
  return true;
}

/** Keep local paths out of browser navigation. Remote links only leave the app on click. */
function Link({ href = "", children }: { href?: string; children?: ReactNode }) {
  const t = useT();
  const threadId = useContext(LinkThread);
  const web = /^(https?:\/\/|mailto:)/i.test(href) && URL.canParse(href);
  const file = web || !threadId ? null : fileLink(href);
  if (!web && !file) return <span title={href || undefined}>{children}</span>;
  const follow = (e: MouseEvent) => {
    e.preventDefault();
    if (file && threadId) {
      if (!openSourceLink(threadId, href)) set({ viewer: { threadId, ...file } });
    } else if (web) void openExternal(href).catch(() => {});
  };
  const place = file?.path ?? href;
  const menu = (e: MouseEvent<HTMLElement>) => {
    // On selected words, theirs opens.
    const selection = getSelection()!;
    if (!selection.isCollapsed && selection.containsNode(e.currentTarget, true)) return;
    e.preventDefault();
    const copy = { id: "copy", label: file ? t.files.copyPath : t.phone.copyAddress, icon: <IconCopy width={16} height={16} />, onSelect: () => void copyText(place) };
    openContextMenu(menuPoint(e), place, [copy], e.currentTarget);
  };
  if (file) return (
    <button type="button" className="yume-file-link text-left" title={place} onClick={follow} onContextMenu={menu}>
      {children}
    </button>
  );
  return (
    <a href={href} rel="noopener noreferrer" title={place} onClick={follow} onAuxClick={(e) => e.button === 1 && follow(e)} onContextMenu={menu}>
      {children}
    </a>
  );
}

/** An image of the thread's folder shows. The app loads none from the web: its words lead there. */
function Picture({ src = "", alt }: { src?: string; alt?: string }) {
  const threadId = useContext(LinkThread);
  const cwd = useApp((s) => s.threads.find((t) => t.id === threadId)?.cwd);
  const path = cwd && fileIn(src, cwd)?.path;
  const [image, setImage] = useState<string>();
  useEffect(() => {
    if (!threadId || !path) return;
    let live = true;
    call("files.read", { threadId, path }).then(
      (file) => live && setImage(file.dataUrl),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [threadId, path]);
  return <Link href={src}>{image ? <img src={image} alt={alt} className="inline-block max-h-96 max-w-full rounded-control object-contain align-top" /> : alt || src}</Link>;
}

/** Keeps the paths of files, which look like unknown protocols ("C:/a.ts", "a.ts:12"). */
const urlTransform = (url: string, key: string) => (/^(href|src)$/.test(key) && /^(file:|workspace:|[a-z]:[\\/%])|^[^:]+\.\w+(:\d+)+$/i.test(url) ? url : defaultUrlTransform(url));

const components: Components = {
  a: ({ href, children }) => <Link href={href}>{children}</Link>,
  img: ({ src, alt }) => <Picture src={src} alt={alt} />,
  pre: ({ children, node }) => (
    <Fence from={node!.position!.start.offset!} to={node!.position!.end.offset!}>
      {children}
    </Fence>
  ),
  table: ({ children }) => (
    <div className="yume-scroll overflow-x-auto">
      <table>{children}</table>
    </div>
  ),
  // Box of a task list: "- [x] Done".
  input: ({ checked }) => (
    <span role="checkbox" aria-checked={checked} aria-disabled className="yume-task">
      {checked && <IconCheck width={11} height={11} strokeWidth={2.4} />}
    </span>
  ),
};

type Element = NonNullable<ExtraProps["node"]>;

/** Someone is writing: a mark right after the last word, however deep in a list. None after a block that is not text. */
function rehypeCaret() {
  return (tree: Pick<Element, "children">) => {
    let end: Element | undefined;
    let node = tree;
    for (;;) {
      const last = node.children.findLast((child) => child.type !== "text" || child.value.trim());
      if (last?.type !== "element" || !/^(p|h[1-6]|ul|ol|li|blockquote|pre|table|hr)$/.test(last.tagName)) break;
      if (/^(pre|table|hr)$/.test(last.tagName)) return;
      node = end = last;
    }
    end?.children.push({ type: "element", tagName: "span", properties: { className: ["yume-caret"] }, children: [] });
  };
}

/** "<br>" breaks the lines in the cell of a table. Any other HTML stays text. */
function rehypeBreaks() {
  const visit = ({ children }: Pick<Element, "children">) =>
    children.forEach((child, i) => {
      if (child.type === "element") visit(child);
      else if (child.type === "raw" && /^<br\s*\/?>$/i.test(child.value)) children[i] = { type: "element", tagName: "br", properties: {}, children: [] };
    });
  return visit;
}

const remarkPlugins = [remarkGfm];
const rehypePlugins = [rehypeBreaks];
const growingPlugins = [rehypeBreaks, rehypeCaret];

/** `caret`: someone is writing at the end of this text. */
export const Markdown = memo(function Markdown({ text, caret = false, threadId }: { text: string; caret?: boolean; threadId?: string }) {
  const reply = useContext(ReplyContext);
  return (
    <div data-select-root className="yume-prose">
      <LinkThread value={threadId ?? reply?.threadId}>
        <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={caret ? growingPlugins : rehypePlugins} components={components} urlTransform={urlTransform}>
          {text}
        </ReactMarkdown>
      </LinkThread>
    </div>
  );
});

export interface StreamingMarkdownSplit {
  settled: string;
  tail: string;
  offset: number;
}

const STREAMING_SPLIT_MIN = 1500;

/**
 * Splits a long reply being written at its last blank line outside of code and lists, so that only the end is read
 * again at each word. A reply with an interface stays whole: moved to the other half, it would load again.
 */
export function splitStreamingMarkdown(text: string): StreamingMarkdownSplit {
  if (text.length <= STREAMING_SPLIT_MIN) return { settled: "", tail: text, offset: 0 };

  let fenceChar: "`" | "~" | null = null;
  let fenceLen = 0;
  let lastSafeEnd = 0;
  let lastSafeStart = 0;
  let blankStart = -1;
  let pos = 0;

  while (pos < text.length) {
    const nl = text.indexOf("\n", pos);
    const lineEnd = nl === -1 ? text.length : nl;
    const nextPos = nl === -1 ? text.length : nl + 1;
    const rawLine = text.slice(pos, lineEnd);
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;

    if (fenceChar !== null) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (close && close[1]![0] === fenceChar && close[1]!.length >= fenceLen) {
        fenceChar = null;
        fenceLen = 0;
      }
      blankStart = -1;
    } else if (line.length === 0 || /^[ \t]*$/.test(line)) {
      if (blankStart === -1 && pos > 0) {
        blankStart = text[pos - 1] === "\n" ? pos - 1 : pos;
        if (blankStart > 0 && text[blankStart - 1] === "\r") blankStart--;
      }
    } else {
      if (blankStart > 0) {
        const gap = text.slice(blankStart, pos);
        if ((gap.includes("\n\n") || gap.includes("\r\n\r\n")) && !/^[ \t]/.test(line)) {
          lastSafeEnd = blankStart;
          lastSafeStart = pos;
        }
        blankStart = -1;
      }
      const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (open) {
        const marker = open[1]!;
        const info = open[2]!;
        if (/^\s*ui(\s|$)/.test(info)) return { settled: "", tail: text, offset: 0 };
        if (marker[0] === "~" || !info.includes("`")) {
          fenceChar = marker[0] as "`" | "~";
          fenceLen = marker.length;
        }
      }
    }

    pos = nextPos;
  }

  if (lastSafeEnd <= 0 || lastSafeStart >= text.length) return { settled: "", tail: text, offset: 0 };
  return {
    settled: text.slice(0, lastSafeEnd),
    tail: text.slice(lastSafeStart),
    offset: lastSafeStart,
  };
}

/** Text of a reply, with the interfaces the agent draws in it. `part`: which part of the message it is. */
export const ReplyText = memo(function ReplyText({
  text: written,
  caret = false,
  threadId,
  messageId,
  part,
}: {
  text: string;
  caret?: boolean;
  threadId: string;
  messageId: string;
  part: number;
}) {
  const text = caret ? soFar(written) : written;
  const split = useMemo(() => (caret ? splitStreamingMarkdown(text) : { settled: "", tail: text, offset: 0 }), [caret, text]);
  const id = `${messageId}:${part}`;
  // Settled chunks are closed and immutable, so their context stays stable as new deltas arrive.
  const settledReply = useMemo(() => ({ text: split.settled, growing: false, id, threadId, offset: 0 }), [split.settled, id, threadId]);
  const tailReply = useMemo(() => ({ text, growing: caret, id, threadId, offset: split.offset }), [text, caret, id, threadId, split.offset]);

  if (!caret || !split.settled) {
    return (
      <ReplyContext value={tailReply}>
        <Markdown text={text} caret={caret} />
      </ReplyContext>
    );
  }

  return (
    <>
      <ReplyContext value={settledReply}>
        <Markdown text={split.settled} caret={false} />
      </ReplyContext>
      <ReplyContext value={tailReply}>
        <Markdown text={split.tail} caret={true} />
      </ReplyContext>
    </>
  );
});
