import { lazy, Suspense, useEffect } from "react";
import { ConnectScreen } from "./components/ConnectScreen.tsx";
import { ContextMenuHost } from "./components/ContextMenu.tsx";
import { Moon } from "./components/Moon.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { Sky } from "./components/Sky.tsx";
import { ThreadView } from "./components/ThreadView.tsx";
import { ToolsPanel } from "./components/ToolsPanel.tsx";
import { Welcome } from "./components/Welcome.tsx";
import { PanelClosing } from "./components/Modal.tsx";
import { usePresence, useLingering } from "./lib/presence.ts";
import { startUpdateChecks } from "./lib/updater.ts";
import { UpdateOverlay } from "./components/Update.tsx";
import { boot, getState, interrupt, openTool, startNewThread, togglePanel, useApp, type Tool } from "./state/store.ts";

const panels = {
  mcp: () => import("./components/McpScreen.tsx"),
  settings: () => import("./components/SettingsScreen.tsx"),
  usage: () => import("./components/UsageScreen.tsx"),
  whatsNew: () => import("./components/WhatsNew.tsx"),
};
const McpScreen = lazy(() => panels.mcp().then((m) => ({ default: m.McpScreen })));
const SettingsScreen = lazy(() => panels.settings().then((m) => ({ default: m.SettingsScreen })));
const UsageScreen = lazy(() => panels.usage().then((m) => ({ default: m.UsageScreen })));
const WhatsNew = lazy(() => panels.whatsNew().then((m) => ({ default: m.WhatsNew })));

/** Mod+Shift+letter opens a tool (or closes it when already in front). */
const SHORTCUTS: Record<string, Tool> = { e: "files", b: "browser", g: "git" };

export function App() {
  const bootState = useApp((s) => s.boot);
  const activeThreadId = useApp((s) => s.activeThreadId);
  const threads = useApp((s) => s.threads);
  const toolsOpen = useApp((s) => s.panels.tools);
  const mcpOpen = useApp((s) => s.mcpOpen);
  const theme = useApp((s) => s.theme);
  const screen = useLingering(useApp((s) => s.screen));
  const mcp = usePresence(mcpOpen);
  const thread = threads.find((t) => t.id === activeThreadId);

  useEffect(() => {
    void boot();
    startUpdateChecks();
  }, []);

  // Panels load once the app is idle, so their first opening animates right away.
  useEffect(() => {
    if (bootState !== "ready") return;
    const id = setTimeout(() => Object.values(panels).forEach((load) => void load().catch(() => {})), 800);
    return () => clearTimeout(id);
  }, [bootState]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.shiftKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        startNewThread();
      } else if (e.ctrlKey && (e.key === "`" || e.code === "Backquote")) {
        e.preventDefault();
        if (getState().activeThreadId) togglePanel("terminal");
      } else if (mod && e.shiftKey && !e.altKey && SHORTCUTS[e.key.toLowerCase()]) {
        e.preventDefault();
        if (getState().activeThreadId) openTool(SHORTCUTS[e.key.toLowerCase()]!);
      } else if (e.key === "Escape" && !e.defaultPrevented) {
        const s = getState();
        const t = s.threads.find((x) => x.id === s.activeThreadId);
        if (t?.status === "running" && !s.mcpOpen && !s.screen) void interrupt();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const withTools = Boolean(thread && toolsOpen);

  return (
    <div className="relative h-full overflow-hidden">
      <Sky theme={theme} shade={bootState === "ready" ? 264 : 0} />
      <div className="relative h-full">
        {bootState === "resolving" ? (
          <div className="grid h-full place-items-center">
            <Moon size={72} floating />
          </div>
        ) : bootState === "no-daemon" ? (
          <ConnectScreen />
        ) : (
          <div className={withTools ? "grid h-full grid-cols-[264px_minmax(0,1fr)_auto]" : "grid h-full grid-cols-[264px_minmax(0,1fr)]"}>
            <Sidebar />
            <main className="min-h-0 py-3 pr-3">{thread ? <ThreadView key={thread.id} thread={thread} /> : <Welcome />}</main>
            {withTools && thread && <ToolsPanel thread={thread} />}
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
      <ContextMenuHost />
      <UpdateOverlay />
      {/* "What's new" needs no daemon: it also shows over the startup and connect screens. */}
      {screen.value && (bootState === "ready" || screen.value === "whatsNew") && (
        <PanelClosing.Provider value={screen.closing}>
          <Suspense fallback={null}>
            {screen.value === "settings" ? <SettingsScreen /> : screen.value === "usage" ? <UsageScreen /> : <WhatsNew />}
          </Suspense>
        </PanelClosing.Provider>
      )}
    </div>
  );
}
