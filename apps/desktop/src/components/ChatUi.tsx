import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { StreamingMark, cx } from "@yume/ui";
import type { FromFrame, Message } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { answersTo, uiText } from "../lib/chat-ui.ts";
import { openExternal } from "../lib/open-external.ts";
import { FOCUS_COMPOSER_EVENT } from "../lib/shortcuts.ts";
import { attempt, send, useApp } from "../state/store.ts";
import { IconAlert, IconCode } from "./icons.tsx";
import { SandboxFrame } from "./SandboxFrame.tsx";

const MAX_HEIGHTS = 200;
const EMPTY_MESSAGES: Message[] = [];
/** Heights already measured: a thread opened again does not move while its interfaces load. */
const heights = new Map<string, number>();

function getHeight(id: string): number | undefined {
  const value = heights.get(id);
  if (value !== undefined) {
    heights.delete(id);
    heights.set(id, value);
  }
  return value;
}

function setHeight(id: string, value: number): void {
  if (heights.has(id)) heights.delete(id);
  heights.set(id, value);
  if (heights.size > MAX_HEIGHTS) heights.delete(heights.keys().next().value!);
}
/** Until it is measured, about what an interface takes. */
const USUAL_HEIGHT = 240;
/** A page that always asks for more than it has would grow without end. */
const MAX_HEIGHT = 6000;

function scrollerOf(el: Element): Element | null {
  let box = el.parentElement;
  while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
  return box;
}

/** True once the element is less than a screen away. */
function useNear(ref: RefObject<HTMLElement | null>): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current!;
    const observer = new IntersectionObserver(([entry]) => entry!.isIntersecting && setNear(true), { root: scrollerOf(el), rootMargin: "100% 0px" });
    if (!near) observer.observe(el);
    return () => observer.disconnect();
  }, [near, ref]);
  return near;
}

/** A small interface drawn by the agent inside its reply. `children` is its source, as a code block. */
export function ChatUi({
  id,
  source,
  done,
  threadId,
  children,
}: {
  /** Names the block for good, in what it sends too: its message and its place in it. */
  id: string;
  source: string;
  /** False while the agent still writes the block. */
  done: boolean;
  threadId: string;
  children: ReactNode;
}) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const near = useNear(box);
  const [live] = useState(!done);
  const [size, setSize] = useState(() => ({ height: getHeight(id) ?? (done ? USUAL_HEIGHT : 0), eased: false }));
  const [error, setError] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);
  const sending = useRef(false);
  const threadMessages = useApp((s) => s.messages[threadId]);
  const threadQueue = useApp((s) => s.queues[threadId]);
  const sentRef = useRef<string[]>([]);
  const sent = useMemo(() => {
    const next = answersTo(id, threadMessages ?? EMPTY_MESSAGES, threadQueue);
    const prev = sentRef.current;
    if (prev.length === next.length && prev.every((v, i) => v === next[i])) return prev;
    sentRef.current = next;
    return next;
  }, [id, threadMessages, threadQueue]);
  const words = useMemo(() => (done && !showCode ? uiText(source) : ""), [done, showCode, source]);

  // What is read below a block out of sight stays where it is when the block takes its size.
  const before = useRef(size.height);
  useLayoutEffect(() => {
    const grown = size.height - before.current;
    before.current = size.height;
    const scroller = scrollerOf(box.current!);
    if (grown && !size.eased && scroller && box.current!.getBoundingClientRect().top < scroller.getBoundingClientRect().top) scroller.scrollTop += grown;
  }, [size]);

  const onMessage = (message: FromFrame) => {
    switch (message.type) {
      case "size": {
        const inUse = document.activeElement === box.current?.querySelector("iframe");
        setSize((now) => {
          const height = Math.min(done ? message.height : Math.max(now.height, message.height), MAX_HEIGHT);
          setHeight(id, height);
          return { height, eased: live || inUse };
        });
        return;
      }
      case "error":
        return setError(message.message);
      case "open":
        return attempt(openExternal(message.url));
      case "send":
        if (sending.current) return;
        sending.current = true;
        return attempt(
          send(threadId, { text: message.text, files: [], answerTo: id })
            .then(() => window.dispatchEvent(new CustomEvent(FOCUS_COMPOSER_EVENT)))
            .finally(() => (sending.current = false)),
        );
    }
  };

  return (
    <div ref={box} data-chat-ui className="group/ui relative">
      <div className="-mx-1" hidden={showCode}>
        <div className={cx("overflow-hidden", size.eased && "yume-ui-grow")} style={{ height: size.height }}>
          {near && (
            <SandboxFrame
              kind="ui"
              content={source}
              done={done}
              sent={sent}
              title={t.chatUi.title}
              className="block size-full scheme-light"
              onMessage={onMessage}
            />
          )}
        </div>
      </div>
      {words && (
        <p className="yume-ui-words" aria-hidden="true">
          {words}
        </p>
      )}
      {showCode && children}
      {error && (
        <p role="status" className="mt-1.5 flex items-start gap-1.5 text-sm text-ink-mute">
          <IconAlert width={16} height={16} className="mt-0.5 shrink-0" />
          <span className="min-w-0">
            {t.chatUi.failed}{" "}
            {showCode ? (
              <code>{error}</code>
            ) : (
              <button type="button" aria-expanded={false} onClick={() => setShowCode(true)} className="font-medium text-ink-soft underline underline-offset-3 hover:text-ink">
                {t.chatUi.showCode}
              </button>
            )}
          </span>
        </p>
      )}
      {/* In the margin of the column: nothing covers the interface, and nothing moves when it is done. */}
      <div className="absolute top-0 left-full flex w-5 justify-center" data-find-skip>
        {done ? (
          <button
            type="button"
            aria-expanded={showCode}
            aria-label={t.chatUi.code}
            title={t.chatUi.code}
            onClick={() => setShowCode(!showCode)}
            className={cx(
              "grid h-6 w-5 place-items-center rounded-icon text-ink-mute transition-[opacity,color,background-color] hover:bg-cloud-line hover:text-ink focus-visible:opacity-100",
              showCode ? "bg-cloud-line text-ink" : "opacity-0 group-hover/ui:opacity-100 pointer-coarse:hidden",
            )}
          >
            <IconCode width={15} height={15} />
          </button>
        ) : (
          <StreamingMark label={t.common.running} className="mt-2 scale-75" />
        )}
      </div>
    </div>
  );
}
