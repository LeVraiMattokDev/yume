import { useEffect, useRef, useState } from "react";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal, type ITheme } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import type { Thread } from "@yume/protocol";
import { getT, useT } from "../i18n/index.ts";
import { isLoopback } from "../lib/browser-url.ts";
import { displayPath } from "../lib/paths.ts";
import { call, onDaemonEvent, showPage, togglePanel, useApp } from "../state/store.ts";
import { copyText, readClipboardText } from "../lib/clipboard.ts";
import { openExternal } from "../lib/open-external.ts";
import { addressesAt } from "../lib/terminal-links.ts";
import { TerminalOutput } from "../lib/terminal-output.ts";
import { menuPoint, openContextMenu } from "./ContextMenu.tsx";
import { isMac, isWindows, kbd } from "../lib/kbd.ts";
import { IconClipboard, IconClose, IconCopy, IconPlay, IconRestart, IconSelectAll, IconTerminal } from "./icons.tsx";

/** Gouache palette on the night sky: no neon, settled colors. */
const PALETTE: ITheme = {
  selectionBackground: "rgba(111, 155, 224, 0.38)",
  black: "#0b1d45",
  red: "#e0705c",
  green: "#79b98e",
  yellow: "#e8b14a",
  blue: "#7fa6e6",
  magenta: "#b99ad8",
  cyan: "#7cc3cf",
  white: "#d7e1f4",
  brightBlack: "#5d74a6",
  brightRed: "#f08c78",
  brightGreen: "#97d1a9",
  brightYellow: "#f5c25a",
  brightBlue: "#a3c0f0",
  brightMagenta: "#cdb3e6",
  brightCyan: "#9fd6df",
  brightWhite: "#ffffff",
};

/** Background, text and cursor follow the theme sky (`--color-night*`, `--color-glow`). */
function terminalTheme(): ITheme {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  const background = v("--color-night", "#10285c");
  return { ...PALETTE, background, foreground: v("--color-night-ink", "#e6eefc"), cursor: v("--color-glow", "#f5c25a"), cursorAccent: background };
}

