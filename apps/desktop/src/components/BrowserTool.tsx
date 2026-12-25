import { useCallback, useEffect, useRef, useState } from "react";
import { cx } from "@yume/ui";
import type { PageProbe } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { displayUrl, isLoopback, normalizeUrl } from "../lib/browser-url.ts";
import { openExternal } from "../lib/open-external.ts";
import { call, set, useApp } from "../state/store.ts";
import { IconBack, IconExternal, IconForward, IconGlobe, IconRefresh, IconShield } from "./icons.tsx";

/** After this long without a load event, the frame says why it may stay empty. */
const SLOW_MS = 12_000;
const SUGGESTIONS = ["localhost:3000", "localhost:5173", "localhost:8080"];

type View =
  | { kind: "start" }
  | { kind: "checking" }
  | { kind: "frame"; hint?: boolean }
  | { kind: "blocked"; reason?: string }
  | { kind: "unreachable"; reason?: string };

const storageKey = (projectId: string) => `yume.browser.${projectId}`;

function lastUrl(projectId: string): string | null {
  try {
    return normalizeUrl(localStorage.getItem(storageKey(projectId)) ?? "");
  } catch {
    return null;
  }
}

/**
 * A small browser for the project: dev servers on this machine and web pages.
 * Many sites refuse to be shown inside another app (X-Frame-Options, CSP frame-ancestors) and a
 * frame never says so: the daemon reads the headers first, and a refused page gets a clear
 * message and a button to open it in the system browser instead of a blank frame.
 */
export function BrowserTool({ projectId }: { projectId: string }) {
  const t = useT();
  const daemonUrl = useApp((s) => s.target?.url);
  const daemonMode = useApp((s) => s.daemon?.mode);
  const [history, setHistory] = useState<string[]>(() => {
    const url = lastUrl(projectId);
    return url ? [url] : [];
  });
  const [index, setIndex] = useState(history.length - 1);
  const url = index >= 0 ? history[index]! : null;
  const [input, setInput] = useState(url ? displayUrl(url) : "");
  const [invalid, setInvalid] = useState(false);
  const [view, setView] = useState<View>(url ? { kind: "checking" } : { kind: "start" });
  const [loaded, setLoaded] = useState(false);
  const [slow, setSlow] = useState(false);
  const [frameKey, setFrameKey] = useState(0);
  // Only the latest check may change the view (a slow answer for an older address is dropped).
  const checks = useRef(0);

  // A page on this machine can only be checked by a daemon on this machine too.
  const daemonHere = daemonMode === "local" && !!daemonUrl && isLoopback(daemonUrl);

  const check = useCallback(
    async (target: string) => {
      const mine = ++checks.current;
      setView({ kind: "checking" });
      if (isLoopback(target) && !daemonHere) return setView({ kind: "frame" });
      let probe: PageProbe;
      try {
        probe = await call("browser.probe", { url: target }, 10_000);
      } catch {
        // An older daemon cannot check: show the page, with a word on why it may stay blank.
        if (mine === checks.current) setView({ kind: "frame", hint: true });
        return;
      }
      if (mine !== checks.current) return;
      if (probe.status === "blocked") setView({ kind: "blocked", reason: probe.reason });
      else if (probe.status === "unreachable") setView({ kind: "unreachable", reason: probe.reason });
      else setView({ kind: "frame" });
    },
    [daemonHere],
  );

  // Every navigation (typed, back, forward, reload) checks the page again.
  useEffect(() => {
    if (!url) return setView({ kind: "start" });
    setInput(displayUrl(url));
    setLoaded(false);
    setSlow(false);
    try {
      localStorage.setItem(storageKey(projectId), url);
    } catch {
      // storage unavailable: the page is not remembered
    }
    void check(url);
  }, [url, frameKey, projectId, check]);

  useEffect(() => {
    if (view.kind !== "frame" || loaded) return;
    const id = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(id);
  }, [view.kind, loaded, frameKey]);

  const go = (raw: string) => {
    const next = normalizeUrl(raw);
    setInvalid(!next);
    if (!next) return;
    if (next === url) return setFrameKey((k) => k + 1);
    setHistory((h) => [...h.slice(0, index + 1), next]);
    setIndex(index + 1);
  };

  // An address followed in the terminal or in a reply.
  const asked = useApp((s) => s.pageToShow);
  useEffect(() => {
    if (!asked) return;
    go(asked);
    set({ pageToShow: null });
  }, [asked]);

  const external = () => {
    if (url) void openExternal(url).catch(() => {});
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <form
        className="flex min-w-0 items-center gap-1 border-b border-cloud-line px-2.5 py-2"
        onSubmit={(e) => {
          e.preventDefault();
          go(input);
        }}
      >
        <NavButton label={t.browser.back} disabled={index <= 0} onClick={() => setIndex(index - 1)}>
          <IconBack width={16} height={16} />
        </NavButton>
        <NavButton label={t.browser.forward} disabled={index >= history.length - 1} onClick={() => setIndex(index + 1)}>
          <IconForward width={16} height={16} />
        </NavButton>
        <NavButton label={t.browser.reload} disabled={!url} onClick={() => setFrameKey((k) => k + 1)}>
          <IconRefresh width={16} height={16} />
        </NavButton>
        <input
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            setInvalid(false);
          }}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => {
            // Escape puts the address back and never reaches the agent.
            if (e.key !== "Escape") return;
            e.preventDefault();
            setInput(url ? displayUrl(url) : "");
            setInvalid(false);
            e.currentTarget.blur();
          }}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          inputMode="url"
          aria-label={t.browser.address}
          aria-invalid={invalid || undefined}
          placeholder={t.browser.placeholder}
          title={invalid ? t.browser.invalid : undefined}
          className={cx(
            "mx-1 h-8 min-w-0 flex-1 rounded-chip bg-cloud-line/70 px-3 font-mono text-xs text-ellipsis text-ink outline-none placeholder:font-sans placeholder:text-sm placeholder:text-ink-mute focus:bg-cloud-warm focus:ring-2 focus:ring-sky/30",
            invalid && "ring-2 ring-ember/40 focus:ring-ember/40",
          )}
        />
        <NavButton label={t.browser.external} disabled={!url} onClick={external}>
          <IconExternal width={16} height={16} />
        </NavButton>
      </form>
      {invalid && (
        <p role="alert" className="border-b border-cloud-line px-4 py-1.5 text-xs text-ember-ink">
          {t.browser.invalid}
        </p>
      )}

      <div className="relative min-h-0 flex-1">
        {view.kind === "start" ? (
          <Start onPick={(s) => go(s)} />
        ) : view.kind === "checking" ? (
          <p className="grid h-full place-items-center text-sm text-ink-mute">{t.browser.checking}</p>
        ) : view.kind === "blocked" ? (
          <Message
            icon={<IconShield width={22} height={22} />}
            title={t.browser.blocked}
            body={t.browser.blockedHint}
            detail={view.reason}
            actions={<Primary onClick={external}>{t.browser.external}</Primary>}
          />
        ) : view.kind === "unreachable" ? (
          <Message
            icon={<IconGlobe width={22} height={22} />}
            title={t.browser.unreachable}
            body={url && isLoopback(url) ? t.browser.unreachableLocal : t.browser.unreachableWeb}
            detail={view.reason}
            actions={
              <>
                <Primary onClick={() => setFrameKey((k) => k + 1)}>{t.common.retry}</Primary>
                <Secondary onClick={external}>{t.browser.external}</Secondary>
              </>
            }
            more={
              <button type="button" onClick={() => setView({ kind: "frame" })} className="mt-3 text-xs text-ink-mute underline decoration-cloud-shade underline-offset-2 hover:text-ink">
                {t.browser.showAnyway}
              </button>
            }
          />
        ) : (
          url && (
            <>
              <iframe
                key={`${url}#${frameKey}`}
                src={url}
                title={displayUrl(url)}
                onLoad={() => setLoaded(true)}
                referrerPolicy="no-referrer"
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads"
                className="absolute inset-0 size-full border-0 bg-white"
              />
              {!loaded && <span aria-hidden className="yume-loading-bar absolute inset-x-0 top-0 h-0.5" />}
              {(slow || view.hint) && !loaded && (
                <div className="absolute inset-x-3 bottom-3 flex items-center gap-3 rounded-control bg-cloud px-4 py-3 text-sm text-ink-soft shadow-[var(--shadow-ink)]">
                  <p className="min-w-0 flex-1">{t.browser.slow}</p>
                  <Primary onClick={external}>{t.browser.external}</Primary>
                </div>
              )}
            </>
          )
        )}
      </div>
    </div>
  );
}

