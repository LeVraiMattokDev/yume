import { useEffect, useRef, useState } from "react";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal, type ITheme } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import type { Thread } from "@yume/protocol";
import { displayPath } from "../lib/paths.ts";
import { call, onDaemonEvent, togglePanel, useApp } from "../state/store.ts";
import { IconClose, IconRefresh, IconTerminal } from "./icons.tsx";

/** Palette gouache transposée sur le ciel de nuit : pas de néon, des couleurs posées. */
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

/** Le fond, le texte et le curseur suivent le ciel du thème (`--color-night*`, `--color-glow`). */
function terminalTheme(): ITheme {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  const background = v("--color-night", "#10285c");
  return { ...PALETTE, background, foreground: v("--color-night-ink", "#e6eefc"), cursor: v("--color-glow", "#f5c25a"), cursorAccent: background };
}

/** Terminal intégré du thread, ouvert dans son dossier (racine du projet ou worktree). */
export function TerminalPanel({ thread }: { thread: Thread }) {
  const host = useRef<HTMLDivElement>(null);
  const homeDir = useApp((s) => s.daemon?.homeDir);
  const theme = useApp((s) => s.theme);
  const termRef = useRef<Terminal | null>(null);
  const [info, setInfo] = useState<{ backend: string; shell: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const term = new Terminal({
      theme: terminalTheme(),
      fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--font-mono") || "monospace",
      fontSize: 12.5,
      lineHeight: 1.25,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: false,
    });
    termRef.current = term;
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    try {
      fit.fit();
    } catch {
      // conteneur pas encore mesuré
    }

    let terminalId: string | null = null;
    let exited = false;
    let disposed = false;

    const start = async () => {
      setError(null);
      exited = false;
      try {
        const session = await call("terminal.open", { threadId: thread.id, cols: Math.max(term.cols, 10), rows: Math.max(term.rows, 4) });
        if (disposed) return;
        terminalId = session.terminalId;
        setInfo({ backend: session.backend, shell: session.shell.split(/[\\/]/).pop() ?? session.shell });
        if (session.backlog) term.write(session.backlog);
        term.focus();
      } catch (err) {
        if (!disposed) setError(err instanceof Error ? err.message : String(err));
      }
    };

    // Les données reçues avant la réponse de terminal.open sont déjà dans l'historique renvoyé.
    const off = onDaemonEvent((e) => {
      if (e.type === "terminal.data" && e.terminalId === terminalId) term.write(e.data);
      else if (e.type === "terminal.exit" && e.terminalId === terminalId) {
        exited = true;
        terminalId = null;
        term.write("\r\n\x1b[2m[shell terminé — Entrée pour en relancer un]\x1b[0m\r\n");
      }
    });

    const input = term.onData((data) => {
      if (exited) {
        if (data === "\r") {
          term.reset();
          void start();
        }
        return;
      }
      if (terminalId) void call("terminal.input", { terminalId, data }).catch(() => {});
    });

    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    const observer = new ResizeObserver(() => {
      try {
        fit.fit();
      } catch {
        return;
      }
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (terminalId) void call("terminal.resize", { terminalId, cols: Math.max(term.cols, 10), rows: Math.max(term.rows, 4) }).catch(() => {});
      }, 120);
    });
    observer.observe(el);

    void start();
    return () => {
      // Le shell continue côté daemon : on le retrouve (avec son historique) à la réouverture.
      disposed = true;
      off();
      input.dispose();
      observer.disconnect();
      if (resizeTimer) clearTimeout(resizeTimer);
      term.dispose();
      if (termRef.current === term) termRef.current = null;
    };
  }, [thread.id, generation]);

  useEffect(() => {
    // Le data-theme est posé par App dans un effet : on attend la frame suivante pour lire les nouvelles couleurs.
    const raf = requestAnimationFrame(() => {
      if (termRef.current) termRef.current.options.theme = terminalTheme();
    });
    return () => cancelAnimationFrame(raf);
  }, [theme]);

  async function restart() {
    const sessions = await call("terminal.open", { threadId: thread.id, cols: 80, rows: 24 }).catch(() => null);
    if (sessions) await call("terminal.close", { terminalId: sessions.terminalId }).catch(() => {});
    setGeneration((g) => g + 1);
  }

  return (
    <section className="flex h-full min-h-0 flex-col overflow-hidden rounded-[var(--radius-control)] bg-night shadow-[var(--shadow-ink)]" aria-label="Terminal">
      <header className="flex items-center gap-2 px-3.5 pt-2 pb-1.5 text-xs text-night-mute">
        <IconTerminal width={15} height={15} className="shrink-0" />
        <span className="font-medium text-night-ink">Terminal</span>
        <span className="min-w-0 truncate font-mono">{displayPath(thread.cwd, homeDir)}</span>
        {info && (
          <span className="shrink-0 rounded-full bg-white/8 px-1.5 py-px text-2xs" title={info.backend === "pty" ? "Pseudo-terminal (node-pty)" : "Mode simplifié sans pseudo-terminal"}>
            {info.shell}
            {info.backend === "pipe" && " · simplifié"}
          </span>
        )}
        <button
          type="button"
          onClick={() => void restart()}
          className="ml-auto rounded-md p-1 hover:bg-white/10 hover:text-night-ink"
          aria-label="Relancer le shell"
          title="Relancer le shell"
        >
          <IconRefresh width={15} height={15} />
        </button>
        <button
          type="button"
          onClick={() => togglePanel("terminal", false)}
          className="rounded-md p-1 hover:bg-white/10 hover:text-night-ink"
          aria-label="Masquer le terminal"
          title="Masquer (Ctrl+`)"
        >
          <IconClose width={15} height={15} />
        </button>
      </header>
      {error && <p className="px-3.5 pb-1 text-xs text-[#f08c78]">{error}</p>}
      <div ref={host} className="yume-term min-h-0 flex-1 px-3 pb-2" />
    </section>
  );
}
