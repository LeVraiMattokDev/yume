import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cx } from "@yume/ui";
import type { Thread } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { kbd } from "../lib/kbd.ts";
import { useArtifacts } from "../state/artifacts.ts";
import { openTool, set, togglePanel, useApp, type Tool } from "../state/store.ts";
import { ArtifactsTool } from "./ArtifactsTool.tsx";
import { BrowserTool } from "./BrowserTool.tsx";
import { FilesTool } from "./FilesTool.tsx";
import { GitPanel } from "./GitPanel.tsx";
import { IconExpand, IconShrink, IconArtifact, IconClose, IconDiff, IconFolder, IconGlobe, IconTerminal } from "./icons.tsx";
import { Segmented, type SegmentOption } from "./Segmented.tsx";

const TABS = [
  { id: "files", Icon: IconFolder, keys: "Mod+Shift+E" },
  { id: "browser", Icon: IconGlobe, keys: "Mod+Shift+B" },
  { id: "git", Icon: IconDiff, keys: "Mod+Shift+G" },
  { id: "artifacts", Icon: IconArtifact, keys: "Mod+Shift+P" },
] as const;

/** Tabs that show their name beside their icon. */
type TabNames = "all" | "front" | "none";

const WIDTH_KEY = "yume.toolsWidth";
export const TOOLS_DEFAULT_WIDTH = 440;
const MIN_WIDTH = 320;
/** Room kept for the sidebar (264) and a readable conversation. */
const RESERVED = 264 + 440;

export function clampToolsWidth(width: number, windowWidth: number): number {
  return Math.round(Math.max(MIN_WIDTH, Math.min(width, windowWidth - RESERVED)));
}

function readWidth(): number {
  try {
    const saved = Number(localStorage.getItem(WIDTH_KEY));
    return Number.isFinite(saved) && saved > 0 ? saved : TOOLS_DEFAULT_WIDTH;
  } catch {
    return TOOLS_DEFAULT_WIDTH;
  }
}

/**
 * The tools column at the right of a thread: files, browser and changes behind one tab bar,
 * with the terminal one click away. Its left edge resizes it (drag, or arrow keys when focused).
 * Files, browser and artifacts stay mounted once opened, so a page or an open folder survives a tab switch.
 */
