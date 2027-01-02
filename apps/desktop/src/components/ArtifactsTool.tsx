import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cx } from "@yume/ui";
import { ARTIFACT_TITLE_MAX, type Artifact, type ArtifactVersionInfo, type FromFrame, type Thread } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { artifactFileName, fitPage, framedDocument, isPageError, languageOfArtifact, type PageWidth } from "../lib/artifacts.ts";
import { useBack } from "../lib/back.ts";
import { download } from "../lib/download.ts";
import { relativeTime } from "../lib/format.ts";
import { openExternal } from "../lib/open-external.ts";
import { useHighlighter } from "../lib/use-highlighter.ts";
import { openArtifacts, restoreVersion, setFull, showArtifact, useArtifacts, useContent } from "../state/artifacts.ts";
import { attempt, call, openScreen, send, useApp } from "../state/store.ts";
import { useSize } from "./ApprovalCards.tsx";
import { ARTIFACT_ICON } from "./ArtifactCard.tsx";
import { openMenuFrom, type MenuEntry } from "./ContextMenu.tsx";
import { CopyButton } from "./CopyButton.tsx";
import { Code } from "./FileViewer.tsx";
import {
  IconAlert,
  IconArtifact,
  IconCheck,
  IconChevron,
  IconClose,
  IconCode,
  IconDownload,
  IconExpand,
  IconEye,
  IconFit,
  IconMore,
  IconPencil,
  IconPhone,
  IconRefresh,
  IconScreen,
  IconShrink,
  IconTablet,
  IconTrash,
} from "./icons.tsx";
import { RichText } from "./RichText.tsx";
import { Popover } from "./Popover.tsx";
import { SandboxFrame } from "./SandboxFrame.tsx";
import { Segmented, type SegmentOption } from "./Segmented.tsx";

type View = "preview" | "code";

const MIME = { html: "text/html", svg: "image/svg+xml", markdown: "text/markdown", code: "text/plain" } as const;

/** What the agent made in this thread: one at a time, with its versions. */
export function ArtifactsTool({ thread }: { thread: Thread }) {
  const all = useArtifacts((d) => d.artifacts);
  const shown = useArtifacts((d) => d.shown[thread.id]);
  const [view, setView] = useState<View>("preview");
  const [width, setWidth] = useState<PageWidth>("fit");
  const own = useMemo(() => all?.filter((a) => a.threadId === thread.id), [all, thread.id]);
  const artifact = own?.find((a) => a.id === shown?.artifactId) ?? own?.[0];
  const empty = !artifact;
  // Left with nothing to cover the window with: the thread changed, or its last artifact was deleted.
  useEffect(() => () => setFull(false), [empty]);
  if (!own) return null;
  if (!artifact) return <Empty others={all!.length > 0} />;
  const version = (shown?.artifactId === artifact.id && shown.version) || artifact.version;
  return (
    <Viewer
      key={artifact.id}
      artifact={artifact}
      own={own}
      version={version}
      archived={Boolean(thread.archivedAt)}
      view={view}
      onView={setView}
      width={width}
      onWidth={setWidth}
    />
  );
}

function Empty({ others }: { others: boolean }) {
  const t = useT();
  return (
    <div className="grid h-full place-items-center p-6">
      <div className="flex max-w-[280px] flex-col items-center text-center">
        <span className="grid size-11 place-items-center rounded-full bg-sky/10 text-sky-ink">
          <IconArtifact width={22} height={22} />
        </span>
        <h2 className="mt-3 text-base font-semibold text-ink">{t.artifacts.emptyTitle}</h2>
        <p className="mt-1 text-sm text-ink-mute">{t.artifacts.emptyHint}</p>
        {others && (
          <button type="button" onClick={openArtifacts} className="yume-press mt-4 rounded-chip bg-cloud-line px-3 py-1.5 text-sm font-medium text-ink-soft hover:bg-cloud-shade hover:text-ink">
            {t.artifacts.all}
          </button>
        )}
      </div>
    </div>
  );
}

