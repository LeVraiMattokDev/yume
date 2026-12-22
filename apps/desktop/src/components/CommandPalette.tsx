import { Fragment, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cx } from "@yume/ui";
import { SEARCH_MAX, type MessageHit } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { inOrder } from "../lib/baku.ts";
import { canCompact } from "../lib/context.ts";
import { hasMod, kbd } from "../lib/kbd.ts";
import { MIN_SEARCH, useMessageSearch } from "../lib/message-search.ts";
import { moveActive, rankItems, type PaletteItem } from "../lib/palette.ts";
import { usePresence } from "../lib/presence.ts";
import { THEMES } from "../lib/themes.ts";
import { APPSHOT_ERROR_EVENT, takeAppShot } from "../lib/appshot.ts";
import { isTauri } from "../lib/connection.ts";
import { openArtifacts, showArtifact, useArtifacts } from "../state/artifacts.ts";
import { makeBaku, openBaku, useBakus } from "../state/bakus.ts";
import {
  NO_PROJECT,
  isNoProject,
  isOldDaemon,
  openDen,
  openMcp,
  openMessage,
  openProjectPicker,
  openScreen,
  selectComparison,
  selectThread,
  setTheme,
  startNewThread,
  startScratchThread,
  toggleArchived,
  useApp,
} from "../state/store.ts";
import { archiveOnScreen } from "../state/archive.ts";
import { startLineup } from "../state/compare.ts";
import { ARTIFACT_ICON } from "./ArtifactCard.tsx";
import { BakuFace } from "./baku/BakuFace.tsx";
import { COMPACT_EVENT } from "./ContextGauge.tsx";
import { IconArchive, IconArtifact, IconBranch, IconCamera, IconCompact, IconCompare, IconFolder, IconGauge, IconHome, IconPlug, IconPlus, IconSearch, IconSettings, IconSun } from "./icons.tsx";
import { MessageHitRow } from "./MessageHitRow.tsx";

let open = false;
const listeners = new Set<() => void>();
function setOpen(next: boolean) {
  if (open === next) return;
  open = next;
  for (const l of listeners) l();
}

/** Opens the command palette (Mod K, or the sidebar's Search button). */
export function openPalette() {
  setOpen(true);
}

/** A modal panel (Settings, MCP, a confirmation) owns the keyboard: no palette behind it. An approval card in a thread does not. */
const modalOpen = () => Boolean(document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]:not([data-approval-pending])'));

/** Titles and actions shown above the messages found, which stay in sight. */
const TITLES = 8;

interface Item extends PaletteItem {
  icon?: ReactNode;
  /** Shown on the right: project of a thread, shortcut of an action. */
  hint?: string;
  dim?: boolean;
  /** Set on a message: how its row reads. */
  hit?: MessageHit;
  run: () => void;
}

/** Search over threads, their messages, projects and actions, over the whole app. Mounted once (in the sidebar). */
export function CommandPalette() {
  const isOpen = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => open,
  );
  const { mounted, closing } = usePresence(isOpen);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!hasMod(e) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "k") return;
      if (!open && modalOpen()) return;
      e.preventDefault();
      setOpen(!open);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!mounted) return null;
  return createPortal(<Panel closing={closing} />, document.body);
}

