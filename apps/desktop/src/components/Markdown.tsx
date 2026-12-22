import { createContext, isValidElement, memo, useContext, useMemo, type ReactNode } from "react";
import ReactMarkdown, { type Components, type ExtraProps } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { fenceClosed, withoutHalfFence } from "../lib/chat-ui.ts";
import { highlightCode } from "../lib/highlight.ts";
import { openExternal } from "../lib/open-external.ts";
import { useApp } from "../state/store.ts";
import { ChatUi } from "./ChatUi.tsx";
import { CopyButton } from "./CopyButton.tsx";
import { IconCheck } from "./icons.tsx";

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
  const html = useMemo(() => highlightCode(language, text), [language, text]);
  const code = "yume-code-paper yume-scroll overflow-x-auto px-4 pb-3.5 font-mono text-xs leading-[1.65] text-ink";
  return (
    <div className="group/code relative overflow-hidden rounded-control bg-cloud-warm ring-1 ring-cloud-shade">
      {language && (
        <p className="flex h-9 items-center px-4 text-xs text-ink-mute select-none" data-find-skip>
          {language}
        </p>
      )}
      {html !== null ? <pre className={code} dangerouslySetInnerHTML={{ __html: html }} /> : <pre className={cx(code, !language && "pt-3.5")}>{text}</pre>}
      <CopyButton
        text={text}
        label={t.message.copyCode}
        className="absolute top-1 right-1 bg-cloud-warm opacity-0 group-hover/code:opacity-100 focus-visible:opacity-100"
      />
    </div>
  );
}

const components: Components = {
  // Links leave the app for the system browser; the webview never navigates away.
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

const remarkPlugins = [remarkGfm];
const rehypePlugins = [rehypeCaret];

/** `caret`: someone is writing at the end of this text. */
export const Markdown = memo(function Markdown({ text, caret = false }: { text: string; caret?: boolean }) {
  return (
    <div data-select-root className="yume-prose">
      <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={caret ? rehypePlugins : undefined} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
});

/** Text of a reply, with the interfaces the agent draws in it. `part`: which part of the message it is. */
export function ReplyText({ text: written, caret = false, threadId, messageId, part }: { text: string; caret?: boolean; threadId: string; messageId: string; part: number }) {
  const text = caret ? withoutHalfFence(written) : written;
  const reply = useMemo(() => ({ text, growing: caret, id: `${messageId}:${part}`, threadId }), [text, caret, threadId, messageId, part]);
  return (
    <ReplyContext value={reply}>
      <Markdown text={text} caret={caret} />
    </ReplyContext>
  );
}
