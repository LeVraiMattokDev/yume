import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { cx } from "@yume/ui";
import { ApprovalCards } from "./components/ApprovalCards.tsx";
import { AppShotHost } from "./components/AppShot.tsx";
import { CommandPalette } from "./components/CommandPalette.tsx";
import { ContextMenuHost } from "./components/ContextMenu.tsx";
import { revealConversation } from "./components/Conversation.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import { FileViewer } from "./components/FileViewer.tsx";
import { Moon } from "./components/Moon.tsx";
import { DesktopSidebar, holdThreadNumbers, threadByNumber, threadsOnScreen } from "./components/Sidebar.tsx";
import { Sky } from "./components/Sky.tsx";
import { StarInvite } from "./components/StarInvite.tsx";
import { Notice } from "./components/Notice.tsx";
import { PhoneShell, useVisibleHeight } from "./components/PhoneShell.tsx";
import { ThreadView } from "./components/ThreadView.tsx";
import { UpdateOverlay } from "./components/Update.tsx";
import { Welcome } from "./components/Welcome.tsx";
import { modalOpen, PanelClosing } from "./components/Modal.tsx";
import { useT } from "./i18n/index.ts";
import { inOrder } from "./lib/baku.ts";
import { hasMod, isMac } from "./lib/kbd.ts";
import { readSidebarWidth, saveSidebarWidth, sidebarLimit, SIDEBAR_DEFAULT, SIDEBAR_MIN, SIDEBAR_RAIL, toolsLimit } from "./lib/layout.ts";
import { standIn } from "./lib/sidebar.ts";
import { escapeStopsAgent, FOCUS_COMPOSER_EVENT, goesToComposer, isComposing, isTypingTarget, pickThread } from "./lib/shortcuts.ts";
import { usePanelWidth } from "./lib/panel-width.ts";
import { usePhone } from "./lib/phone.ts";
import { preferences } from "./lib/preferences.ts";
import { usePresence, useLingering } from "./lib/presence.ts";
import { isServedApp } from "./lib/served-app.ts";
import { themeInfo } from "./lib/themes.ts";
import { startUpdateChecks } from "./lib/updater.ts";
import { archiveOnScreen } from "./state/archive.ts";
import { useArtifacts, useArtifactSync } from "./state/artifacts.ts";
import { getBakus, useBakus, useBakuSync } from "./state/bakus.ts";
import { stopComparison } from "./state/compare.ts";
import { attempt, boot, checkConnection, flushDrafts, getState, interrupt, isHere, openDen, openScreen, openTool, selectComparison, selectThread, set, startNewThread, togglePanel, useApp, wakeConnection, type Tool } from "./state/store.ts";

const panels = {
  mcp: () => import("./components/McpScreen.tsx"),
  settings: () => import("./components/SettingsScreen.tsx"),
  usage: () => import("./components/usage/UsageScreen.tsx"),
  whatsNew: () => import("./components/WhatsNew.tsx"),
  contributors: () => import("./components/Contributors.tsx"),
  bakus: () => import("./components/baku/Bakus.tsx"),
  artifacts: () => import("./components/ArtifactsScreen.tsx"),
};
const McpScreen = lazy(() => panels.mcp().then((m) => ({ default: m.McpScreen })));
const SettingsScreen = lazy(() => panels.settings().then((m) => ({ default: m.SettingsScreen })));
const UsageScreen = lazy(() => panels.usage().then((m) => ({ default: m.UsageScreen })));
const WhatsNew = lazy(() => panels.whatsNew().then((m) => ({ default: m.WhatsNew })));
const Contributors = lazy(() => panels.contributors().then((m) => ({ default: m.Contributors })));
const ArtifactsScreen = lazy(() => panels.artifacts().then((m) => ({ default: m.ArtifactsScreen })));
const Bakus = lazy(() => panels.bakus().then((m) => ({ default: m.Bakus })));
const BakuMaker = lazy(() => panels.bakus().then((m) => ({ default: m.BakuMaker })));
const CompareView = lazy(() => import("./components/CompareView.tsx").then((m) => ({ default: m.CompareView })));
const ToolsPanel = lazy(() => import("./components/ToolsPanel.tsx").then((m) => ({ default: m.ToolsPanel })));
const ArtifactsTool = lazy(() => import("./components/ArtifactsTool.tsx").then((m) => ({ default: m.ArtifactsTool })));
const ConnectScreen = lazy(() => import("./components/ConnectScreen.tsx").then((m) => ({ default: m.ConnectScreen })));
const PairScreen = lazy(() => import("./components/PairScreen.tsx").then((m) => ({ default: m.PairScreen })));
const ConnectDialog = lazy(() => import("./components/ConnectDialog.tsx").then((m) => ({ default: m.ConnectDialog })));
const ShortcutsOverlay = lazy(() => import("./components/ShortcutsOverlay.tsx").then((m) => ({ default: m.ShortcutsOverlay })));

