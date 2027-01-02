import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { cx } from "@yume/ui";
import type { FileView, StreamKind } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { copyText } from "../lib/clipboard.ts";
import { isTauri } from "../lib/connection.ts";
import { followSelection } from "../lib/follow-selection.ts";
import { basename } from "../lib/format.ts";
import { formatBytes, streamSource } from "../lib/paths.ts";
import { reviewStep, sourceLines, type ReviewCursor } from "../lib/review.ts";
import { useHighlighter } from "../lib/use-highlighter.ts";
import { useMediaPlayback } from "../lib/use-media-playback.ts";
import { attempt, call, useApp, useHere, type ShownImage } from "../state/store.ts";
import { FilePath } from "./FilePath.tsx";
import { FindInCode } from "./FindInCode.tsx";
import { IconClose, IconCopy, IconDiff, IconExpand, IconExternal, IconFile, IconFolder } from "./icons.tsx";
import { Modal, PanelClosing, SoftButton } from "./Modal.tsx";
import { ReviewButton, reviewSelection, useReview } from "./ReviewNote.tsx";

/** A file, and the line to show in it. */
export interface Place {
  path: string;
  line?: number;
}

interface Options {
  version?: number;
  active?: boolean;
  onShowChange?: () => void;
  onClose: () => void;
}

type LocalFile = Place & { threadId: string };

/** Thumbnails already have their bytes and natural dimensions. Everything else needs a daemon read. */
export function FileViewer({ file, ...options }: Options & { file: LocalFile | ShownImage }) {
  if ("src" in file) return <ViewerModal image={file} name={file.name} onClose={options.onClose} />;
  return <LocalPreview key={JSON.stringify([file.threadId, file.path])} file={file} {...options} />;
}

function ViewerModal({ name, image, children, onClose }: {
  name: string;
  image?: ShownImage;
  children?: React.ReactNode;
  onClose: () => void;
}) {
  // Allow for panel padding and header. Tall images scroll at natural size.
  let width = 980;
  if (image) {
    const fit = image.height > image.width ? image.width : Math.min(image.width, ((window.innerHeight - 170) * image.width) / image.height);
    width = Math.max(fit + 56, 420);
  }
  return createPortal(
    <Modal title={name} width={width} onClose={onClose}>
      {image ? <Media key={image.src} kind="image" src={image.src} name={name} /> : children}
    </Modal>,
    document.body,
  );
}

type Preview = FileView | { error: string } | null;

function LocalPreview({ file, ...options }: Options & { file: LocalFile }) {
  const { threadId, path } = file;
  const { version } = options;
  const [preview, setPreview] = useState<Preview>(null);
  const closing = useContext(PanelClosing);
  const connection = useApp((s) => s.connection);
  const daemon = useApp((s) => s.target?.url);
  const [stream, setStream] = useState<ReturnType<typeof streamSource>>();
  // Background tree refreshes must not restart playback.
  const playing = useRef<typeof connection | null>(null);
  useEffect(() => {
    if (closing || playing.current === connection) return;
    let cancelled = false;
    call("files.view", { threadId, path })
      .then((p) => {
        if (cancelled) return;
        playing.current = "ticket" in p ? connection : null;
        // Keep the ticket bound to the issuing daemon even during a connection switch.
        setStream(daemon && "ticket" in p ? streamSource(daemon, p.ticket, p.kind === "pdf", isTauri()) : undefined);
        setPreview(p);
      })
      .catch((err: unknown) => !cancelled && setPreview({ error: err instanceof Error ? err.message : String(err) }));
    return () => {
      cancelled = true;
    };
  }, [threadId, path, version, connection, daemon, closing]);

  return <PreviewPane target={file} preview={preview} {...stream} {...options} />;
}