function Panel({ closing }: { closing: boolean }) {
  const t = useT();
  const threads = useApp((s) => s.threads);
  const projects = useApp((s) => s.projects);
  const comparisons = useApp((s) => s.comparisons);
  // Agents are compared in a project: the current one, else the first.
  const compareIn = useApp((s) => (isOldDaemon(s) ? null : isNoProject(s) ? s.projects.find((p) => !p.scratch)?.id : s.activeProjectId));
  const showArchived = useApp((s) => s.showArchived);
  const bakus = useBakus((d) => d.bakus);
  const artifacts = useArtifacts((d) => d.artifacts);
  const compactable = useApp((s) => {
    const thread = s.screen ? undefined : s.threads.find((x) => x.id === s.activeThreadId);
    return thread?.status === "idle" && canCompact(thread, s.providers);
  });
  const archivable = useApp((s) => Boolean(s.activeComparisonId ?? s.threads.find((x) => x.id === s.activeThreadId && !x.archivedAt && !x.bakuId)));
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const before = useRef<Element | null>(null);
  const listId = useId();

  // Focus moves into the palette, and back where it was when it closes without running anything.
  useEffect(() => {
    before.current = document.activeElement;
    input.current?.focus();
  }, []);

  const { hits, slow } = useMessageSearch(query);
  const items = useMemo<Item[]>(() => {
    const nameOf = new Map(projects.map((p) => [p.id, p.scratch ? t.welcome.noProject : p.name]));
    const actions: Item[] = [
      { id: "a:new", label: t.sidebar.newThread, hint: kbd("Mod+N"), icon: <IconPlus width={16} height={16} />, run: () => startNewThread(), boost: 40 },
      ...(compareIn ? [{ id: "a:compare", label: t.compare.name, keywords: "agents models side by side", icon: <IconCompare width={16} height={16} />, run: () => (startNewThread(compareIn), startLineup()) }] : []),
      ...(archivable ? [{ id: "a:archive", label: t.archive.this, hint: kbd("Mod+Shift+A"), icon: <IconArchive width={16} height={16} />, run: archiveOnScreen }] : []),
      { id: "a:add-project", label: t.sidebar.addProject, keywords: "folder", icon: <IconFolder width={16} height={16} />, run: () => openProjectPicker("add") },
      { id: "a:projects", label: t.projects.manage, keywords: `${t.common.rename} ${t.sidebar.removeProject}`, icon: <IconFolder width={16} height={16} />, run: () => openProjectPicker("list") },
      { id: "a:settings", label: t.sidebar.settings, icon: <IconSettings width={16} height={16} />, run: () => openScreen("settings") },
      { id: "a:usage", label: t.sidebar.usage, icon: <IconGauge width={16} height={16} />, run: () => openScreen("usage") },
      ...(artifacts?.length ? [{ id: "a:artifacts", label: t.artifacts.all, keywords: "artifacts pages drawings", icon: <IconArtifact width={16} height={16} />, run: openArtifacts }] : []),
      ...(compactable
        ? [{ id: "a:compact", label: t.context.now, keywords: "compact context", icon: <IconCompact width={16} height={16} />, run: () => window.dispatchEvent(new CustomEvent(COMPACT_EVENT)) }]
        : []),
      { id: "a:mcp", label: t.sidebar.mcp, keywords: "mcp tools", icon: <IconPlug width={16} height={16} />, run: () => openMcp() },
      {
        id: "a:shortcuts",
        label: t.palette.shortcuts,
        hint: "?",
        keywords: "keys keyboard",
        icon: <span className="grid size-4 place-items-center text-xs font-semibold">?</span>,
        run: () => window.dispatchEvent(new CustomEvent("yume:shortcuts")),
      },
      ...(isTauri()
        ? [
            {
              id: "a:appshot",
              label: t.appshot.take,
              keywords: "screenshot screen capture appshot",
              icon: <IconCamera width={16} height={16} />,
              run: () => void takeAppShot().catch((e: unknown) => window.dispatchEvent(new CustomEvent(APPSHOT_ERROR_EVENT, { detail: String(e) }))),
            },
          ]
        : []),
      {
        id: "a:archived",
        label: showArchived ? t.palette.hideArchived : t.palette.showArchived,
        icon: <IconArchive width={16} height={16} />,
        run: toggleArchived,
      },
      ...THEMES.map((th) => ({
        id: `a:theme:${th.id}`,
        label: t.themes.skyLabel(t.themes[th.id]),
        keywords: `theme ${th.id}`,
        icon: <IconSun width={16} height={16} />,
        run: () => setTheme(th.id),
      })),
    ];
    const bakuItems: Item[] = bakus
      ? [
          { id: "a:bakus", label: t.baku.title, keywords: "bots browser", hint: kbd("Mod+Shift+D"), icon: <BakuFace look={{ coat: "indigo", mark: "moon" }} size={22} className="-mx-[3px]" />, run: openDen },
          { id: "a:baku", label: t.baku.create, keywords: "bots browser", icon: <IconPlus width={16} height={16} />, run: () => makeBaku() },
          ...inOrder(bakus).map((b) => ({ id: `b:${b.id}`, label: b.name, hint: t.baku.title, keywords: "baku", icon: <BakuFace look={b.look} size={22} className="-mx-[3px]" />, run: () => openBaku(b) })),
        ]
      : [];
    // Contenders share the title of their comparison: one entry leads to all of them, at the place of the latest.
    const comparisonOf = new Map(comparisons.flatMap((c) => c.threadIds.map((id) => [id, c] as const)));
    const listed = new Set<string>();
    const threadItems = threads.filter((x) => !x.bakuId).flatMap((x): Item[] => {
      const shared = { keywords: nameOf.get(x.projectId), hint: nameOf.get(x.projectId), dim: Boolean(x.archivedAt), boost: x.archivedAt ? -60 : 0 };
      const comparison = comparisonOf.get(x.id);
      if (!comparison) {
        const icon = x.worktree ? <IconBranch width={16} height={16} /> : <span className="grid size-4 place-items-center"><span className="size-1.5 rounded-full bg-current opacity-60" /></span>;
        return [{ ...shared, id: `t:${x.id}`, label: x.title, icon, run: () => void selectThread(x.id) }];
      }
      if (listed.has(comparison.id)) return [];
      listed.add(comparison.id);
      return [{ ...shared, id: `c:${comparison.id}`, label: comparison.title, icon: <IconCompare width={16} height={16} />, run: () => void selectComparison(comparison.id) }];
    });
    const artifactItems = (artifacts ?? []).flatMap((a): Item[] => {
      const thread = threads.find((x) => x.id === a.threadId);
      if (!thread) return [];
      const Icon = ARTIFACT_ICON[a.kind];
      return [
        {
          id: `f:${a.id}`,
          label: a.title,
          keywords: t.artifacts.kinds[a.kind],
          hint: thread.title,
          dim: Boolean(thread.archivedAt),
          icon: <Icon width={16} height={16} />,
          run: () => showArtifact(a.threadId, a.id),
        },
      ];
    });
    const projectItems: Item[] = [
      { id: `p:${NO_PROJECT}`, label: t.sidebar.newThreadIn(t.welcome.noProject), icon: <IconHome width={16} height={16} />, run: startScratchThread },
      ...projects
        .filter((p) => !p.scratch)
        .map((p) => ({
          id: `p:${p.id}`,
          label: t.sidebar.newThreadIn(p.name),
          keywords: p.name,
          hint: t.palette.projects,
          icon: <IconFolder width={16} height={16} />,
          run: () => startNewThread(p.id),
        })),
    ];
    if (!query.trim()) {
      // Nothing typed: the latest threads, then the actions.
      return [...threadItems.filter((x) => !x.dim).slice(0, 6), ...bakuItems, ...actions];
    }
    const messages = hits.flatMap<Item>((hit) => {
      const thread = threads.find((x) => x.id === hit.threadId);
      if (!thread || (thread.bakuId && !bakus)) return [];
      const hint = thread.bakuId ? t.baku.title : nameOf.get(thread.projectId);
      return [{ id: `m:${hit.messageId}`, label: thread.title, hint, dim: Boolean(thread.archivedAt), hit, run: () => void openMessage(hit) }];
    });
    const titles = rankItems([...actions, ...bakuItems, ...threadItems, ...artifactItems, ...projectItems], query, query.trim().length < MIN_SEARCH ? 40 : TITLES);
    return [...titles, ...messages];
  }, [threads, projects, comparisons, bakus, artifacts, compareIn, compactable, archivable, showArchived, query, hits, t]);

  const current = Math.min(active, items.length - 1);

  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${current}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const close = (restore: boolean) => {
    setOpen(false);
    if (restore && before.current instanceof HTMLElement && before.current.isConnected) before.current.focus();
  };

  const runItem = (item: Item | undefined) => {
    if (!item) return;
    close(false);
    item.run();
  };

  const optionId = (i: number) => `${listId}-${i}`;

  return (
    <div
      data-closing={closing || undefined}
      className="yume-backdrop fixed inset-0 z-50 flex justify-center bg-[rgb(9_24_61/0.25)] px-6 pt-[12vh]"
      onMouseDown={(e) => e.target === e.currentTarget && close(true)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t.palette.label}
        data-closing={closing || undefined}
        // The focus stays in the field, whatever is clicked: Escape and the arrows keep working.
        onMouseDown={(e) => e.target !== input.current && e.preventDefault()}
        className="yume-pop flex max-h-[min(480px,70vh)] w-full max-w-[560px] flex-col self-start overflow-hidden rounded-bubble bg-cloud-warm text-ink shadow-[var(--shadow-ink-lg)] ring-1 ring-cloud-shade"
      >
        <div className="flex items-center gap-2.5 border-b border-cloud-line px-4">
          <IconSearch width={18} height={18} className="shrink-0 text-ink-mute" />
          <input
            ref={input}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                // Never reaches the running agent (Esc interrupts it) nor a panel behind.
                e.preventDefault();
                e.stopPropagation();
                close(true);
              } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setActive(moveActive(current, items.length, e.key));
              } else if (e.key === "Enter") {
                e.preventDefault();
                runItem(items[current]);
              } else if (e.key === "Tab") {
                e.preventDefault();
              }
            }}
            maxLength={SEARCH_MAX}
            placeholder={t.palette.placeholder}
            aria-label={t.palette.label}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={items.length ? optionId(current) : undefined}
            spellCheck={false}
            autoComplete="off"
            className="min-w-0 flex-1 bg-transparent py-3.5 text-base text-ink outline-none placeholder:text-ink-mute focus-visible:outline-none"
          />
          <kbd className="shrink-0 font-sans text-2xs text-ink-mute">Esc</kbd>
        </div>
        <ul ref={list} id={listId} role="listbox" aria-label={t.palette.label} className="yume-scroll min-h-0 flex-1 overflow-y-auto p-1.5">
          {/* The messages found come a moment after the titles: "No results" waits for them. */}
          {items.length === 0 && !slow && (
            <li className="yume-enter px-3 py-6 text-center text-sm text-ink-mute [animation-delay:300ms] [animation-fill-mode:backwards]">{t.palette.noResults}</li>
          )}
          {items.map((item, i) => (
            <Fragment key={item.id}>
              {item.hit && !items[i - 1]?.hit && (
                <li role="presentation" className="px-3 pt-2.5 pb-1 text-xs font-medium text-ink-mute">
                  {t.palette.messages}
                </li>
              )}
              <li
                id={optionId(i)}
                data-index={i}
                role="option"
                aria-selected={i === current}
                onMouseMove={() => i !== current && setActive(i)}
                onClick={() => runItem(item)}
                className={cx(
                  "flex cursor-default items-center gap-2.5 rounded-item px-3 py-2 text-sm",
                  i === current ? "bg-cloud-line text-ink" : "text-ink-soft",
                  item.dim && !item.hit && "opacity-60",
                )}
              >
                {item.hit ? (
                  <MessageHitRow hit={item.hit} title={item.label} project={item.hint} archived={Boolean(item.dim)} />
                ) : (
                  <>
                    <span className="shrink-0 text-ink-mute">{item.icon}</span>
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {item.hint && <span className="max-w-[40%] shrink-0 truncate text-xs text-ink-mute">{item.hint}</span>}
                  </>
                )}
              </li>
            </Fragment>
          ))}
          {slow && (
            <li role="presentation" className="px-3 py-2.5 text-xs text-ink-mute">
              {t.palette.searching}
            </li>
          )}
        </ul>
        <div className="flex items-center gap-4 border-t border-cloud-line px-4 py-2 text-xs text-ink-mute" aria-hidden>
          <span>
            <kbd className="font-sans">{kbd("Up")}</kbd> <kbd className="font-sans">{kbd("Down")}</kbd> {t.palette.move}
          </span>
          <span>
            <kbd className="font-sans">{kbd("Enter")}</kbd> {t.palette.open}
          </span>
        </div>
      </div>
    </div>
  );
}