/** Mod+Shift+letter opens a tool (or closes it when already in front). */
const TOOL_KEYS: Record<string, Tool> = { o: "overview", e: "files", b: "browser", g: "git", p: "artifacts" };

/** Whether the Bakus are on screen: all of them, or the room of one. */
const amongBakus = () => {
  const s = getState();
  return s.den || Boolean(s.threads.find((t) => t.id === s.activeThreadId)?.bakuId);
};

/**
 * Thread opened by Mod+1..9 or Alt+Up/Down: the rows of the sidebar as they are on screen, a
 * comparison counting for one, or from one Baku to the next.
 */
function switchThread(move: { step: 1 | -1 } | { index: number }) {
  const s = getState();
  if (amongBakus()) {
    const next = pickThread(inOrder(getBakus().bakus ?? []).map((b) => ({ id: b.threadId })), s.activeThreadId, move);
    if (next && next.id !== s.activeThreadId) void selectThread(next.id);
    return;
  }
  const rows = threadsOnScreen();
  // A contender without a row of its own stands where its comparison is.
  const comparison = s.comparisons.find((c) => c.threadIds.includes(s.activeThreadId ?? ""));
  const here = s.activeComparisonId ?? (comparison && !rows.some((r) => r.id === s.activeThreadId) ? comparison.id : standIn(rows, s.threads, s.activeThreadId));
  const next = "index" in move ? threadByNumber(move.index) : pickThread(rows, here, move);
  if (!next || next.id === (s.activeComparisonId ?? s.activeThreadId)) return;
  void (next.comparison ? selectComparison(next.id) : selectThread(next.id));
}

const CHECK_MS = 20_000;

/**
 * A phone suspends the app and its connection, and the computer it works on can fall asleep: neither
 * closes anything. The connection is checked when the app is back on screen, and now and again.
 */
function useWake() {
  useEffect(() => {
    const away = () => document.visibilityState === "visible" && !isHere(getState());
    const wake = () => away() && wakeConnection();
    const timer = setInterval(() => away() && checkConnection(), CHECK_MS);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
  }, []);
}