/** Explorer keeps the selection and split when its expanded preview closes. */
export function PreviewPane({ target, preview, src, framed, version, active = true, onShowChange, onClose }: Options & {
  target: LocalFile;
  preview: Preview;
  src?: string;
  framed?: boolean;
}) {
  const { threadId, path, line } = target;
  const place = useMemo(() => ({ path, line }), [path, line]);
  const t = useT();
  const here = useHere();
  const source = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const text = preview && !("error" in preview) && preview.kind === "text" ? preview.content : undefined;
  const highlighter = useHighlighter(Boolean(text));
  const html = useMemo(() => text ? highlighter?.highlight(path, text) ?? null : null, [highlighter, path, text]);

  const file = preview && !("error" in preview) ? preview : null;
  const [expanded, setExpanded] = useState(false);
  const name = basename(file?.path ?? path);
  const system = (action: "open" | "reveal") => attempt(call("files.system", { threadId, path, action }));
  const content = !preview ? <Notice>{t.common.loading}</Notice> : "error" in preview ? <Notice>{preview.error}</Notice> :
    preview.kind === "text" ? (
      <Code text={preview.content} html={html} truncated={preview.truncated ? t.files.truncated : null} place={place} scroller={scroller} />
    ) : preview.kind === "binary" ? (
      <div className="flex flex-col items-center gap-2 rounded-control bg-cloud-warm px-4 py-10 text-ink-soft">
        <IconFile width={40} height={40} />
        <strong className="max-w-full truncate">{name}</strong>
        <span className="text-xs">{t.files.binary}</span>
      </div>
    ) : "dataUrl" in preview ? active && <Media key={preview.path} kind="image" src={preview.dataUrl} name={name} />
    : src && active && <Media key={src} framed={framed} kind={preview.kind} src={src} name={name} />;
  const actions = here && file && (
    <div className="flex flex-wrap justify-end gap-2">
      <SoftButton onClick={() => system("reveal")}><IconFolder width={16} height={16} />{t.files.showFolder}</SoftButton>
      {file.canOpen && <SoftButton onClick={() => system("open")}><IconExternal width={16} height={16} />{t.files.openSystem}</SoftButton>}
    </div>
  );
  const details = file && (
    <>
      <FilePath path={file.path} className="text-xs" />
      <span className="shrink-0 text-2xs text-ink-mute">{formatBytes(file.size)}</span>
    </>
  );
  const modal = (
    <ViewerModal name={name} onClose={version === undefined ? onClose : () => setExpanded(false)}>
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-3">{details}</div>
        {text === undefined ? content : <div className="h-[60vh]">{content}</div>}
        {actions}
      </div>
    </ViewerModal>
  );
  if (version === undefined) return modal;

  return (
    <section className="flex min-h-0 flex-1 flex-col" aria-label={path}>
      <div className="flex min-w-0 items-center gap-2 px-4 pt-2.5 pb-1.5">
        {details ?? <FilePath path={path} className="text-xs" />}
        {text !== undefined && <ReviewButton target={() => ({ path, lines: selectedLines(source.current, text) })} />}
        {file && file.kind !== "text" && (
          <button type="button" onClick={() => setExpanded(true)} aria-label={t.files.expandPreview} title={t.files.expandPreview}
            className="shrink-0 rounded-icon p-1 text-ink-mute hover:bg-cloud-line hover:text-ink">
            <IconExpand width={15} height={15} />
          </button>
        )}
        {onShowChange && (
          <button
            type="button"
            onClick={onShowChange}
            className="shrink-0 rounded-icon p-1 text-ink-mute hover:bg-cloud-line hover:text-ink"
            aria-label={t.files.showInChanges}
            title={t.files.showInChanges}
          >
            <IconDiff width={15} height={15} />
          </button>
        )}
        {here && text !== undefined && (
          <button
            type="button"
            onClick={() => attempt(call("files.open", { threadId, path, line }))}
            className="shrink-0 rounded-icon p-1 text-ink-mute hover:bg-cloud-line hover:text-ink"
            aria-label={t.git.openInEditor}
            title={t.git.openInEditor}
          >
            <IconExternal width={15} height={15} />
          </button>
        )}
        <button
          type="button"
          onClick={() => void copyText(path)}
          className="shrink-0 rounded-icon p-1 text-ink-mute hover:bg-cloud-line hover:text-ink"
          aria-label={t.files.copyPath}
          title={t.files.copyPath}
        >
          <IconCopy width={15} height={15} />
        </button>
        <button
          type="button"
          onClick={onClose}
          className="shrink-0 rounded-icon p-1 text-ink-mute hover:bg-cloud-line hover:text-ink"
          aria-label={t.files.closePreview}
          title={t.files.closePreview}
        >
          <IconClose width={15} height={15} />
        </button>
      </div>
      {text !== undefined && <FindInCode view={scroller} kind="file" />}
      <div ref={source} className="yume-scroll min-h-0 flex-1 overflow-auto px-3 pb-3">
        {expanded && active ? modal : (
          <>
            {content}
            {text === undefined && actions}
          </>
        )}
      </div>
    </section>
  );
}