/** Built-in thread terminal, opened in its folder (project root or worktree). `autoFocus`: the user asked for it just now. */
export function TerminalPanel({ thread, autoFocus }: { thread: Thread; autoFocus: boolean }) {
  const t = useT();
  const host = useRef<HTMLDivElement>(null);
  const homeDir = useApp((s) => s.daemon?.homeDir);
  const theme = useApp((s) => s.theme);
  const run = useApp((s) => s.projects.find((p) => p.id === thread.projectId)?.setup?.run);
  const termRef = useRef<Terminal | null>(null);
  const terminalIdRef = useRef<string | null>(null);
  const [info, setInfo] = useState<{ backend: string; shell: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [generation, setGeneration] = useState(0);
  /** Whether the next shell takes the focus: the user asked for it, or the one it replaces had it. */
  const takeFocus = useRef(autoFocus);

  // A connection that comes back may lead to a restarted daemon: the shell is opened again, with what it printed meanwhile.
  const online = useApp((s) => s.connection.state === "open");
  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current) setGeneration((g) => g + 1);
    wasOnline.current = online;
  }, [online]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    /** A page of this machine opens beside the thread, the others in the system browser. */
    const follow = (e: MouseEvent, address: string) => {
      // The end of a selection and a right click are not a click on the address.
      if (e.button !== 0 || term.hasSelection()) return;
      if (isLoopback(address)) showPage(address);
      else void openExternal(address).catch(() => {});
    };
    const term = new Terminal({
      theme: terminalTheme(),
      fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--font-mono") || "monospace",
      fontSize: 13.5,
      lineHeight: 1.25,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: false,
      // A program can print an address behind another text: it shows before the click.
      linkHandler: { activate: follow, hover: (_, address) => (el.title = address), leave: () => (el.title = "") },
    });
    termRef.current = term;
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    try {
      fit.fit();
    } catch {
      // container not measured yet
    }

    term.registerLinkProvider({
      provideLinks: (row, found) => found(addressesAt(term.buffer.active, row).map((link) => ({ ...link, activate: follow }))),
    });
    term.attachCustomKeyEventHandler((e) => {
      // Ctrl+C and Ctrl+V belong to the shell, except on Windows, where a terminal copies what is selected and pastes.
      const mod = isMac ? e.metaKey : e.ctrlKey && !e.altKey && (isWindows || e.shiftKey);
      const key = e.key.toLowerCase();
      if (mod && key === "c" && term.hasSelection()) {
        e.preventDefault();
        void copyText(term.getSelection()).catch(() => {});
        // The next Ctrl+C interrupts.
        term.clearSelection();
        return false;
      }
      // Left to the browser, which pastes.
      return !(mod && key === "v");
    });

    let terminalId: string | null = null;
    let exited = false;
    let disposed = false;
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    const dimensions = () => ({ cols: Math.max(term.cols, 10), rows: Math.max(term.rows, 4) });
    let requested = dimensions();
    const output = new TerminalOutput(term, () => {
      try {
        fit.fit();
      } catch {
        return;
      }
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (disposed || !terminalId) return;
        const size = dimensions();
        if (requested.cols === size.cols && requested.rows === size.rows) return;
        requested = size;
        void call("terminal.resize", { terminalId, ...size }).catch(() => {});
      }, 120);
    });

    const start = async () => {
      if (disposed) return;
      setError(null);
      setInfo(null);
      setBusy(true);
      try {
        const session = await call("terminal.open", { threadId: thread.id, ...requested });
        if (disposed) return;
        terminalId = terminalIdRef.current = session.terminalId;
        // Else the lines that come back in view when the terminal grows are lost under the screen that Windows draws again.
        if (session.windowsBuild) term.options.windowsPty = { backend: "conpty", buildNumber: session.windowsBuild };
        await output.restore(session);
        if (disposed) return;
        if (terminalId) setInfo({ backend: session.backend, shell: session.shell.split(/[\\/]/).pop() ?? session.shell });
        if (takeFocus.current) term.focus();
        takeFocus.current = false;
      } catch (err) {
        if (!disposed) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!disposed) setBusy(false);
      }
    };

    // Data received before the terminal.open reply is already in the returned history.
    const off = onDaemonEvent((e) => {
      if (e.type === "terminal.data" && e.terminalId === terminalId) output.write(e.data);
      else if (e.type === "terminal.exit" && e.terminalId === terminalId) {
        exited = true;
        terminalId = null;
        if (terminalIdRef.current === e.terminalId) terminalIdRef.current = null;
        setInfo(null);
        output.write(`\r\n\x1b[2m${getT().terminal.exited}\x1b[0m\r\n`);
      }
    });

    const input = term.onData((data) => {
      if (exited) {
        if (data === "\r") {
          takeFocus.current = true;
          setGeneration((g) => g + 1);
        }
        return;
      }
      if (!terminalId || terminalIdRef.current !== terminalId || !output.ready) return;
      const id = terminalId;
      void call("terminal.input", { terminalId, data }).then(() => {
        if (!disposed && terminalId === id) setError(null);
      }, (err) => {
        if (!disposed && terminalId === id) setError(err instanceof Error ? err.message : String(err));
      });
    });

    const observer = new ResizeObserver(() => output.resize());
    observer.observe(el);
    // A render discarded before the first paint should not start a shell.
    queueMicrotask(() => void start());
    return () => {
      // The shell keeps running in the daemon: it comes back (with its history) on reopen.
      disposed = true;
      takeFocus.current ||= el.contains(document.activeElement);
      off();
      input.dispose();
      observer.disconnect();
      clearTimeout(resizeTimer);
      output.dispose();
      term.dispose();
      if (termRef.current === term) termRef.current = null;
      if (terminalIdRef.current === terminalId) terminalIdRef.current = null;
    };
  }, [thread.id, generation]);

  useEffect(() => {
    // App sets data-theme in an effect: wait for the next frame to read the new colors.
    const raf = requestAnimationFrame(() => {
      if (termRef.current) termRef.current.options.theme = terminalTheme();
    });
    return () => cancelAnimationFrame(raf);
  }, [theme]);

  async function restart() {
    if (busy || !online) return;
    const activeId = terminalIdRef.current;
    const current = termRef.current;
    setBusy(true);
    terminalIdRef.current = null;
    try {
      if (activeId) await call("terminal.close", { terminalId: activeId });
    } catch (err) {
      if (current === termRef.current) {
        terminalIdRef.current = activeId;
        setBusy(false);
        setError(err instanceof Error ? err.message : String(err));
      }
      return;
    }
    if (current !== termRef.current) return;
    takeFocus.current = true;
    setGeneration((g) => g + 1);
  }

  return (
    // Concentric with the thread panel it sits in: its radius minus the 12 px inset.
    <section
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-[calc(var(--radius-panel)-0.75rem)] bg-night shadow-[var(--shadow-ink)]"
      aria-label={t.thread.terminal}
    >
      <header className="flex items-center gap-2 pt-1.5 pr-2 pb-1 pl-4 text-xs text-night-mute">
        <IconTerminal width={15} height={15} className="shrink-0" />
        <span className="font-medium text-night-ink">{t.thread.terminal}</span>
        <span className="min-w-0 truncate font-mono">{displayPath(thread.cwd, homeDir)}</span>
        {info && (
          <span className="shrink-0 rounded-full bg-white/8 px-1.5 py-px text-2xs" title={info.backend === "pty" ? "node-pty" : t.terminal.noPty}>
            {info.shell}
            {info.backend === "pipe" && ` · ${t.terminal.basic}`}
          </span>
        )}
        <span className="flex-1" />
        {run && (
          <button
            type="button"
            disabled={!online || busy || !info}
            onClick={() => {
              termRef.current?.input(`${run}\r`);
              termRef.current?.focus();
            }}
            className="yume-press flex h-7 shrink-0 items-center gap-1 rounded-chip px-2 font-medium text-night-ink hover:bg-white/10 disabled:opacity-50"
            title={run}
          >
            <IconPlay width={13} height={13} />
            {t.terminal.run}
          </button>
        )}
        <button
          type="button"
          disabled={!online || busy}
          onClick={() => void restart()}
          className="grid size-7 place-items-center rounded-chip hover:bg-white/10 hover:text-night-ink disabled:opacity-50"
          aria-label={t.terminal.restartShell}
          title={t.terminal.restartShell}
        >
          <IconRestart width={15} height={15} />
        </button>
        <button
          type="button"
          onClick={() => togglePanel("terminal", false)}
          className="grid size-7 place-items-center rounded-chip hover:bg-white/10 hover:text-night-ink"
          aria-label={t.terminal.hideTerminal}
          title={`${t.common.hide} (${kbd("Ctrl+`")})`}
        >
          <IconClose width={15} height={15} />
        </button>
      </header>
      {error && <p role="alert" className="px-3.5 pb-1 text-xs text-night-ink">{error}</p>}
      <div
        className="yume-term min-h-0 flex-1 px-3 pb-2"
        onContextMenu={(e) => {
          // xterm keeps its own selection: Yume's menu acts on it.
          const term = termRef.current;
          if (!term) return;
          e.preventDefault();
          const selected = term.getSelection();
          openContextMenu(menuPoint(e), t.thread.terminal, [
            { id: "copy", label: t.menu.copy, icon: <IconCopy width={16} height={16} />, disabled: !selected, onSelect: () => void copyText(selected).catch(() => {}) },
            {
              id: "paste",
              label: t.menu.paste,
              icon: <IconClipboard width={16} height={16} />,
              onSelect: () => void readClipboardText().then((text) => (term.paste(text), term.focus())).catch(() => {}),
            },
            { id: "sep", separator: true },
            { id: "all", label: t.menu.selectAll, icon: <IconSelectAll width={16} height={16} />, onSelect: () => term.selectAll() },
          ]);
        }}
      >
        {/* Without padding of its own, which xterm would count as room for text. */}
        <div ref={host} className="h-full" />
      </div>
    </section>
  );
}
