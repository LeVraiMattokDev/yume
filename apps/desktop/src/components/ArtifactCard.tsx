import { useEffect, useRef, useState, type ComponentType, type ReactNode, type RefObject, type SVGProps } from "react";
import { StreamingMark, cx } from "@yume/ui";
import type { ArtifactKind, MessagePart } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { drawingUrl, framedDocument } from "../lib/artifacts.ts";
import { showArtifact, useArtifacts, useContent } from "../state/artifacts.ts";
import { useApp } from "../state/store.ts";
import { IconCode, IconDrawing, IconNote, IconPage } from "./icons.tsx";
import { SandboxFrame } from "./SandboxFrame.tsx";

export const ARTIFACT_ICON: Record<ArtifactKind, ComponentType<SVGProps<SVGSVGElement>>> = {
  html: IconPage,
  svg: IconDrawing,
  markdown: IconNote,
  code: IconCode,
};

type ArtifactPart = Extract<MessagePart, { kind: "artifact" }>;
type ToolPart = Extract<MessagePart, { kind: "tool" }>;

const CARD = "max-w-[27.5rem] overflow-hidden rounded-control bg-cloud-warm ring-1 ring-cloud-shade";

/** What the agent made, as it was at this point of the thread. A click shows it in the panel. */
export function ArtifactCard({ part, threadId, entering }: { part: ArtifactPart; threadId: string; entering: boolean }) {
  const t = useT();
  const { artifactId, version, artifactKind: kind } = part;
  const now = useArtifacts((d) => d.artifacts?.find((a) => a.id === artifactId));
  const deleted = useArtifacts((d) => d.artifacts !== null) && !now;
  const frame = useApp((s) => s.daemon?.frame);
  const title = now?.title ?? part.title;
  const Icon = ARTIFACT_ICON[kind];
  const pictured = !deleted && (kind === "svg" || (kind === "html" && frame));
  return (
    <div className={cx(CARD, "relative", entering && "yume-unfold", !deleted && "transition-shadow hover:shadow-[var(--shadow-ink-sm)]")} data-find-skip>
      {pictured && <Preview artifactId={artifactId} version={version} kind={kind} />}
      <div className="flex items-center gap-3 px-3 py-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-chip bg-cloud-line text-ink-soft">
          <Icon width={17} height={17} />
        </span>
        <span className="min-w-0 flex-1">
          <span className={cx("block truncate text-sm font-medium", deleted ? "text-ink-mute" : "text-ink")}>{title}</span>
          <span className="block text-xs text-ink-mute">
            {deleted ? t.artifacts.deleted : t.artifacts.kindVersion(t.artifacts.kinds[kind], version)}
          </span>
        </span>
      </div>
      {!deleted && (
        <button
          type="button"
          onClick={() => showArtifact(threadId, artifactId, now && version < now.version ? version : null)}
          aria-label={version > 1 ? `${t.artifacts.open(title)}, ${t.artifacts.version(version)}` : t.artifacts.open(title)}
          className="absolute inset-0 rounded-control"
        />
      )}
    </div>
  );
}

/** The agent writes one: its card comes here. */
export function MakingArtifact({ part, children }: { part: ToolPart; children: ReactNode }) {
  const t = useT();
  const { id, title } = part.input as { id?: string; title?: string };
  const known = useArtifacts((d) => d.artifacts?.find((a) => a.id === id)?.title);
  return (
    <div className={cx(CARD, "yume-unfold flex items-center gap-3 px-3 py-2.5")}>
      <span className="grid size-8 shrink-0 place-items-center rounded-chip bg-cloud-line">
        <StreamingMark label={t.common.running} className="scale-75" />
      </span>
      <span className="min-w-0 truncate text-sm text-ink-soft">{known ? t.artifacts.changing(known) : title ? t.artifacts.makingOne(title) : t.artifacts.making}</span>
      <span className="ml-auto text-sm">{children}</span>
    </div>
  );
}

/** Whether the element is on screen, or about to be. */
function useNear(ref: RefObject<HTMLElement | null>): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setNear(entry!.isIntersecting), { rootMargin: "240px" });
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, [ref]);
  return near;
}

/** A small picture of it. A page is live, so it only runs near the screen: a long thread holds many of them. */
function Preview({ artifactId, version, kind }: { artifactId: string; version: number; kind: ArtifactKind }) {
  const box = useRef<HTMLDivElement>(null);
  const near = useNear(box);
  return (
    <div ref={box} aria-hidden inert className={cx("relative h-56 overflow-hidden border-b border-cloud-line", kind === "html" ? "bg-white" : "bg-cloud-line/60")}>
      {near && <Picture artifactId={artifactId} version={version} kind={kind} />}
    </div>
  );
}

function Picture({ artifactId, version, kind }: { artifactId: string; version: number; kind: ArtifactKind }) {
  const { content } = useContent(artifactId, version);
  if (!content) return null;
  if (kind === "svg") return <img src={drawingUrl(content.text)} alt="" className="yume-tool-in size-full object-contain" />;
  return (
    <SandboxFrame
      // The scripts of the last version would still be there in the same frame.
      key={content.version}
      kind="artifact"
      content={framedDocument(kind, content.text)}
      title=""
      // Wider than the card by a scrollbar, so the one of a long page stays out of the picture.
      className="yume-tool-in pointer-events-none absolute top-0 left-0 h-[calc(100%/0.35)] w-[calc(100%/0.35+17px)] origin-top-left scale-[0.35] border-0"
    />
  );
}