function Media({ kind, src, name, framed }: { kind: StreamKind; src: string; name: string; framed?: boolean }) {
  const t = useT();
  const [failed, setFailed] = useState(false);
  const fail = () => setFailed(true);
  const supported = useMediaPlayback(kind === "audio" || kind === "video");
  if (supported === undefined) return <Notice>{t.common.loading}</Notice>;
  // PreviewPane keeps the authorized system action available below this notice.
  if (!supported) return <Notice>{t.files.previewFailed}</Notice>;
  if (failed) return <Notice>{t.files.previewFailed}</Notice>;
  // The daemon serves only fixed markup here. Chromium disables native PDFs in sandboxed frames.
  if (framed) return (
    <iframe title={name} src={src} referrerPolicy="no-referrer" onError={fail}
      sandbox={kind === "pdf" ? undefined : "allow-same-origin"} allowFullScreen={kind === "video"}
      className={cx("w-full rounded-control", kind === "audio" ? "h-24" : "h-[62vh]")} />
  );
  switch (kind) {
    case "image":
      return <img className="mx-auto block max-w-full rounded-control" src={src} alt={name} onError={fail} />;
    case "video":
      return <video className="max-h-[62vh] w-full rounded-control bg-night" src={src} aria-label={name} controls playsInline onError={fail} />;
    case "audio":
      return <audio className="my-6 w-full" src={src} aria-label={name} controls onError={fail} />;
    case "pdf":
      // Chromium blocks its PDF plugin in sandboxed frames. Only the PDF ticket route
      // accepts this embed. The document sets no-referrer for object requests.
      return (
        <object className="h-[62vh] w-full rounded-control" aria-label={name} type="application/pdf" data={src} onError={fail}>
          <Notice>{t.files.previewFailed}</Notice>
        </object>
      );
  }
}

function Notice({ children }: { children: React.ReactNode }) {
  return <p className="rounded-control bg-cloud-warm px-4 py-3 text-sm text-ink-soft ring-1 ring-cloud-line">{children}</p>;
}

/** A text selection takes precedence over the line opened from search or reached with the keyboard. */
function selectedLines(box: HTMLElement | null, text: string) {
  const selected = reviewSelection(box);
  if (selected) return selected;
  const lit = box?.querySelector<HTMLElement>("[data-file-line]");
  if (lit) return sourceLines(text, Number(lit.dataset.fileLine), Number(lit.dataset.anchor));
}