export function App() {
  const bootState = useApp((s) => s.boot);
  const activeThreadId = useApp((s) => s.activeThreadId);
  const toolsOpen = useApp((s) => s.panels.tools);
  const mcpOpen = useApp((s) => s.mcpOpen);
  const connectOpen = useApp((s) => s.connectOpen);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const shortcutsRef = useRef(false);
  shortcutsRef.current = shortcutsOpen;
  const t = useT();
  const [windowWidth, setWindowWidth] = useState(() => window.innerWidth);
  const theme = useApp((s) => s.theme);
  const chatBackground = useApp((s) => s.chatBackground);
  const screen = useLingering(useApp((s) => s.screen));
  const mcp = usePresence(mcpOpen);
  const viewer = useLingering(useApp((s) => s.viewer));
  const thread = useApp((s) => (s.activeThreadId ? s.threads.find((t) => t.id === s.activeThreadId) : undefined));
  const comparison = useApp((s) => s.comparisons.find((c) => c.id === s.activeComparisonId));
  const den = useApp((s) => s.den);
  const covered = useArtifacts((d) => d.full);
  const maker = useLingering(useBakus((d) => d.making));
  useBakuSync();
  useArtifactSync();
  useWake();
  const phone = usePhone();
  useVisibleHeight();

  const withBakus = den || Boolean(thread?.bakuId);
  const withTools = Boolean(thread && toolsOpen && !withBakus);
  const limit = sidebarLimit(windowWidth, withTools);
  const { width: listWidth, dragging, separator } = usePanelWidth({
    side: "left", read: readSidebarWidth, save: saveSidebarWidth,
    min: SIDEBAR_MIN, max: limit, defaultWidth: SIDEBAR_DEFAULT,
  });
  const [collapsed, setCollapsed] = useState(() => preferences.getItem("yume.compactSidebar") === "true");
  const narrow = limit === 0;
  const compact = narrow || collapsed;
  const sidebarWidth = compact ? SIDEBAR_RAIL : listWidth;
  const toggleSidebar = useCallback(() => {
    // At tablet width the full list and tools cannot both fit beside the thread.
    if (narrow) togglePanel("tools", false);
    setCollapsed(!compact);
    preferences.setItem("yume.compactSidebar", String(!compact));
  }, [compact, narrow]);

  // The command palette (and anyone else) opens the shortcuts list with this event.
  useEffect(() => {
    const open = () => setShortcutsOpen(true);
    window.addEventListener("yume:shortcuts", open);
    return () => window.removeEventListener("yume:shortcuts", open);
  }, []);

  // Strict Mode replays effects. A second connection would close the first during load.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void boot();
    startUpdateChecks();
  }, []);

  // Frequent panels load once the app is idle, so their first opening animates right away.
  useEffect(() => {
    if (bootState !== "ready" || phone) return;
    if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
    const prefetch = () => {
      void panels.settings().catch(() => {});
      void panels.usage().catch(() => {});
      if (getState().settings?.bakus) void panels.bakus().catch(() => {});
    };
    if (typeof requestIdleCallback === "function") {
      const id = requestIdleCallback(prefetch, { timeout: 3000 });
      return () => cancelIdleCallback(id);
    }
    const id = setTimeout(prefetch, 3000);
    return () => clearTimeout(id);
  }, [bootState, phone]);

  // Save the last keystrokes and pause ambient animations when the tab or window is hidden.
  useEffect(() => {
    const sync = () => {
      document.documentElement.toggleAttribute("data-hidden", document.visibilityState === "hidden");
      if (document.visibilityState === "hidden") flushDrafts();
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("pagehide", flushDrafts);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("pagehide", flushDrafts);
      document.documentElement.removeAttribute("data-hidden");
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isComposing(e)) return;
      const s = getState();
      const mod = hasMod(e);
      const key = e.key.toLowerCase();
      const focused = document.activeElement;
      const terminalKey = e.ctrlKey && (e.key === "`" || e.code === "Backquote");
      const tool = mod && e.shiftKey && !e.altKey ? TOOL_KEYS[key] : undefined;
      // On a Mac, Option writes another letter: the key itself tells. AltGr is no shortcut.
      const toolsKey = mod && e.altKey && !e.shiftKey && !e.getModifierState("AltGraph") && (key === "b" || (isMac && e.code === "KeyB"));
      // Shell shortcuts stay in the terminal. Only panel switches work over it.
      if (focused?.closest(".xterm") && !terminalKey && !tool && !toolsKey) return;
      // Anything over the app (Settings, MCP, a dialog) keeps the keyboard: shortcuts wait behind it.
      const blocked = Boolean(s.screen || s.mcpOpen || s.connectOpen || modalOpen());

      const helpKey = (mod && !e.altKey && (e.key === "/" || e.code === "Slash")) || (e.key === "?" && !mod && !e.altKey && !isTypingTarget(focused));
      if (helpKey) {
        if (blocked && !shortcutsRef.current) return;
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }
      if (blocked || s.boot !== "ready") return;

      const digit = /^Digit([1-9])$/.exec(e.code);
      if (key === "control" || key === "meta") {
        if (mod && !e.repeat && !e.altKey && !amongBakus()) holdThreadNumbers();
        return;
      }
      if (mod && !e.shiftKey && !e.altKey && key === "n") {
        e.preventDefault();
        startNewThread();
      } else if (mod && !e.shiftKey && !e.altKey && key === "b" && !phone) {
        e.preventDefault();
        if (!e.repeat) toggleSidebar();
      } else if (mod && !e.shiftKey && !e.altKey && key === "l") {
        e.preventDefault();
        revealConversation();
        window.dispatchEvent(new CustomEvent(FOCUS_COMPOSER_EVENT));
      } else if (mod && !e.altKey && digit) {
        e.preventDefault();
        switchThread({ index: Number(digit[1]) });
      } else if (e.altKey && !mod && !e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        // In a field with text, Alt+arrows belong to the text (macOS moves by paragraph).
        if (isTypingTarget(focused) && (focused as HTMLInputElement).value) return;
        e.preventDefault();
        switchThread({ step: e.key === "ArrowUp" ? -1 : 1 });
      } else if (terminalKey) {
        e.preventDefault();
        if (s.activeThreadId && !amongBakus()) togglePanel("terminal");
      } else if (mod && e.shiftKey && !e.altKey && key === "a") {
        e.preventDefault();
        if (!e.repeat) archiveOnScreen();
      } else if (toolsKey) {
        e.preventDefault();
        if (!e.repeat && s.activeThreadId && !phone && !amongBakus()) togglePanel("tools");
      } else if (tool) {
        e.preventDefault();
        if (s.activeThreadId && !amongBakus()) openTool(tool);
      } else if (mod && e.shiftKey && !e.altKey && key === "d" && s.settings?.bakus) {
        e.preventDefault();
        openDen();
      } else if (mod && !e.shiftKey && !e.altKey && key === ",") {
        e.preventDefault();
        openScreen("settings");
      } else if (e.key === "Escape" && !e.defaultPrevented && s.reviewThreadId && !isTypingTarget(focused)) {
        e.preventDefault();
        revealConversation();
      } else if (e.key === "Escape" && !e.defaultPrevented && !e.repeat && escapeStopsAgent(focused, document.body)) {
        // Only from the page or the message box: Escape in any other field is that field's.
        const t = s.threads.find((x) => x.id === s.activeThreadId);
        if (t?.status === "running") attempt(interrupt());
        else if (s.activeComparisonId) attempt(stopComparison(s.activeComparisonId));
      } else if (!s.reviewThreadId && !e.defaultPrevented && goesToComposer(e, focused)) {
        // It has the focus before the letter is typed: none is lost.
        window.dispatchEvent(new CustomEvent(FOCUS_COMPOSER_EVENT));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phone, toggleSidebar]);

  // A file or a link dropped where nothing takes it would open in place of the app.
  useEffect(() => {
    const refuse = (e: DragEvent) => {
      const files = e.dataTransfer!.types.includes("Files");
      // Words dragged to a field are for the field.
      if (e.defaultPrevented || (!files && isTypingTarget(e.target as Element))) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = "none";
    };
    window.addEventListener("dragover", refuse);
    window.addEventListener("drop", refuse);
    return () => {
      window.removeEventListener("dragover", refuse);
      window.removeEventListener("drop", refuse);
    };
  }, []);

  useEffect(() => {
    const resize = () => setWindowWidth(window.innerWidth);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  // Other panels can follow the sidebar's width (CSS var on the root).
  useEffect(() => {
    document.documentElement.style.setProperty("--sidebar-width", `${sidebarWidth}px`);
  }, [sidebarWidth]);

  // The desktop veil spans both grid columns. On phones the list fills the window.
  const sidebarColor = chatBackground === "solid" ? themeInfo(theme).shade : phone ? "var(--sky-veil)" : "transparent";

  const view = (
    <ErrorBoundary place={activeThreadId ?? comparison?.id ?? String(den)}>
      {withBakus ? (
        <Suspense fallback={null}>
          <Bakus thread={thread} />
        </Suspense>
      ) : thread ? (
        <ThreadView key={thread.id} thread={thread} />
      ) : comparison ? (
        <Suspense fallback={null}>
          <CompareView key={comparison.id} comparison={comparison} />
        </Suspense>
      ) : (
        <Welcome />
      )}
    </ErrorBoundary>
  );

  return (
    // Clip, not hidden: the sky is wider than a phone, and WebKit slides what is hidden as a field takes the focus.
    <div data-chat-background={chatBackground} className="relative h-full overflow-clip">
      <Sky theme={theme} />
      <div className="relative h-full">
        {bootState === "resolving" ? (
          <div className="grid h-full place-items-center">
            <Moon size={72} floating />
          </div>
        ) : bootState === "no-daemon" ? (
          <Suspense fallback={null}>{isServedApp() ? <PairScreen /> : <ConnectScreen />}</Suspense>
        ) : phone ? (
          <PhoneShell sidebarColor={sidebarColor} header={Boolean(thread)}>{view}</PhoneShell>
        ) : (
          <div
            style={{ gridTemplateColumns: withTools ? `${sidebarWidth}px minmax(0,1fr) auto` : `${sidebarWidth}px minmax(0,1fr)` }}
            className="clairiere grid h-full"
          >
            <div inert={covered} style={{ backgroundColor: sidebarColor }} className="relative h-full min-h-0 min-w-0">
              <DesktopSidebar compact={compact} onToggle={toggleSidebar} />
              {!compact && (
                <div
                  {...separator}
                  aria-label={t.shell.resizeSidebar}
                  className="group absolute top-3 -right-1.5 bottom-3 z-10 flex w-3 cursor-col-resize touch-none justify-center outline-none"
                >
                  <span
                    className={cx(
                      "my-auto h-12 w-1 rounded-full transition-colors",
                      dragging ? "bg-white/80" : "bg-transparent group-hover:bg-white/40 group-focus-visible:bg-glow pointer-coarse:bg-white/40",
                    )}
                  />
                </div>
              )}
            </div>
            <main inert={covered} className="col-start-2 min-h-0 py-3 pr-3">
              {view}
            </main>
            {withTools && thread && (
              <Suspense fallback={null}>
                <ToolsPanel thread={thread} maxWidth={toolsLimit(windowWidth - sidebarWidth)} />
              </Suspense>
            )}
          </div>
        )}
      </div>
      {mcp.mounted && bootState === "ready" && (
        <PanelClosing.Provider value={mcp.closing}>
          <Suspense fallback={null}>
            <McpScreen />
          </Suspense>
        </PanelClosing.Provider>
      )}
      {maker.value && bootState === "ready" && (
        <PanelClosing.Provider value={maker.closing}>
          <Suspense fallback={null}>
            <BakuMaker from={maker.value} />
          </Suspense>
        </PanelClosing.Provider>
      )}
      {connectOpen && bootState === "ready" && (
        <Suspense fallback={null}>
          <ConnectDialog />
        </Suspense>
      )}
      {shortcutsOpen && (
        <Suspense fallback={null}>
          <ShortcutsOverlay onClose={() => setShortcutsOpen(false)} />
        </Suspense>
      )}
      {viewer.value && (
        <PanelClosing.Provider value={viewer.closing}>
          <FileViewer file={viewer.value} onClose={() => set({ viewer: null })} />
        </PanelClosing.Provider>
      )}
      <ContextMenuHost />
      {bootState === "ready" && <CommandPalette compact={compact} toggleSidebar={toggleSidebar} />}
      <AppShotHost />
      {bootState === "ready" && <ApprovalCards place="window" />}
      <StarInvite
        blocked={bootState !== "ready" || Boolean(screen.value || mcp.mounted || maker.value || connectOpen || shortcutsOpen || viewer.value || covered)}
      />
      <Notice />
      <UpdateOverlay />
      {/* "What's new" needs no daemon: it also shows over the startup and connect screens. */}
      {screen.value && (bootState === "ready" || screen.value === "whatsNew") && (
        <PanelClosing.Provider value={screen.closing}>
          <Suspense fallback={null}>
            {screen.value === "artifact" ? (
              thread && <ArtifactsTool thread={thread} />
            ) : screen.value === "settings" ? (
              <SettingsScreen />
            ) : screen.value === "usage" ? (
              <UsageScreen />
            ) : screen.value === "artifacts" ? (
              <ArtifactsScreen />
            ) : screen.value === "contributors" ? (
              <Contributors />
            ) : (
              <WhatsNew />
            )}
          </Suspense>
        </PanelClosing.Provider>
      )}
    </div>
  );
}