export function ToolsPanel({ thread }: { thread: Thread }) {
  const t = useT();
  const tool = useApp((s) => s.tool);
  const terminalOpen = useApp((s) => s.panels.terminal);
  const covering = useArtifacts((d) => d.full);
  const changes = useApp((s) => s.git[thread.id]?.files.length ?? 0);
  const [visited, setVisited] = useState<ReadonlySet<Tool>>(() => new Set([tool]));
  const wide = useApp((s) => s.reviewThreadId === thread.id && s.tool === "git");
  // The window owns approvals only while this panel hides the conversation.
  useLayoutEffect(() => () => set({ reviewThreadId: null }), [thread.id, tool, terminalOpen]);
  const [width, setWidth] = useState(readWidth);
  const [windowWidth, setWindowWidth] = useState(() => window.innerWidth);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; width: number } | null>(null);

  useEffect(() => setVisited((v) => (v.has(tool) ? v : new Set(v).add(tool))), [tool]);

  useEffect(() => {
    const onResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Tabs show their names when they fit next to the two buttons, else only the one in front does, else
  // none (German names at 320 px). Hidden copies measure what the names would need.
  const slot = useRef<HTMLDivElement>(null);
  const copies = useRef<HTMLDivElement>(null);
  const [names, setNames] = useState<TabNames>("all");
  useLayoutEffect(() => {
    const [all, front] = copies.current!.children as unknown as HTMLElement[];
    const fit = () => {
      const room = slot.current!.clientWidth;
      setNames(all!.offsetWidth <= room ? "all" : front!.offsetWidth <= room ? "front" : "none");
    };
    fit();
    const observer = new ResizeObserver(fit);
    for (const el of [slot.current!, all!, front!]) observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const badge = changes > 0 && (
    <span className="ml-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-glow px-1 text-[0.6875rem] font-semibold text-night-deep">{changes}</span>
  );
  const tabs = (named: TabNames): SegmentOption<Tool>[] =>
    TABS.map(({ id, Icon, keys }) => {
      const name = t.tools[id === "git" ? "changes" : id];
      const count = id === "git" && badge;
      const shown = named === "all" || (named === "front" && id === tool);
      return {
        id,
        label: shown ? (
          <>
            {name}
            {count}
          </>
        ) : (
          count || null
        ),
        name: shown ? undefined : count ? `${name} (${changes})` : name,
        icon: <Icon />,
        title: `${name} (${kbd(keys)})`,
      };
    });

  const shown = clampToolsWidth(width, windowWidth);
  const resize = (next: number) => {
    const value = clampToolsWidth(next, windowWidth);
    setWidth(value);
    try {
      localStorage.setItem(WIDTH_KEY, String(value));
    } catch {
      // storage unavailable: width not remembered
    }
  };

  return (
    <div data-review={wide ? "wide" : undefined} className={cx("relative h-full min-h-0 py-3 pr-3", covering && "z-40")} style={{ width: wide ? "100%" : shown }}>
      <div
        hidden={wide}
        role="separator"
        aria-orientation="vertical"
        aria-label={t.tools.resize}
        aria-valuenow={shown}
        aria-valuemin={MIN_WIDTH}
        aria-valuemax={Math.max(MIN_WIDTH, windowWidth - RESERVED)}
        tabIndex={0}
        title={t.tools.resize}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, width: shown };
          setDragging(true);
        }}
        onPointerMove={(e) => {
          if (drag.current) setWidth(clampToolsWidth(drag.current.width + drag.current.x - e.clientX, windowWidth));
        }}
        onPointerUp={(e) => {
          if (!drag.current) return;
          resize(drag.current.width + drag.current.x - e.clientX);
          drag.current = null;
          setDragging(false);
        }}
        onLostPointerCapture={() => {
          drag.current = null;
          setDragging(false);
        }}
        onDoubleClick={() => resize(TOOLS_DEFAULT_WIDTH)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") resize(shown + 24);
          else if (e.key === "ArrowRight") resize(shown - 24);
          else return;
          e.preventDefault();
        }}
        className="group absolute top-3 bottom-3 -left-2 z-10 flex w-3 cursor-col-resize justify-center outline-none"
      >
        <span
          className={cx(
            "my-auto h-12 w-1 rounded-full transition-colors",
            dragging ? "bg-sky" : "bg-transparent group-hover:bg-cloud-shade group-focus-visible:bg-glow pointer-coarse:bg-cloud-shade",
          )}
        />
      </div>

      <aside className="yume-slide-in flex h-full min-h-0 flex-col overflow-hidden rounded-panel bg-cloud shadow-[var(--shadow-ink-lg)]" aria-label={t.tools.label}>
        <header inert={covering} className="flex min-w-0 items-center gap-1 border-b border-cloud-line py-2.5 pr-2.5 pl-3">
          <div className="relative min-w-0 flex-1">
            {/* Scrolls rather than covering the buttons, should even the icons not fit. */}
            <div ref={slot} className="-my-1 overflow-x-auto py-1 [scrollbar-width:none]">
              <Segmented<Tool> label={t.tools.label} value={tool} onChange={(id) => openTool(id, false)} options={tabs(names)} />
            </div>
            <div aria-hidden className="invisible absolute top-0 left-0 size-0 overflow-hidden">
              <div ref={copies} className="flex w-max flex-col items-start">
                <Segmented<Tool> label="" value={tool} onChange={() => {}} options={tabs("all")} />
                <Segmented<Tool> label="" value={tool} onChange={() => {}} options={tabs("front")} />
              </div>
            </div>
          </div>
          {tool === "git" && (
            <HeaderButton active={wide} label={wide ? t.tools.restoreLayout : t.tools.expandReview} onClick={() => set({ reviewThreadId: wide ? null : thread.id })}>
              {wide ? <IconShrink width={17} height={17} /> : <IconExpand width={17} height={17} />}
            </HeaderButton>
          )}
          <HeaderButton active={terminalOpen} label={`${t.thread.terminal} (${kbd("Ctrl+`")})`} onClick={() => togglePanel("terminal")}>
            <IconTerminal width={17} height={17} />
          </HeaderButton>
          <HeaderButton label={t.tools.close} onClick={() => togglePanel("tools", false)}>
            <IconClose width={17} height={17} />
          </HeaderButton>
        </header>

        <div className="relative min-h-0 flex-1">
          {visited.has("files") && (
            <div hidden={tool !== "files"} className="yume-tool-in absolute inset-0">
              <FilesTool key={thread.id} thread={thread} active={tool === "files"} />
            </div>
          )}
          {visited.has("browser") && (
            <div hidden={tool !== "browser"} className="yume-tool-in absolute inset-0">
              <BrowserTool key={thread.projectId} projectId={thread.projectId} />
            </div>
          )}
          {/* Changes poll Git while shown: mounted only in front. */}
          {tool === "git" && (
            <div className="yume-tool-in absolute inset-0">
              <GitPanel key={thread.id} thread={thread} />
            </div>
          )}
          {visited.has("artifacts") && (
            <div hidden={tool !== "artifacts"} className={cx("yume-tool-in absolute inset-0", covering && "z-20")}>
              <ArtifactsTool key={thread.id} thread={thread} />
            </div>
          )}
          {/* While resizing, a frame would swallow the pointer. */}
          {dragging && <div className="absolute inset-0 cursor-col-resize" />}
        </div>
      </aside>
    </div>
  );
}

function HeaderButton({ active, label, onClick, children }: { active?: boolean; label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-label={label}
      title={label}
      className={cx(
        "grid size-8 shrink-0 place-items-center rounded-chip transition-colors",
        active ? "bg-sky/12 text-sky-ink" : "text-ink-mute hover:bg-cloud-line hover:text-ink",
      )}
    >
      {children}
    </button>
  );
}