function Viewer({
  artifact,
  own,
  version,
  archived,
  view,
  onView,
  width,
  onWidth,
}: {
  artifact: Artifact;
  own: Artifact[];
  version: number;
  archived: boolean;
  view: View;
  onView: (view: View) => void;
  width: PageWidth;
  onWidth: (width: PageWidth) => void;
}) {
  const t = useT();
  const { id, threadId, kind } = artifact;
  // On a phone it is a screen of its own, over the thread.
  const phone = useApp((s) => s.screen === "artifact");
  const full = useArtifacts((d) => d.full) || phone;
  const leave = () => (phone ? openScreen(null) : setFull(false));
  useBack(full, leave);
  // An older service has no page to run these in: their code shows instead.
  const framed = useApp((s) => Boolean(s.daemon?.frame)) && (kind === "html" || kind === "svg");
  const { content, error, retry } = useContent(id, version);
  const [renaming, setRenaming] = useState(false);
  const [reloads, setReloads] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  const previewed = framed || kind === "markdown";
  const showsCode = !previewed || view === "code";

  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      leave();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [full]);

  const menu = (): MenuEntry[] => [
    ...(archived ? [] : [{ id: "rename", label: t.common.rename, icon: <IconPencil width={16} height={16} />, onSelect: () => setRenaming(true) }]),
    {
      id: "save",
      label: t.artifacts.save,
      icon: <IconDownload width={16} height={16} />,
      disabled: !content,
      onSelect: () => download(artifactFileName(artifact), content!.text, MIME[kind]),
    },
    { id: "all", label: t.artifacts.all, icon: <IconArtifact width={16} height={16} />, onSelect: openArtifacts },
    ...(archived
      ? []
      : [
          { id: "sep", separator: true as const },
          {
            id: "delete",
            label: t.common.delete,
            icon: <IconTrash width={16} height={16} />,
            danger: true,
            ask: { title: t.artifacts.deleteTitle(artifact.title), note: t.artifacts.deleteNote, action: t.common.delete },
            onSelect: () => attempt(call("artifacts.delete", { artifactId: id }).then(() => phone && leave())),
          },
        ]),
  ];

  // They fit on a phone, without the page widths beside them.
  const word = phone ? undefined : "@max-[25rem]/artifact:hidden";
  const views: SegmentOption<View>[] = [
    { id: "preview", icon: <IconEye />, name: t.artifacts.preview, label: <span className={word}>{t.artifacts.preview}</span>, title: t.artifacts.preview },
    { id: "code", icon: <IconCode />, name: t.artifacts.code, label: <span className={word}>{t.artifacts.code}</span>, title: t.artifacts.code },
  ];
  const names = t.artifacts.widths;
  const widths: SegmentOption<PageWidth>[] = [
    { id: "fit", icon: <IconFit />, label: null, name: names.fit, title: names.fit },
    { id: "desktop", icon: <IconScreen />, label: null, name: names.desktop, title: names.desktop },
    { id: "tablet", icon: <IconTablet />, label: null, name: names.tablet, title: names.tablet },
    { id: "phone", icon: <IconPhone />, label: null, name: names.phone, title: names.phone },
  ];

  const askToFix = async (message: string) => {
    await send(threadId, { text: t.artifacts.fixRequest(artifact.title, version, message), files: [] }, "auto", { key: `artifact:${version}:${id}` });
    leave();
  };

  return (
    <section
      role={full ? "dialog" : undefined}
      aria-modal={full || undefined}
      aria-label={artifact.title}
      className={cx("@container/artifact flex flex-col bg-cloud", full ? "yume-tool-in fixed inset-0" : "h-full", phone && "top-[max(0.375rem,var(--safe-top))] right-[max(0.375rem,var(--safe-right))] bottom-[max(0.375rem,var(--safe-bottom))] left-[max(0.375rem,var(--safe-left))] overflow-hidden rounded-panel")}
    >
      <div className={cx("px-3 py-2.5", previewed ? "@min-[44rem]/artifact:flex @min-[44rem]/artifact:gap-6" : "flex")}>
        <div className="flex min-w-0 flex-1 items-center gap-1">
          {phone && (
            <ToolButton label={t.common.close} onClick={leave}>
              <IconChevron width={20} height={20} className="rotate-90" />
            </ToolButton>
          )}
          {renaming ? <Rename artifact={artifact} onDone={() => setRenaming(false)} /> : <Title artifact={artifact} own={own} />}
          <Versions artifact={artifact} version={version} />
          {content ? (
            <CopyButton text={content.text} label={t.common.copy} className="size-8 shrink-0 phone:size-9" />
          ) : (
            <span className="size-8 shrink-0 phone:size-9" />
          )}
          <ToolButton label={t.artifacts.actions} onClick={(e) => openMenuFrom(e.currentTarget, t.artifacts.actions, menu())}>
            <IconMore width={17} height={17} />
          </ToolButton>
        </div>
        <div className={cx("flex min-w-0 items-center gap-1 @max-[20rem]/artifact:gap-0.5", previewed && "pt-1 @min-[44rem]/artifact:pt-0")}>
          {previewed && <Segmented<View> label={t.artifacts.view} value={view} onChange={onView} options={views} />}
          {previewed && <span className="flex-1" />}
          {kind === "html" && !showsCode && !phone && <Segmented<PageWidth> label={t.artifacts.width} value={width} onChange={onWidth} options={widths} />}
          {framed && !showsCode && (
            <ToolButton label={t.artifacts.reload} onClick={() => setReloads((n) => n + 1)}>
              <IconRefresh width={17} height={17} />
            </ToolButton>
          )}
          {!phone && (
            <ToolButton label={full ? t.artifacts.leaveFull : t.artifacts.full} onClick={() => setFull(!full)}>
              {full ? <IconShrink width={17} height={17} /> : <IconExpand width={17} height={17} />}
            </ToolButton>
          )}
        </div>
      </div>
      {version < artifact.version && <Older artifact={artifact} version={version} archived={archived} />}
      <div ref={body} tabIndex={-1} className="relative min-h-0 flex-1 border-t border-cloud-line outline-none">
        {content ? (
          <>
            {/* Kept behind the code: coming back finds the page as it was. */}
            {framed && (
              <div hidden={showsCode} className="absolute inset-0">
                <Page
                  key={`${content.version}:${reloads}`}
                  artifact={artifact}
                  text={content.text}
                  width={kind === "html" ? width : "fit"}
                  onEscape={() => (full ? leave() : body.current?.focus())}
                  onFix={archived || version < artifact.version ? undefined : askToFix}
                />
              </div>
            )}
            {showsCode && <Source artifact={artifact} text={content.text} />}
            {!showsCode && kind === "markdown" && (
              <div className="yume-scroll h-full overflow-y-auto px-6 py-5">
                <div className="mx-auto max-w-[72ch]">
                  <RichText text={content.text} />
                </div>
              </div>
            )}
          </>
        ) : (
          error && (
            <div role="alert" className="flex items-center gap-3 px-4 py-3 text-sm text-ink-soft">
              <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">{error}</p>
              <SmallButton onClick={retry}>{t.common.retry}</SmallButton>
            </div>
          )
        )}
      </div>
    </section>
  );
}