/** Code on a piece of night sky, with line numbers. It scrolls to the line of `place`, which stays lit. */
export function Code({ text, html, truncated = null, place, scroller }: {
  text: string;
  html: string | null;
  truncated?: string | null;
  place?: Place;
  scroller?: React.RefObject<HTMLDivElement | null>;
}) {
  const t = useT();
  const review = useReview();
  const { count, numbers } = useMemo(() => {
    const n = Math.max(1, text.split("\n").length - (text.endsWith("\n") ? 1 : 0));
    return { count: n, numbers: Array.from({ length: n }, (_, i) => i + 1).join("\n") };
  }, [text]);
  const local = useRef<HTMLDivElement>(null);
  const box = scroller ?? local;
  const lit = useRef<HTMLSpanElement>(null);
  const [selection, select] = useState<{ place: Place; cursor: ReviewCursor }>();
  const initial = Math.max(1, Math.min(place?.line ?? 1, count)) - 1;
  const chosen = selection && selection.place === place && Math.max(selection.cursor.anchor, selection.cursor.head) < count ? selection.cursor : null;
  const cursor = chosen ?? { head: initial, anchor: initial };
  const first = Math.min(cursor.anchor, cursor.head) + 1;
  const last = Math.max(cursor.anchor, cursor.head) + 1;
  const top = (index: number) => `calc(0.75rem + ${index * 1.65}em)`;
  const move = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!place || e.altKey || e.ctrlKey || e.metaKey) return;
    const next = reviewStep(e.key, cursor, count, e.shiftKey);
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    select({ place, cursor: next });
  };
  // One keyboard stop for the whole file, regardless of how many lines it contains.
  const comment = (e: MouseEvent<HTMLButtonElement>) => {
    if (!place || !review) return;
    if (!e.detail) return review({ path: place.path, lines: sourceLines(text, first, last) });
    const el = e.currentTarget;
    const style = getComputedStyle(el);
    const y = e.clientY - el.getBoundingClientRect().top - parseFloat(style.paddingTop);
    const index = Math.floor(y / parseFloat(style.lineHeight));
    if (index < 0 || index >= count) return;
    select({ place, cursor: { anchor: index, head: index } });
    review({ path: place.path, lines: sourceLines(text, index + 1) });
  };
  useLayoutEffect(() => {
    if (box.current && lit.current) return followSelection(box.current, lit.current, chosen ? "nearest" : "line");
  }, [place, chosen, count, box]);
  const gutter = "sticky left-0 shrink-0 bg-night py-3 pr-3 pl-4 text-right whitespace-pre text-night-mute/60 select-none";
  return (
    <div ref={box} className="yume-scroll-sky h-full overflow-auto rounded-control bg-night shadow-[var(--shadow-ink-sm)]">
      <div className="relative flex min-w-max font-mono text-[0.8125rem] leading-[1.65]">
        {review && place ? (
          <button
            type="button" data-review-gutter title={t.git.lineKeys}
            aria-label={`${t.git.comment}, ${first === last ? t.git.line(first) : t.git.lines(first, last)}`}
            aria-description={t.git.lineKeys}
            onKeyDown={move}
            onClick={comment}
            onFocus={(e) => { if (e.currentTarget.matches(":focus-visible")) select({ place, cursor }); }}
            className={cx(gutter, "cursor-pointer hover:text-night-ink focus-visible:text-glow focus-visible:outline-offset-[-2px]")}
          >
            <span aria-hidden>{numbers}</span>
          </button>
        ) : <pre className={gutter} aria-hidden>{numbers}</pre>}
        {html !== null ? (
          <pre data-review-source className="yume-code py-3 pr-5 text-night-ink" dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <pre data-review-source className="py-3 pr-5 text-night-ink">{text}</pre>
        )}
        {first !== last && (
          <span aria-hidden className="pointer-events-none absolute inset-x-0 bg-glow/10"
            style={{ top: top(first - 1), height: `${(last - first + 1) * 1.65}em` }} />
        )}
        {(chosen || place?.line) && (
          <span
            ref={lit}
            data-file-line={cursor.head + 1}
            data-anchor={cursor.anchor + 1}
            aria-hidden
            className="pointer-events-none absolute inset-x-0 h-[1.65em] bg-glow/15"
            style={{ top: top(cursor.head) }}
          />
        )}
      </div>
      {truncated && <p className="sticky left-0 px-4 pb-3 text-xs text-night-mute">{truncated}</p>}
    </div>
  );
}
