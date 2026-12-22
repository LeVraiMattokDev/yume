import { readFrameMessage, type FrameKind, type FromFrame, type ToFrame } from "@yume/protocol";
import { useEffect, useRef } from "react";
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

/**
 * Runs what an agent wrote, away from the app: the daemon serves the page, and the two only exchange the
 * messages of `frame.ts`. A daemon without `frame` cannot: the caller shows the code instead.
 */
export function SandboxFrame({ kind, content, done = true, sent, title, className, style, onMessage }: Props) {
  const src = useApp((s) => (s.target ? frameUrl(s.target.url, kind) : undefined));
  const theme = useApp((s) => s.theme);
  const frame = useRef<HTMLIFrameElement>(null);
  const ready = useRef(false);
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
    const listen = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const message = readFrameMessage(e.data);
      if (!message) return;
      if (message.type === "ready") {
        ready.current = true;
        postTheme();
        if (kind === "ui") void uiFonts().then(post, () => {});
        postContent();
        postSent();
      }
      // A page never acts on its own, only when the user has just clicked or typed in it.
      const focused = document.activeElement === frame.current;
      const asked = focused && navigator.userActivation?.isActive;
      if ((message.type === "send" || message.type === "open") && !asked) return;
      if (message.type === "escape" && !focused) return;
      latest.current.onMessage?.(message);
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [src]);

  return <iframe ref={frame} src={src} title={title} className={className} style={style} />;
}