/** The title; it opens the list when the thread has several artifacts. */
function Title({ artifact, own }: { artifact: Artifact; own: Artifact[] }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const title = <span className="truncate text-sm font-semibold text-ink">{artifact.title}</span>;
  if (own.length < 2) {
    return (
      <h2 className="flex min-w-0 flex-1 px-1 @min-[44rem]/artifact:flex-initial" title={artifact.title}>
        {title}
      </h2>
    );
  }
  return (
    <div className="flex min-w-0 flex-1 @min-[44rem]/artifact:flex-initial">
      <button
        ref={button}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={artifact.title}
        className="flex h-8 min-w-0 items-center gap-1 rounded-chip px-1.5 hover:bg-cloud-line"
      >
        {title}
        <IconChevron width={15} height={15} className="shrink-0 text-ink-mute" />
      </button>
      <Popover anchor={button} open={open} onClose={() => setOpen(false)} width={320} prefer="down" label={t.artifacts.choose}>
        <ul role="listbox" aria-label={t.artifacts.choose} className="yume-scroll min-h-0 overflow-y-auto p-1.5">
          {own.map((a) => {
            const Icon = ARTIFACT_ICON[a.kind];
            return (
              <Choice
                key={a.id}
                selected={a.id === artifact.id}
                onSelect={() => {
                  setOpen(false);
                  if (a.id !== artifact.id) showArtifact(a.threadId, a.id);
                }}
              >
                <Icon width={16} height={16} className="shrink-0 text-ink-mute" />
                <span className="min-w-0 flex-1 truncate">{a.title}</span>
              </Choice>
            );
          })}
        </ul>
      </Popover>
    </div>
  );
}