function Start({ onPick }: { onPick: (url: string) => void }) {
  const t = useT();
  return (
    <div className="grid h-full place-items-center p-6">
      <div className="flex max-w-[280px] flex-col items-center text-center">
        <span className="grid size-11 place-items-center rounded-full bg-sky/10 text-sky-ink">
          <IconGlobe width={22} height={22} />
        </span>
        <h3 className="mt-3 text-base font-semibold text-ink">{t.browser.startTitle}</h3>
        <p className="mt-1 text-sm text-ink-mute">{t.browser.startHint}</p>
        <div className="mt-4 flex flex-wrap justify-center gap-1.5">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => onPick(s)}
              className="rounded-full bg-cloud-line/80 px-3 py-1 font-mono text-xs text-ink-soft hover:bg-cloud-shade hover:text-ink"
            >
              {s}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function Message({
  icon,
  title,
  body,
  detail,
  actions,
  more,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  detail?: string;
  actions: React.ReactNode;
  more?: React.ReactNode;
}) {
  return (
    <div className="grid h-full place-items-center overflow-y-auto p-6" role="status">
      <div className="flex max-w-[320px] flex-col items-center text-center">
        <span className="grid size-11 place-items-center rounded-full bg-cloud-line text-ink-soft">{icon}</span>
        <h3 className="mt-3 text-base font-semibold text-ink">{title}</h3>
        <p className="mt-1 text-sm text-ink-soft">{body}</p>
        {detail && <code className="mt-2 max-w-full truncate rounded-chip bg-cloud-line/70 px-2 py-0.5 font-mono text-2xs text-ink-mute">{detail}</code>}
        <div className="mt-4 flex flex-wrap justify-center gap-2">{actions}</div>
        {more}
      </div>
    </div>
  );
}

function NavButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="grid size-8 shrink-0 place-items-center rounded-chip text-ink-soft hover:bg-cloud-line hover:text-ink disabled:text-ink-mute/50 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}

function Primary({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="yume-press shrink-0 rounded-chip bg-sky px-3 py-1.5 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)]">
      {children}
    </button>
  );
}

function Secondary({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="yume-press shrink-0 rounded-chip bg-cloud-line px-3 py-1.5 text-sm font-medium text-ink-soft hover:bg-cloud-shade hover:text-ink">
      {children}
    </button>
  );
}
