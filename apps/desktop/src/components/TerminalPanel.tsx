import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { cx } from "@yume/ui";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal, type ITheme } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import type { TerminalSize, TerminalSummary, Thread } from "@yume/protocol";
import { getT, useT } from "../i18n/index.ts";
import { isLoopback } from "../lib/browser-url.ts";
import type { ConnectionStatus } from "../lib/daemon-client.ts";
import { displayPath } from "../lib/paths.ts";
import { call, getState, onDaemonEvent, showFile, showPage, togglePanel, useApp } from "../state/store.ts";
import { copyText, readClipboardText } from "../lib/clipboard.ts";
import { openExternal } from "../lib/open-external.ts";
import { terminalShortcut } from "../lib/shortcuts.ts";
import { addressesAt } from "../lib/terminal-links.ts";
import { TerminalOutput } from "../lib/terminal-output.ts";
import { expectedSession, listTerminals, openParams, type TerminalTarget } from "../lib/terminal-sessions.ts";
import { afterTerminalStop, rememberTerminal, resumeTerminal, selectTerminal, terminalSlots, terminalTabs, withTerminal } from "../lib/terminal-tabs.ts";
import { menuPoint, openContextMenu, quoteEntries } from "./ContextMenu.tsx";
import { isMac, isWindows, kbd } from "../lib/kbd.ts";
import { IconClipboard, IconClose, IconCopy, IconFit, IconPlay, IconRefresh, IconRestart, IconSelectAll, IconTerminal } from "./icons.tsx";
import { StopTerminal, TerminalTabs, terminalAction } from "./TerminalTabs.tsx";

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

interface Tabs {
  connection: ConnectionStatus;
  multiple: boolean;
  live: TerminalSummary[];
  /** Null only when the last tab was deliberately closed. */
  selected: TerminalTarget | null;
}

interface Screen {
  term: Terminal;
  fit: () => void;
  id: string | null;
  closing: boolean;
  isCurrent: () => boolean;
}

/** A new thread starts with its own selection and no callbacks belonging to the previous shell. */
export function TerminalPanel({ thread, autoFocus }: { thread: Thread; autoFocus: boolean }) {
  return <ThreadTerminal key={thread.id} thread={thread} autoFocus={autoFocus} />;
}