/** Which version shows, and the others with what changed in each. */
function Versions({ artifact, version }: { artifact: Artifact; version: number }) {
  const t = useT();
  const { id, threadId } = artifact;
  const [open, setOpen] = useState(false);
  const [versions, setVersions] = useState<ArtifactVersionInfo[]>([]);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    attempt(call("artifacts.versions", { artifactId: id }).then((list) => live && setVersions([...list].reverse())));
    return () => {
      live = false;
    };
  }, [open, id, artifact.version]);

  if (artifact.version === 1) return null;
  return (
    <>
      <button
        ref={button}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={t.artifacts.versions}
        className="flex h-8 shrink-0 items-center gap-1 rounded-chip px-1.5 text-xs font-medium text-ink-mute hover:bg-cloud-line hover:text-ink"
      >
        {t.artifacts.version(version)}
        <IconChevron width={15} height={15} />
      </button>
      <Popover anchor={button} open={open && versions.length > 0} onClose={() => setOpen(false)} width={320} prefer="down" align="end" label={t.artifacts.versions}>
        <ul role="listbox" aria-label={t.artifacts.versions} className="yume-scroll min-h-0 overflow-y-auto p-1.5">
          {versions.map((v) => (
            <Choice
              key={v.version}
              selected={v.version === version}
              onSelect={() => {
                setOpen(false);
                showArtifact(threadId, id, v.version === artifact.version ? null : v.version);
              }}
            >
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-2">
                  <span className="flex-1 font-medium text-ink">{t.artifacts.version(v.version)}</span>
                  <span className="shrink-0 text-xs text-ink-mute">{relativeTime(v.createdAt)}</span>
                </span>
                {(v.note || v.version === 1) && <span className="block text-xs [overflow-wrap:anywhere] text-ink-mute">{v.note ?? t.artifacts.first}</span>}
              </span>
            </Choice>
          ))}
        </ul>
      </Popover>
    </>
  );
}

function Choice({ selected, onSelect, children }: { selected: boolean; onSelect: () => void; children: ReactNode }) {
  return (
    <li role="presentation">
      <button
        type="button"
        role="option"
        aria-selected={selected}
        onClick={onSelect}
        className="yume-item flex w-full items-center gap-2.5 rounded-item px-2.5 py-2 text-left text-sm text-ink-soft hover:bg-cloud-line focus-visible:bg-cloud-line"
      >
        {children}
        <IconCheck width={16} height={16} className={cx("shrink-0 text-sky-ink", !selected && "invisible")} />
      </button>
    </li>
  );
}

/** Over an older version: it stays on screen, whatever the agent makes next. */
function Older({ artifact, version, archived }: { artifact: Artifact; version: number; archived: boolean }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const restore = () => {
    setBusy(true);
    attempt(restoreVersion(artifact, version).finally(() => setBusy(false)));
  };
  return (
    <div className="yume-unfold flex flex-wrap items-center gap-x-1 gap-y-1.5 border-t border-cloud-line bg-glow/12 py-1.5 pr-2 pl-4 text-xs text-ink">
      <span className="flex-1 whitespace-nowrap">{t.artifacts.versionOf(version, artifact.version)}</span>
      <SmallButton onClick={() => showArtifact(artifact.threadId, artifact.id)}>{t.artifacts.seeLatest}</SmallButton>
      {!archived && (
        <SmallButton onClick={restore} disabled={busy}>
          {t.artifacts.restore}
        </SmallButton>
      )}
    </div>
  );
}

function Rename({ artifact, onDone }: { artifact: Artifact; onDone: () => void }) {
  const t = useT();
  const [value, setValue] = useState(artifact.title);
  const cancelled = useRef(false);
  const commit = () => {
    const title = value.trim();
    if (!cancelled.current && title && title !== artifact.title) attempt(call("artifacts.rename", { artifactId: artifact.id, title }));
    onDone();
  };
  return (
    <input
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        cancelled.current = e.key === "Escape";
        e.currentTarget.blur();
      }}
      maxLength={ARTIFACT_TITLE_MAX}
      aria-label={t.common.rename}
      className="h-8 min-w-0 flex-1 rounded-chip bg-cloud-warm px-1.5 text-sm font-semibold text-ink ring-2 ring-glow outline-none"
    />
  );
}

