import { readFrameMessage, type FrameKind, type FromFrame, type ToFrame } from "@yume/protocol";
import { cx } from "@yume/ui";
import { useEffect, useRef, useState } from "react";
import { uiFonts } from "../lib/chat-ui.ts";
import { frameUrl, themeTokens } from "../lib/frame.ts";
import { themeInfo } from "../lib/themes.ts";
import { useApp } from "../state/store.ts";

interface Props {
  kind: FrameKind;
  content: string;
  /** False while the agent still writes. */
  done?: boolean;
  /** `ui`: what the user already answered, so that the page shows it. */
  sent?: string[];
  title: string;
  className?: string;
  style?: React.CSSProperties;
  onMessage?: (message: FromFrame) => void;
}

/** A click counts for a few seconds: a page does not get a burst of actions out of it. */
const ACTION_GAP_MS = 1000;

type FrameListener = (e: MessageEvent) => void;
const frameListeners = new Map<HTMLIFrameElement, FrameListener>();
const windowCache = new WeakMap<MessageEventSource, { el: HTMLIFrameElement; listener: FrameListener }>();

function dispatchFrameMessage(e: MessageEvent) {
  const source = e.source;
  if (!source) return;
  const cached = windowCache.get(source);
  if (cached && frameListeners.get(cached.el) === cached.listener && cached.el.contentWindow === source) {
    cached.listener(e);
    return;
  }
  for (const [el, listener] of frameListeners) {
    if (el.contentWindow === source) {
      windowCache.set(source, { el, listener });
      listener(e);
      return;
    }
  }
}

function registerFrameListener(el: HTMLIFrameElement, listener: FrameListener): () => void {
  if (frameListeners.size === 0) window.addEventListener("message", dispatchFrameMessage);
  frameListeners.set(el, listener);
  return () => {
    if (frameListeners.get(el) === listener) frameListeners.delete(el);
    if (frameListeners.size === 0) window.removeEventListener("message", dispatchFrameMessage);
  };
}

/**
 * Runs what an agent wrote, away from the app: the daemon serves the page, and the two only exchange the
 * messages of `frame.ts`. A daemon without `frame` cannot: the caller shows the code instead.
 */
export function SandboxFrame({ kind, content, done = true, sent, title, className, style, onMessage }: Props) {
  const src = useApp((s) => (s.target ? frameUrl(s.target.url, kind) : undefined));
  const theme = useApp((s) => s.theme);
  const frame = useRef<HTMLIFrameElement>(null);
  const ready = useRef(false);
  // An empty page is white, on a dark theme too: it only shows once it has something on it.
  const [drawn, setDrawn] = useState(false);
  const actedAt = useRef(-ACTION_GAP_MS);
  const latest = useRef({ content, done, sent, theme, onMessage });
  latest.current = { content, done, sent, theme, onMessage };

  const post = (message: ToFrame) => {
    if (ready.current && src) frame.current?.contentWindow?.postMessage(message, new URL(src).origin);
  };
  const postTheme = () => post({ type: "theme", dark: themeInfo(latest.current.theme).dark, tokens: themeTokens() });
  const postContent = () => post({ type: "render", content: latest.current.content, done: latest.current.done });
  const postSent = () => latest.current.sent && post({ type: "sent", texts: latest.current.sent });

  useEffect(postContent, [content, done]);
  useEffect(() => void postSent(), [content, done, sent]);
  useEffect(postTheme, [theme]);

  useEffect(() => {
    ready.current = false;
    const el = frame.current;
    if (!el) return;
    const listen = (e: MessageEvent) => {
      const message = readFrameMessage(e.data);
      if (!message) return;
      if (message.type === "ready") {
        ready.current = true;
        postTheme();
        if (kind === "ui") void uiFonts().then(post, () => {});
        postContent();
        postSent();
      }
      if (message.type === "ready" || message.type === "size") setDrawn(message.type === "size");
      const focused = document.activeElement === frame.current;
      if (message.type === "send" || message.type === "open") {
        // The user has just clicked or typed in the page. On what, only the page knows: a message sent
        // this way is marked as such in the thread.
        const now = performance.now();
        if (!focused || !navigator.userActivation?.isActive || now - actedAt.current < ACTION_GAP_MS) return;
        actedAt.current = now;
      }
      if (message.type === "escape" && !focused) return;
      latest.current.onMessage?.(message);
    };
    return registerFrameListener(el, listen);
  }, [src]);

  return <iframe ref={frame} src={src} title={title} className={cx("transition-opacity duration-150", !drawn && "opacity-0", className)} style={style} />;
}
