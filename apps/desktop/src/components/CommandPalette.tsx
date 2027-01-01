import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cx } from "@yume/ui";
import { SEARCH_MAX, type MessageHit } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { useBack } from "../lib/back.ts";
import { inOrder } from "../lib/baku.ts";
import { canCompact } from "../lib/context.ts";
import { useFileSearch } from "../lib/file-search.ts";
import { hasMod, kbd } from "../lib/kbd.ts";
import { MIN_SEARCH, useMessageSearch } from "../lib/message-search.ts";
import { moveActive, paletteMatcher, rankItems, type PaletteItem } from "../lib/palette.ts";
import { isPhone, touchOnly, usePhone } from "../lib/phone.ts";
import { usePresence } from "../lib/presence.ts";
import { activeFileAfterEdit } from "../lib/quick-open.ts";
import { isComposing } from "../lib/shortcuts.ts";
import { rowState, type RowState } from "../lib/sidebar.ts";
import { THEMES } from "../lib/themes.ts";
import { APPSHOT_ERROR_EVENT, takeAppShot } from "../lib/appshot.ts";
import { isTauri } from "../lib/connection.ts";
import { openArtifacts, showArtifact, useArtifacts } from "../state/artifacts.ts";
import { makeBaku, openBaku, useBakus } from "../state/bakus.ts";
import {
  NO_PROJECT,
  call,
  getState,
  isNoProject,
  isOldDaemon,
  openDen,
  openMcp,
  openMessage,
  openProjectPicker,
  openScreen,
  openTool,
  selectComparison,
  selectThread,
  setTheme,
  showFile,
  startNewThread,
  startScratchThread,
  toggleArchived,
  togglePanel,
  useApp,
  type AppState,
} from "../state/store.ts";
import { archiveOnScreen } from "../state/archive.ts";
import { startLineup } from "../state/compare.ts";
import { ARTIFACT_ICON } from "./ArtifactCard.tsx";
import { BakuFace } from "./baku/BakuFace.tsx";
import { COMPACT_EVENT } from "./ContextGauge.tsx";
import { IconArchive, IconArtifact, IconBranch, IconCamera, IconClose, IconCompact, IconCompare, IconFile, IconFolder, IconGauge, IconGlobe, IconHome, IconInfo, IconMessage, IconPanel, IconPlug, IconPlus, IconSearch, IconSettings, IconSun, IconTerminal } from "./icons.tsx";
import { MessageHitRow } from "./MessageHitRow.tsx";
import { RowMark } from "./SidebarRow.tsx";

type Mode = "commands" | "files";
let open: Mode | null = null;
const listeners = new Set<() => void>();
function setOpen(next: Mode | null) {
  if (open === next) return;
  open = next;
  for (const l of listeners) l();
}

/** Opens the command palette (Mod K, or the sidebar's Search button). */
export function openPalette() {
  setOpen("commands");
}

function workspace(s: AppState) {
  if (s.screen || s.connectOpen || s.mcpOpen || !s.activeThreadId || s.den) return null;
  const thread = s.threads.find((t) => t.id === s.activeThreadId);
  return thread && !thread.bakuId ? thread.id : null;
}

export function openFilePalette() {
  if (!isPhone() && workspace(getState())) setOpen("files");
}

/** A modal panel (Settings, MCP, a confirmation) owns the keyboard: no palette behind it. An approval card in a thread does not. */
const modalOpen = () => Boolean(document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]:not([data-approval-pending])'));

/** Titles and actions shown above the messages found, which stay in sight. */
const TITLES = 8;

/** Threads shown while nothing is typed. */
const RECENT = 6;

/** Then those that need the user come first. */
const PRESSING: (RowState | null)[] = ["waiting", "unread"];

interface Item extends PaletteItem {
  /** Switches to another search while preserving the original focus target. */
  keepOpen?: boolean;
  icon?: ReactNode;
  /** Shown on the right: the project of a thread. */
  hint?: string;
  /** In its place: the shortcut of an action. */
  keys?: string;
  dim?: boolean;
  /** Set on a message: how its row reads. */
  hit?: MessageHit;
  /** Title above the first item that has it. */
  group?: string;
  run: () => void;
}