/** The page or the drawing itself, away from the app. */
function Page({
  artifact,
  text,
  width,
  onEscape,
  onFix,
}: {
  artifact: Artifact;
  text: string;
  width: PageWidth;
  onEscape: () => void;
  onFix?: (error: string) => Promise<void>;
}) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const room = useSize(box);
  const [failure, setFailure] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const page = useMemo(() => framedDocument(artifact.kind, text), [artifact.kind, text]);
  const { width: w, height: h, scale } = fitPage(width, room);

  const listen = (message: FromFrame) => {
    // The first one is the cause: the next ones often follow from it.
    if (message.type === "error" && isPageError(message.message)) setFailure((first) => first ?? message.message);
    else if (message.type === "open") attempt(openExternal(message.url));
    else if (message.type === "escape") onEscape();
  };

  return (
    <div ref={box} className="absolute inset-0 overflow-hidden bg-cloud-line/60">
      <div className={cx("mx-auto h-full overflow-hidden", w * scale < room.width && "ring-1 ring-cloud-shade")} style={{ width: w * scale }}>
        <SandboxFrame
          kind="artifact"
          content={page}
          title={artifact.title}
          onMessage={listen}
          className={cx("origin-top-left border-0", artifact.kind === "html" && "bg-white")}
          style={{
            width: w,
            height: h,
            transform: scale < 1 ? `scale(${scale})` : undefined,
            // A frame lighter than the theme gets an opaque background: a drawing lies on the panel's own.
            colorScheme: artifact.kind === "svg" ? "light" : undefined,
          }}
        />
      </div>
      {failure && (
        <div
          role="status"
          className="yume-enter absolute inset-x-3 bottom-3 mx-auto flex max-w-lg items-center gap-1 rounded-control bg-cloud py-2 pr-2 pl-3.5 text-sm shadow-[var(--shadow-ink)]"
        >
          <IconAlert width={16} height={16} className="mr-1.5 shrink-0 text-ember-ink" />
          <span className="min-w-0 flex-1">
            <span className="block text-ink">{t.artifacts.failed}</span>
            <span className="line-clamp-2 font-mono text-2xs [overflow-wrap:anywhere] text-ink-mute" title={failure}>
              {failure}
            </span>
          </span>
          {onFix && (
            <SmallButton
              disabled={asking}
              onClick={() => {
                setAsking(true);
                attempt(
                  onFix(failure)
                    .then(() => setFailure(null))
                    .finally(() => setAsking(false)),
                );
              }}
            >
              {t.artifacts.fix}
            </SmallButton>
          )}
          <button
            type="button"
            onClick={() => setFailure(null)}
            aria-label={t.common.close}
            title={t.common.close}
            className="grid size-7 shrink-0 place-items-center rounded-chip text-ink-mute hover:bg-cloud-line hover:text-ink"
          >
            <IconClose width={15} height={15} />
          </button>
        </div>
      )}
    </div>
  );
}

function Source({ artifact, text }: { artifact: Artifact; text: string }) {
  const language = languageOfArtifact(artifact);
  const highlighter = useHighlighter(Boolean(language && text));
  const html = useMemo(() => highlighter?.highlightCode(language, text) ?? null, [highlighter, language, text]);
  return (
    <div className="h-full p-3">
      <Code text={text} html={html} />
    </div>
  );
}

function ToolButton({ label, onClick, children }: { label: string; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="grid size-8 shrink-0 place-items-center rounded-chip text-ink-mute hover:bg-cloud-line hover:text-ink @max-[20rem]/artifact:w-7 phone:size-9 data-[menu-open]:bg-cloud-line data-[menu-open]:text-ink"
    >
      {children}
    </button>
  );
}

function SmallButton({ onClick, disabled, children }: { onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="yume-press shrink-0 rounded-chip px-2.5 py-1 text-xs font-medium text-sky-ink hover:bg-sky/8 disabled:opacity-50"
    >
      {children}
    </button>
  );
}