function ThreadTerminal({ thread, autoFocus }: { thread: Thread; autoFocus: boolean }) {
  const t = useT();
  const panelId = useId();
  const host = useRef<HTMLDivElement>(null);
  const homeDir = useApp((s) => s.daemon?.homeDir);
  const theme = useApp((s) => s.theme);
  const run = useApp((s) => s.projects.find((p) => p.id === thread.projectId)?.setup?.run);
  const screen = useRef<Screen | null>(null);
  const [following, setFollowing] = useState<TerminalSize | null>(null);
  const [info, setInfo] = useState<{ terminalId: string; backend: string; shell: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<"opening" | "stopping" | null>("opening");
  const busy = pending !== null;
  const resume = useRef<TerminalTarget | null>(null);
  const [discovery, setDiscovery] = useState(0);
  /** Whether the next shell takes the focus: the user asked for it, or the one it replaces had it. */
  const takeFocus = useRef(autoFocus);

  const connection = useApp((s) => s.connection);
  const [tabs, setTabs] = useState<Tabs | null>(null);
  const attached = tabs?.connection;
  const target = tabs?.selected;
  const slot = target?.slot;
  const online = connection.state === "open" && connection === attached;
  const retry = !!error && !info;
  // A moved folder can prevent reattachment. Only offer to stop the exact shell the list identified.
  const detached = retry && tabs && target ? resumeTerminal(tabs.live, target)?.terminalId : null;

  // Discover the live shells first. The daemon may have restarted while this window was away.
  useEffect(() => {
    if (connection.state !== "open") return;
    let disposed = false;
    const threadId = thread.id;
    const current = () => !disposed && connection === getState().connection && getState().activeThreadId === threadId;
    const exited = new Set<string>();
    let listed = false;
    const off = onDaemonEvent((e) => {
      if (e.type !== "terminal.exit" || e.threadId !== threadId || !current()) return;
      if (!listed) exited.add(e.terminalId);
      setTabs((s) => s && s.connection === connection ? { ...s, live: s.live.filter((item) => item.terminalId !== e.terminalId) } : s);
    });
    queueMicrotask(async () => {
      if (!current()) return;
      // Reconnect can precede the thread list. Its subscription is idempotent and must precede terminal.open.
      void call("threads.subscribe", { threadId }).catch(() => {});
      try {
        const live = await listTerminals(() => call("terminal.list", { threadId }, 5000), exited, getT().terminal.changed);
        if (!current()) return;
        listed = true;
        const { slot, multiple } = terminalTabs(getState().target, threadId, live);
        const selected = resume.current ? resumeTerminal(live, resume.current) : selectTerminal(live ?? [], slot);
        if (!selected) throw new Error(getT().terminal.changed);
        setTabs({ connection, live: live ?? [], multiple, selected });
      } catch (err) {
        if (!current()) return;
        setTabs(null);
        setInfo(null);
        setError(err instanceof Error ? err.message : String(err));
        setPending(null);
      }
    });
    return () => {
      disposed = true;
      off();
    };
  }, [connection, thread.id, discovery]);

  // Only the selected tab owns an xterm. The daemon holds the scrollback of all the others.
  useLayoutEffect(() => {
    const el = host.current;
    if (!el || !tabs || !attached || attached !== getState().connection) return;
    rememberTerminal(getState().target, thread.id, slot ?? null);
    if (!target) return togglePanel("terminal", false);
    resume.current = target;
    setPending("opening");
    setFollowing(null);
    setError(null);
    setInfo(null);
    /** A page of this machine opens beside the thread, the others in the system browser. */
    const follow = (e: MouseEvent, address: string) => {
      // The end of a selection and a right click are not a click on the address.
      if (e.button !== 0 || term.hasSelection() || !active.isCurrent()) return;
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
    const active: Screen = {
      term, id: null, closing: false,
      fit: () => output.resize(),
      isCurrent: () => {
        const state = getState();
        return screen.current === active && state.connection === attached && state.activeThreadId === thread.id && state.panels.terminal;
      },
    };
    screen.current = active;
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    try {
      fit.fit();
    } catch {
      // container not measured yet
    }

    term.registerLinkProvider({
      provideLinks: (row, found) => found(addressesAt(term.buffer.active, row, thread.cwd).map(({ file, ...link }) => ({
        ...link,
        activate: (event: MouseEvent) => {
          if (!file) return follow(event, link.text);
          if (event.button !== 0 || term.hasSelection() || !active.isCurrent()) return;
          showFile(thread.id, file.path, file.line);
        },
      }))),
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

    const earlyExits = new Set<string>();
    let exited = false;
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    const dimensions = ({ cols, rows }: TerminalSize) => ({
      cols: Math.min(1000, Math.max(cols, 10)), rows: Math.min(500, Math.max(rows, 4)),
    });
    let local = dimensions(term);
    let requested = local;
    const followGrid = (size: TerminalSize) => {
      requested = size;
      setFollowing(size.cols === local.cols && size.rows === local.rows ? null : size);
    };
    const resize = async (size: TerminalSize) => {
      if (!active.isCurrent() || active.closing || !active.id) return;
      requested = size;
      try {
        await call("terminal.resize", { terminalId: active.id, ...size });
        await output.confirmSize(size);
      } catch {
        if (active.isCurrent() && requested === size) followGrid(dimensions(term));
      }
    };
    const output = new TerminalOutput(term, (opening) => {
      let size: TerminalSize;
      try {
        // Keep parsing the old grid until the shell actually switches. An early
        // fit makes the first prompt jump back and forth during an open.
        const proposal = fit.proposeDimensions();
        if (!proposal || !Number.isFinite(proposal.cols) || !Number.isFinite(proposal.rows)) return;
        size = dimensions(proposal);
      } catch {
        return;
      }
      local = size;
      if (term.cols === size.cols && term.rows === size.rows) setFollowing(null);
      clearTimeout(resizeTimer);
      if (requested.cols === size.cols && requested.rows === size.rows) return;
      if (opening) return resize(size);
      resizeTimer = setTimeout(() => void resize(size), 120);
    }, followGrid);

    const exit = () => {
      exited = true;
      active.id = null;
      setInfo(null);
      output.write(`\r\n\x1b[2m${getT().terminal.exited}\x1b[0m\r\n`);
    };
    const start = async () => {
      if (!active.isCurrent()) return;
      try {
        const session = await call("terminal.open", openParams(thread.id, target, !tabs.multiple, requested));
        if (!active.isCurrent()) return;
        if (!expectedSession(session, thread.id, target)) throw new Error(getT().terminal.changed);
        resume.current = { slot: target.slot, terminalId: session.terminalId };
        if (earlyExits.has(session.terminalId)) exit();
        else {
          active.id = session.terminalId;
          setTabs((s) => s && s.connection === attached && s.selected === target ? { ...s, live: withTerminal(s.live, session) } : s);
        }
        // Else the lines that come back in view when the terminal grows are lost under the screen that Windows draws again.
        if (session.windowsBuild) term.options.windowsPty = { backend: "conpty", buildNumber: session.windowsBuild };
        await output.restore(session);
        if (!active.isCurrent()) return;
        if (active.id) setInfo({ terminalId: active.id, backend: session.backend, shell: session.shell.split(/[\\/]/).pop() ?? session.shell });
        if (takeFocus.current) term.focus();
        takeFocus.current = false;
      } catch (err) {
        if (active.isCurrent()) {
          // A failed replay can be retried without stopping a shell the user never got to see.
          active.id = null;
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (active.isCurrent()) setPending(null);
      }
    };

    // Data received before the terminal.open reply is already in the returned history.
    const off = onDaemonEvent((e) => {
      if ((e.type !== "terminal.data" && e.type !== "terminal.exit") || e.threadId !== thread.id || !active.isCurrent()) return;
      if (e.type === "terminal.data" && e.terminalId === active.id) output.write(e.data, e.size);
      else if (e.type === "terminal.exit" && e.terminalId === active.id) exit();
      else if (e.type === "terminal.exit" && !active.id && !exited) earlyExits.add(e.terminalId);
    });

    const input = term.onData((data) => {
      if (!active.isCurrent() || active.closing || !output.ready) return;
      if (exited) {
        if (data === "\r") {
          active.closing = true;
          takeFocus.current = true;
          setTabs((s) => s && s.selected === target ? { ...s, selected: { slot: target.slot, terminalId: null } } : s);
        }
        return;
      }
      const terminalId = active.id;
      if (!terminalId) return;
      void call("terminal.input", { terminalId, data }).then(() => {
        if (active.isCurrent() && active.id === terminalId) setError(null);
      }, (err) => {
        if (active.isCurrent() && active.id === terminalId) setError(err instanceof Error ? err.message : String(err));
      });
    });

    const observer = new ResizeObserver(() => output.resize());
    // A scrollbar from a wider remote session must not take control of the shared grid.
    observer.observe(el, { box: "border-box" });
    // A render discarded before the first paint should not start a shell.
    queueMicrotask(() => void start());
    return () => {
      // The shell keeps running in the daemon: it comes back (with its history) on reopen.
      screen.current = null;
      takeFocus.current ||= el.contains(document.activeElement);
      off();
      input.dispose();
      observer.disconnect();
      clearTimeout(resizeTimer);
      output.dispose();
      term.dispose();
    };
  }, [thread.id, attached, target]);

  useEffect(() => {
    // App sets data-theme in an effect: wait for the next frame to read the new colors.
    const raf = requestAnimationFrame(() => {
      if (screen.current) screen.current.term.options.theme = terminalTheme();
    });
    return () => cancelAnimationFrame(raf);
  }, [theme]);

  function select(next: number, focusShell: boolean) {
    if (!screen.current?.isCurrent() || screen.current.closing) return;
    if (next === slot) {
      if (focusShell) screen.current.term.focus();
      return;
    }
    takeFocus.current = focusShell;
    const selected = selectTerminal(tabs?.live ?? [], next);
    setTabs((s) => s && { ...s, selected });
  }

  async function stop(restart: boolean) {
    const active = screen.current;
    if (!slot || busy || !active?.isCurrent() || active.closing || active.id !== (info?.terminalId ?? null)) return;
    active.closing = true;
    setPending("stopping");
    try {
      const terminalId = active.id ?? (!restart && detached);
      if (terminalId) await call("terminal.close", { terminalId });
    } catch (err) {
      if (active.isCurrent()) {
        active.closing = false;
        setPending(null);
        setError(err instanceof Error ? err.message : String(err));
      }
      return;
    }
    if (!active.isCurrent()) return;
    takeFocus.current = true;
    setTabs((s) => {
      if (!s || s.selected !== target) return s;
      const { live, slot: next } = afterTerminalStop(s.live, slot);
      return { ...s, live, selected: restart ? { slot, terminalId: null } : next ? selectTerminal(live, next) : null };
    });
  }

  function rediscover() {
    resume.current = null;
    takeFocus.current = true;
    setPending("opening");
    setError(null);
    setTabs(null);
    setDiscovery((n) => n + 1);
  }

  return (
    // Concentric with the thread panel it sits in: its radius minus the 12 px inset.
    <section
      className="@container/terminal flex h-full min-h-0 flex-col overflow-hidden rounded-[calc(var(--radius-panel)-0.75rem)] bg-night shadow-[var(--shadow-ink)]"
      aria-label={t.thread.terminal} data-terminal-panel
    >
      <header className="flex items-center gap-0.5 px-1.5 pt-1.5 pb-1 text-xs text-night-mute @min-[24rem]/terminal:gap-1 @min-[24rem]/terminal:pr-2 @min-[24rem]/terminal:pl-3 @min-[36rem]/terminal:gap-2">
        <IconTerminal width={15} height={15} className={cx("shrink-0", tabs?.multiple && "@max-[20rem]/terminal:hidden")} />
        <span className={cx("font-medium text-night-ink", tabs?.multiple && "@max-[30rem]/terminal:hidden")}>{t.thread.terminal}</span>
        {tabs?.multiple && slot && (
          <TerminalTabs
            live={tabs.live} slot={slot} panelId={panelId}
            disabled={!online || pending === "stopping" || (busy && !tabs.live.some((item) => item.slot === slot))}
            busy={busy} onSelect={select}
          />
        )}
        <span className="min-w-0 flex-1 truncate font-mono" title={thread.cwd}>
          <span className={tabs?.multiple ? "@max-[26rem]/terminal:hidden" : undefined}>{displayPath(thread.cwd, homeDir)}</span>
        </span>
        {info && following ? (
          <button type="button" className={cx(terminalAction, "text-glow")} data-terminal-fit
            disabled={!online || busy} aria-label={t.terminal.fit} title={`${following.cols} × ${following.rows} · ${t.terminal.fit}`}
            onClick={() => { screen.current?.fit(); screen.current?.term.focus(); }}>
            <IconFit width={15} height={15} />
          </button>
        ) : info && (
          <span className="hidden max-w-28 truncate rounded-full bg-white/8 px-1.5 py-px text-2xs @min-[28rem]/terminal:inline" title={info.backend === "pty" ? "node-pty" : t.terminal.noPty}>
            {info.shell}
            {info.backend === "pipe" && ` · ${t.terminal.basic}`}
          </span>
        )}
        {run && (
          <button
            type="button"
            disabled={!online || busy || !info}
            onClick={() => {
              const active = screen.current;
              if (!active?.isCurrent() || !active.id || active.id !== info?.terminalId || active.closing) return;
              active.term.input(`${run}\r`);
              active.term.focus();
            }}
            className="yume-press flex h-7 w-6 shrink-0 items-center justify-center gap-1 rounded-chip font-medium text-night-ink hover:bg-white/10 disabled:opacity-50 @min-[20rem]/terminal:w-7 @min-[24rem]/terminal:w-auto @min-[24rem]/terminal:px-2"
            title={run} aria-label={t.terminal.run}
          >
            <IconPlay width={13} height={13} />
            <span className="hidden @min-[24rem]/terminal:inline">{t.terminal.run}</span>
          </button>
        )}
        {tabs?.multiple && slot && (slot > 1 || detached) && (
          <StopTerminal key={info?.terminalId ?? detached ?? slot} slot={slot} running={!!info || !!detached} disabled={!online || busy} onStop={() => void stop(false)} />
        )}
        <button
          type="button"
          disabled={busy || (retry ? connection.state !== "open" : !online)}
          onClick={retry ? rediscover : () => void stop(true)}
          className={terminalAction}
          aria-label={retry ? t.common.refresh : t.terminal.restartShell}
          title={retry ? t.common.refresh : t.terminal.restartShell}
          data-terminal-refresh={retry || undefined}
        >
          {retry ? <IconRefresh width={15} height={15} /> : <IconRestart width={15} height={15} />}
        </button>
        <button
          type="button" data-terminal-hide
          onClick={() => togglePanel("terminal", false)}
          className={terminalAction}
          aria-label={t.terminal.hideTerminal}
          title={`${t.common.hide} (${kbd("Ctrl+`")})`}
        >
          <IconClose width={15} height={15} />
        </button>
      </header>
      {error && <p role="alert" className="max-h-12 overflow-y-auto px-3.5 pb-1 text-xs wrap-anywhere text-night-ink">{error}</p>}
      <div
        id={panelId}
        role={tabs?.multiple ? "tabpanel" : undefined}
        aria-labelledby={tabs?.multiple && slot ? `${panelId}-${slot}` : undefined}
        aria-busy={pending === "opening"}
        className={cx("yume-term min-h-0 flex-1 px-3 pb-2", pending === "opening" && "pointer-events-none opacity-0")}
        onKeyDownCapture={(e) => {
          const action = terminalShortcut(e.nativeEvent);
          const active = screen.current;
          if (!action || !active) return;
          e.preventDefault();
          e.stopPropagation();
          if (action === "all") active.term.selectAll();
          else if (action === "start") active.term.scrollToTop();
          else if (action === "end") active.term.scrollToBottom();
          else if (slot && tabs?.multiple && !busy && online && !e.repeat) {
            const slots = terminalSlots(tabs.live, slot);
            const next = slots.indexOf(slot) + (action === "previous" ? -1 : 1);
            select(slots[(next + slots.length) % slots.length]!, true);
          }
        }}
        onContextMenu={(e) => {
          // xterm keeps its own selection: Yume's menu acts on it.
          const active = screen.current;
          if (!active) return;
          const { term, id } = active;
          e.preventDefault();
          const selected = term.getSelection();
          openContextMenu(menuPoint(e), t.thread.terminal, [
            { id: "copy", label: t.menu.copy, icon: <IconCopy width={16} height={16} />, disabled: !selected, onSelect: () => void copyText(selected).catch(() => {}) },
            ...quoteEntries(selected, t, () => screen.current === active && active.isCurrent()),
            {
              id: "paste",
              label: t.menu.paste,
              icon: <IconClipboard width={16} height={16} />,
              disabled: !id || busy || !online,
              onSelect: () => void readClipboardText().then((text) => {
                if (!active.isCurrent() || active.closing || !id || id !== active.id) return;
                term.paste(text);
                term.focus();
              }).catch(() => {}),
            },
            { id: "sep", separator: true },
            { id: "all", label: t.menu.selectAll, icon: <IconSelectAll width={16} height={16} />, onSelect: () => { if (screen.current === active) term.selectAll(); } },
          ]);
        }}
      >
        {/* Without padding of its own, which xterm would count as room for text. */}
        <div ref={host} className="yume-scroll-sky h-full overflow-auto" />
      </div>
    </section>
  );
}