interface ThreadItem extends Item {
  state: RowState | null;
  /** On screen already, or started by another agent: found by its name only. */
  aside: boolean;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

type SidebarActions = { compact: boolean; toggleSidebar: () => void };

/** Search over threads, messages, projects and actions, even when the sidebar is off screen. */
export function CommandPalette(props: SidebarActions) {
  const mode = useSyncExternalStore(subscribe, () => open);
  const last = useRef<Mode>("commands");
  if (mode) last.current = mode;
  const { mounted, closing } = usePresence(mode !== null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isComposing(e) || !hasMod(e) || e.shiftKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key !== "k" && key !== "p") return;
      if (e.target instanceof Element && e.target.closest(".xterm")) return;
      if (open || modalOpen()) return;
      if (key === "p" && (isPhone() || !workspace(getState()))) return;
      e.preventDefault();
      if (!e.repeat) setOpen(key === "k" ? "commands" : "files");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!mounted) return null;
  return createPortal(<Panel mode={last.current} closing={closing} {...props} />, document.body);
}

function Panel({ mode, closing, compact, toggleSidebar }: { mode: Mode; closing: boolean } & SidebarActions) {
  const t = useT();
  const phone = usePhone();
  const threads = useApp((s) => s.threads);
  const projects = useApp((s) => s.projects);
  const comparisons = useApp((s) => s.comparisons);
  // Agents are compared in a project: the current one, else the first.
  const compareIn = useApp((s) => (isOldDaemon(s) ? null : isNoProject(s) ? s.projects.find((p) => !p.scratch)?.id : s.activeProjectId));
  const showArchived = useApp((s) => s.showArchived);
  const approvals = useApp((s) => s.approvals);
  const unread = useApp((s) => s.unread);
  const here = useApp((s) => s.activeComparisonId ?? s.activeThreadId);
  const workspaceId = useApp(workspace);
  const folder = phone ? null : workspaceId;
  const files = mode === "files";
  const bakus = useBakus((d) => d.bakus);
  const artifacts = useArtifacts((d) => d.artifacts);
  const compactable = useApp((s) => {
    const thread = s.screen ? undefined : s.threads.find((x) => x.id === s.activeThreadId);
    return thread?.status === "idle" && canCompact(thread, s.providers);
  });
  const archivable = useApp((s) => Boolean(s.activeComparisonId ?? s.threads.find((x) => x.id === s.activeThreadId && !x.archivedAt && !x.bakuId)));
  const [query, setQuery] = useState("");
  const actionsOnly = !files && query.trimStart().startsWith(">");
  const label = files ? t.shortcuts.items.quickOpen : actionsOnly ? t.palette.actions : t.palette.label;
  const [active, setActive] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  // The focus moves into the palette, and back where it was as it closes.
  const [before] = useState(() => document.activeElement);
  const listId = useId();
  useLayoutEffect(() => {
    if (closing) return;
    setQuery("");
    setActive(undefined);
    input.current?.focus();
  }, [mode, closing]);

  const connection = useApp((s) => s.connection);
  const { hits, pending, slow, failed, retry } = useMessageSearch(files || actionsOnly ? "" : query, connection, call);
  const search = useFileSearch(files ? folder : null, files ? query : "");
  const items = useMemo<Item[]>(() => {
    if (files) {
      if (!folder) return [];
      return search.entries.map((entry) => ({
        id: "f:" + encodeURIComponent(entry.path),
        label: entry.name + (search.line ? `:${search.line}` : ""),
        hint: entry.path.slice(0, -entry.name.length),
        group: t.palette.folderFiles,
        icon: <IconFile width={16} height={16} />,
        run: () => showFile(folder, entry.path, search.line),
      }));
    }
    const nameOf = new Map(projects.map((p) => [p.id, p.scratch ? t.welcome.noProject : p.name]));
    const actions: Item[] = [
      { id: "a:new", label: t.sidebar.newThread, keys: kbd("Mod+N"), icon: <IconPlus width={16} height={16} />, run: () => startNewThread(), boost: 40 },
      ...(folder ? [
        { id: "a:files", label: t.shortcuts.items.quickOpen, keys: kbd("Mod+P"), keywords: "quick open", icon: <IconFile width={16} height={16} />, keepOpen: true, run: openFilePalette },
        { id: "a:overview", label: t.tools.overview, keys: kbd("Mod+Shift+O"), keywords: "pull request pr checks branch commits github", icon: <IconInfo width={16} height={16} />, run: () => openTool("overview", false) },
        { id: "a:git", label: t.tools.changes, keys: kbd("Mod+Shift+G"), keywords: "git diff", icon: <IconBranch width={16} height={16} />, run: () => openTool("git", false) },
        { id: "a:tree", label: t.tools.files, keys: kbd("Mod+Shift+E"), keywords: "explorer tree", icon: <IconFolder width={16} height={16} />, run: () => openTool("files", false) },
        { id: "a:browser", label: t.tools.browser, keys: kbd("Mod+Shift+B"), keywords: "web preview", icon: <IconGlobe width={16} height={16} />, run: () => openTool("browser", false) },
        { id: "a:terminal", label: t.thread.terminal, keys: kbd("Ctrl+`"), keywords: "shell", icon: <IconTerminal width={16} height={16} />, run: () => togglePanel("terminal") },
      ] : []),
      ...(!phone ? [{ id: "a:sidebar", label: compact ? t.sidebar.expand : t.sidebar.collapse, keys: kbd("Mod+B"), keywords: "sidebar", icon: <IconPanel width={16} height={16} className="-scale-x-100" />, run: toggleSidebar }] : []),
      ...(compareIn ? [{ id: "a:compare", label: t.compare.name, keywords: "agents models side by side", icon: <IconCompare width={16} height={16} />, run: () => (startNewThread(compareIn), startLineup()) }] : []),
      ...(archivable ? [{ id: "a:archive", label: t.archive.this, keys: kbd("Mod+Shift+A"), icon: <IconArchive width={16} height={16} />, run: archiveOnScreen }] : []),
      { id: "a:add-project", label: t.sidebar.addProject, keywords: "folder", icon: <IconFolder width={16} height={16} />, run: () => openProjectPicker("add") },
      { id: "a:projects", label: t.projects.manage, keywords: `${t.common.rename} ${t.sidebar.removeProject}`, icon: <IconFolder width={16} height={16} />, run: () => openProjectPicker("list") },
      { id: "a:settings", label: t.sidebar.settings, keys: kbd("Mod+,"), icon: <IconSettings width={16} height={16} />, run: () => openScreen("settings") },
      { id: "a:usage", label: t.sidebar.usage, icon: <IconGauge width={16} height={16} />, run: () => openScreen("usage") },
      ...(artifacts?.length ? [{ id: "a:artifacts", label: t.artifacts.all, keywords: "artifacts pages drawings", icon: <IconArtifact width={16} height={16} />, run: openArtifacts }] : []),
      ...(compactable
        ? [{ id: "a:compact", label: t.context.now, keywords: "compact context", icon: <IconCompact width={16} height={16} />, run: () => window.dispatchEvent(new CustomEvent(COMPACT_EVENT)) }]
        : []),
      { id: "a:mcp", label: t.sidebar.mcp, keywords: "mcp tools", icon: <IconPlug width={16} height={16} />, run: () => openMcp() },
      ...(phone
        ? []
        : [
            {
              id: "a:shortcuts",
              label: t.palette.shortcuts,
              keys: "?",
              keywords: "keys keyboard",
              icon: <span className="grid size-4 place-items-center text-xs font-semibold">?</span>,
              run: () => window.dispatchEvent(new CustomEvent("yume:shortcuts")),
            },
          ]),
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
        run: () => {
          if (!phone && compact && !showArchived) toggleSidebar();
          toggleArchived();
        },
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
          { id: "a:bakus", label: t.baku.title, keywords: "bots browser", keys: kbd("Mod+Shift+D"), icon: <BakuFace look={{ coat: "indigo", mark: "moon" }} size={22} className="-mx-[3px]" />, run: openDen },
          { id: "a:baku", label: t.baku.create, keywords: "bots browser", icon: <IconPlus width={16} height={16} />, run: () => makeBaku() },
          ...inOrder(bakus).map((b) => ({ id: `b:${b.id}`, label: b.name, hint: t.baku.title, keywords: "baku", icon: <BakuFace look={b.look} size={22} className="-mx-[3px]" />, run: () => openBaku(b) })),
        ]
      : [];
    // Do not scan message bodies or rank the whole thread list in action mode.
    if (actionsOnly) {
      const commands = [...actions, ...bakuItems.filter((item) => item.id.startsWith("a:"))];
      return rankItems(commands, query.trimStart().slice(1).trim());
    }
    // Contenders share the title of their comparison: one entry leads to all of them, at the place of the latest.
    const threadById = new Map(threads.map((thread) => [thread.id, thread]));
    const comparisonOf = new Map(comparisons.flatMap((c) => c.threadIds.map((id) => [id, c] as const)));
    const listed = new Set<string>();
    const asking = new Set(approvals.map((a) => a.threadId));
    const fresh = new Set(unread);
    const matchBranch = query.trim() ? paletteMatcher(query) : undefined;
    const threadItems = threads.filter((x) => !x.bakuId).flatMap((x): ThreadItem[] => {
      const comparison = comparisonOf.get(x.id);
      const key = comparison?.id ?? x.id;
      if (listed.has(key)) return [];
      listed.add(key);
      const members = comparison ? comparison.threadIds.flatMap((id) => threadById.get(id) ?? []) : [x];
      const state = rowState(members, asking, fresh);
      const archived = members.every((m) => m.archivedAt);
      const project = nameOf.get(x.projectId);
      const branches = members.flatMap((m) => m.worktree?.branch ?? []);
      const match = matchBranch ? branches.find((b) => matchBranch(b) !== null) : undefined;
      const Icon = comparison ? IconCompare : x.worktree ? IconBranch : IconMessage;
      return [
        {
          id: `t:${key}`,
          label: comparison?.title ?? x.title,
          keywords: project ? [project, ...branches] : branches,
          hint: match ?? project,
          dim: archived,
          boost: archived ? -60 : 0,
          icon: state ? (
            <span className="flex size-4 items-center justify-center text-sky-ink">
              <RowMark state={state} />
            </span>
          ) : (
            <Icon width={16} height={16} />
          ),
          state,
          aside: key === here || Boolean(x.parentThreadId && state !== "waiting"),
          run: () => void (comparison ? selectComparison(comparison.id) : selectThread(x.id)),
        },
      ];
    });
    if (!query.trim()) {
      const recent = threadItems.filter((x) => !x.dim && !x.aside);
      const pressing = PRESSING.flatMap((state) => recent.filter((x) => x.state === state));
      const pressingIds = new Set(pressing.map((x) => x.id));
      const under = (group: string, list: Item[]) => list.map((x) => ({ ...x, group }));
      return [
        ...under(t.sidebar.nav, [...pressing, ...recent.filter((x) => !pressingIds.has(x.id))].slice(0, RECENT)),
        ...under(t.palette.actions, actions),
        ...under(t.baku.title, bakuItems),
      ];
    }
    const artifactItems = (artifacts ?? []).flatMap((a): Item[] => {
      const thread = threadById.get(a.threadId);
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
    const messages = hits.flatMap<Item>((hit) => {
      const thread = threadById.get(hit.threadId);
      if (!thread || (thread.bakuId && !bakus)) return [];
      const hint = thread.bakuId ? t.baku.title : nameOf.get(thread.projectId);
      return [{ id: `m:${hit.messageId}`, label: thread.title, hint, dim: Boolean(thread.archivedAt), hit, group: t.palette.messages, run: () => void openMessage(hit) }];
    });
    const titles = rankItems([...actions, ...bakuItems, ...threadItems, ...artifactItems, ...projectItems], query, query.trim().length < MIN_SEARCH ? 40 : TITLES);
    return [...titles, ...messages];
  }, [threads, projects, comparisons, approvals, unread, here, bakus, artifacts, compareIn, compactable, archivable, showArchived, compact, toggleSidebar, phone, query, hits, t, files, folder, actionsOnly, search.entries, search.line]);

  const activeIndex = items.findIndex((item) => item.id === active);
  const current = activeIndex >= 0 ? activeIndex : items.length ? 0 : -1;
  const currentId = items[current]?.id;
  if (active !== currentId) setActive(currentId);

  useLayoutEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${current}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current, currentId]);

  const close = () => {
    setOpen(null);
    // Kept here when nothing had it, the message box of the thread chosen would not take it.
    input.current?.blur();
    if (before instanceof HTMLElement && before.isConnected) before.focus();
  };
  useBack(!closing, close);
  useEffect(() => {
    if (files && !folder) setOpen(null);
  }, [files, folder]);

  const runItem = (item: Item | undefined) => {
    if (!item) return;
    // Settings, opened from here, gives the focus back to what had it.
    if (!item.keepOpen) close();
    item.run();
  };

  const optionId = (id: string) => `${listId}-${id}`;

  return (
    <div
      data-closing={closing || undefined}
      className="yume-backdrop fixed inset-0 z-50 flex justify-center bg-[rgb(9_24_61/0.25)] px-6 pt-[12vh] pb-6 pointer-coarse:absolute phone:pt-[max(0.5rem,var(--safe-top))] phone:pr-[max(0.5rem,var(--safe-right))] phone:pb-[max(0.5rem,var(--safe-bottom))] phone:pl-[max(0.5rem,var(--safe-left))]"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        data-closing={closing || undefined}
        // The focus stays in the field, whatever is clicked: Escape and the arrows keep working.
        onMouseDown={(e) => e.target !== input.current && e.preventDefault()}
        className="yume-pop flex max-h-[min(480px,100%)] w-full max-w-[560px] flex-col self-start overflow-hidden rounded-bubble bg-cloud-warm text-ink shadow-[var(--shadow-ink-lg)] ring-1 ring-cloud-shade phone:max-h-full"
        onKeyDown={(e) => {
          if (e.key === "Escape" && e.target !== input.current) {
            e.preventDefault();
            e.stopPropagation();
            close();
          } else if (e.key === "Tab") {
            e.preventDefault();
            const controls = [...e.currentTarget.querySelectorAll<HTMLElement>("input, button")];
            const next = controls.indexOf(document.activeElement as HTMLElement) + (e.shiftKey ? -1 : 1);
            controls[(next + controls.length) % controls.length]?.focus();
          }
        }}
      >
        <div className="flex items-center gap-2.5 border-b border-cloud-line px-4">
          {files ? <IconFile width={18} height={18} className="shrink-0 text-sky-ink" /> : <IconSearch width={18} height={18} className="shrink-0 text-ink-mute" />}
          <input
            ref={input}
            value={query}
            onChange={(e) => {
              const next = e.target.value;
              setQuery(next);
              setActive(files ? activeFileAfterEdit(active, query, next) : undefined);
            }}
            onKeyDown={(e) => {
              if (isComposing(e.nativeEvent)) return;
              const key = e.key.toLowerCase();
              if (hasMod(e) && !e.shiftKey && !e.altKey && (key === "k" || (key === "p" && folder))) {
                e.preventDefault();
                e.stopPropagation();
                if (e.repeat) return;
                const next = key === "p" ? "files" : "commands";
                if (mode === next) close();
                else setOpen(next);
              } else if (e.key === "Escape") {
                // Never reaches the running agent (Esc interrupts it) nor a panel behind.
                e.preventDefault();
                e.stopPropagation();
                close();
              } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setActive(items[moveActive(current, items.length, e.key)]?.id);
              } else if (e.key === "Enter") {
                e.preventDefault();
                runItem(items[current]);
              }
            }}
            maxLength={files ? 4096 : SEARCH_MAX}
            placeholder={files ? t.palette.filePlaceholder : phone ? t.sidebar.search : t.palette.placeholder}
            aria-label={label}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={currentId ? optionId(currentId) : undefined}
            spellCheck={false}
            autoComplete="off"
            className="min-w-0 flex-1 bg-transparent py-3.5 text-base text-ink outline-none placeholder:text-ink-mute focus-visible:outline-none"
          />
          {!files && (
            <button type="button" aria-pressed={actionsOnly} data-palette-actions
              onClick={() => {
                setQuery(actionsOnly ? query.trimStart().slice(1).trimStart() : "> " + query);
                setActive(undefined);
                input.current?.focus();
              }}
              className={cx("yume-item flex shrink-0 items-center gap-1.5 rounded-chip px-2 py-1 text-xs font-medium phone:py-2",
                actionsOnly ? "bg-sky text-white" : "bg-cloud-line text-ink-soft hover:bg-cloud-shade")}>
              <kbd aria-hidden className="font-mono">&gt;</kbd>
              {t.palette.actions}
            </button>
          )}
          {touchOnly() ? (
            <button type="button" onClick={close} aria-label={t.common.close} className="-mr-2.5 grid size-10 shrink-0 place-items-center rounded-icon text-ink-mute">
              <IconClose />
            </button>
          ) : (
            <kbd className="shrink-0 font-sans text-2xs text-ink-mute">{kbd("Esc")}</kbd>
          )}
        </div>
        <ul ref={list} id={listId} role="listbox" aria-label={label} className="yume-scroll min-h-0 flex-1 overflow-y-auto p-1.5">
          {/* The messages found come a moment after the titles: "No results" waits for them. */}
          {items.length === 0 && !pending && !failed && (
            <li role="status" className="yume-enter px-3 py-6 text-center text-sm text-ink-mute [animation-delay:300ms] [animation-fill-mode:backwards]">
              {files && search.pending ? t.common.loading : files && search.failed ? t.palette.filesUnavailable : t.palette.noResults}
            </li>
          )}
          {items.map((item, i) => (
            <Fragment key={item.id}>
              {item.group && item.group !== items[i - 1]?.group && (
                <li role="presentation" className="px-3 pt-2.5 pb-1 text-xs font-medium text-ink-mute">
                  {item.group}
                </li>
              )}
              <li
                id={optionId(item.id)}
                data-index={i}
                data-palette-action={item.id.startsWith("a:") ? item.id.slice(2) : undefined}
                role="option"
                aria-selected={i === current}
                onMouseMove={() => i !== current && setActive(item.id)}
                onClick={() => runItem(item)}
                className={cx(
                  "flex cursor-default items-center gap-2.5 rounded-item px-3 py-2 text-sm phone:py-2.5",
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
                    {item.hint && <span title={item.hint} className="max-w-[40%] shrink-0 truncate text-xs text-ink-mute">{item.hint}</span>}
                    {item.keys && <kbd className="shrink-0 font-sans text-xs text-ink-mute pointer-coarse:hidden">{item.keys}</kbd>}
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
        {failed && (
          <div role="status" className="flex items-center justify-between gap-2 border-t border-cloud-line px-4 py-2 text-xs text-ink-soft">
            {t.palette.messagesUnavailable}
            <button type="button" className="yume-item shrink-0 rounded-chip px-2 py-1.5 font-medium text-sky-ink hover:bg-cloud-line"
              onClick={() => { retry(); input.current?.focus(); }} data-retry-search>
              {t.common.retry}
            </button>
          </div>
        )}
        <div className="flex items-center gap-4 border-t border-cloud-line px-4 py-2 text-xs text-ink-mute pointer-coarse:hidden" aria-hidden>
          <span>
            <kbd className="font-sans">{kbd("Up")}</kbd> <kbd className="font-sans">{kbd("Down")}</kbd> {t.palette.move}
          </span>
          <span>
            <kbd className="font-sans">{kbd("Enter")}</kbd> {t.palette.open}
          </span>
          {folder && <span className="ml-auto truncate"><kbd>{kbd(files ? "Mod+K" : "Mod+P")}</kbd> {files ? t.sidebar.search : t.shortcuts.items.quickOpen}</span>}
        </div>
      </div>
    </div>
  );
}
