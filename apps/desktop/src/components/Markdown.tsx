import { createContext, isValidElement, memo, useContext, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import ReactMarkdown, { defaultUrlTransform, type Components, type ExtraProps } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { isLoopback } from "../lib/browser-url.ts";
import { fenceClosed } from "../lib/chat-ui.ts";
import { copyText } from "../lib/clipboard.ts";
import { openExternal } from "../lib/open-external.ts";
import { fileIn } from "../lib/paths.ts";
import { isPhone } from "../lib/phone.ts";
import { soFar } from "../lib/streaming.ts";
import { useHighlighter } from "../lib/use-highlighter.ts";
import { call, showFile, showPage, useApp } from "../state/store.ts";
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
  const { id, threadId } = reply;
  const done = !reply.growing || fenceClosed(reply.text.slice(from, to));
  if (done && !text.trim()) return null;
  return (
    <ChatUi id={`${id}:${from}`} source={text} done={done} threadId={threadId}>
      {source}
    </ChatUi>
  );
}

/** Code on a sheet of its own, with its language and a copy button above. */
function CodeBlock({ language, text }: { language?: string; text: string }) {
  const t = useT();
  const highlighter = useHighlighter(Boolean(language && text));
  const html = useMemo(() => highlighter?.highlightCode(language, text) ?? null, [highlighter, language, text]);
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

/** Links open a file or a page of this machine beside the thread, or leave for the system browser; the webview never navigates away. */
function Link({ href = "", children }: { href?: string; children?: ReactNode }) {
  const t = useT();
  const threadId = useContext(ReplyContext)?.threadId;
  // Only a thread on screen has tools beside it: neither a comparison, a Baku nor a phone does.
  const cwd = useApp((s) => (threadId === s.activeThreadId && !isPhone() ? s.threads.find((t) => t.id === threadId && !t.bakuId)?.cwd : undefined));
  const web = /^(https?:|mailto:)/i.test(href);
  const file = web || !cwd ? null : fileIn(href, cwd);
  if (!web && !file) return <span title={href || undefined}>{children}</span>;
  const follow = (e: MouseEvent) => {
    e.preventDefault();
    if (file) showFile(threadId!, file.path, file.line);
    else if (cwd && isLoopback(href)) showPage(href);
    else void openExternal(href).catch(() => {});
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
  return (
    <a href={href} title={place} onClick={follow} onAuxClick={(e) => e.button === 1 && follow(e)} onContextMenu={menu}>
      {children}
    </a>
  );
}

/** An image of the thread's folder shows. The app loads none from the web: its words lead there. */
function Picture({ src = "", alt }: { src?: string; alt?: string }) {
  const threadId = useContext(ReplyContext)?.threadId;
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
const urlTransform = (url: string, key: string) => (/^(href|src)$/.test(key) && /^(file:|[a-z]:[\\/%])|^[^:]+\.\w+(:\d+)+$/i.test(url) ? url : defaultUrlTransform(url));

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
export const Markdown = memo(function Markdown({ text, caret = false }: { text: string; caret?: boolean }) {
  return (
    <div data-select-root className="yume-prose">
      <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={caret ? growingPlugins : rehypePlugins} components={components} urlTransform={urlTransform}>
        {text}
      </ReactMarkdown>
    </div>
  );
});

/** Text of a reply, with the interfaces the agent draws in it. `part`: which part of the message it is. */
export function ReplyText({ text: written, caret = false, threadId, messageId, part }: { text: string; caret?: boolean; threadId: string; messageId: string; part: number }) {
  const text = caret ? soFar(written) : written;
  const reply = useMemo(() => ({ text, growing: caret, id: `${messageId}:${part}`, threadId }), [text, caret, threadId, messageId, part]);
  return (
    <ReplyContext value={reply}>
      <Markdown text={text} caret={caret} />
    </ReplyContext>
  );
}
