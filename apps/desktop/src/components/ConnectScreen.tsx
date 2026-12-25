import { useEffect, useState } from "react";
import { useT } from "../i18n/index.ts";
import { copyText } from "../lib/clipboard.ts";
import { isTauri, lastLaunchError, loadSavedConnection } from "../lib/connection.ts";
import { connectLocal, lookAgain, useApp } from "../state/store.ts";
import { Moon } from "./Moon.tsx";
import { RemoteForm } from "./RemoteForm.tsx";

/** The service may only be starting, or its computer waking up: the app opens once it answers. */
export function useLookAgain(paused = false) {
  useEffect(() => {
    if (paused) return;
    const id = setInterval(() => void lookAgain(), 5000);
    return () => clearInterval(id);
  }, [paused]);
}

/**
 * No Yume service answered: retry this computer's own, or connect to another computer.
 * The app starts its service itself, so the dev command only shows in development.
 */
export function ConnectScreen() {
  const t = useT();
  const connectError = useApp((s) => s.connectError);
  const [copied, setCopied] = useState(false);
  const [typing, setTyping] = useState(false);
  useLookAgain(typing);
  // A saved remote address failed: the local card offers to come back to this computer.
  const saved = loadSavedConnection();
  const launchError = isTauri() ? lastLaunchError : null;
  // The error belongs to the card of the address that failed.
  const remoteError = saved ? connectError : null;
  const localError = saved || launchError ? null : connectError;

  return (
    <section className="flex h-full flex-col items-center justify-center px-6 pb-[6vh]">
      <Moon size={104} floating />
      <h1 className="mt-6 text-center text-2xl font-light text-white">{t.connect.offline}</h1>

      <div className="mt-8 grid w-full max-w-[640px] gap-4 md:grid-cols-2">
        <div className="flex flex-col rounded-bubble bg-cloud-warm p-5 shadow-[var(--shadow-ink)]">
          <h2 className="text-sm font-semibold text-ink">{t.connect.thisComputer}</h2>
          {launchError && (
            <div role="alert" className="mt-3 space-y-1.5">
              <p className="text-sm text-ink">{t.connect.launchFailed}</p>
              <p className="max-h-24 overflow-auto rounded-chip bg-ember/8 px-3 py-2 font-mono text-2xs break-words text-ink ring-1 ring-ember/25">{launchError}</p>
            </div>
          )}
          {localError && (
            <p role="alert" className="mt-3 rounded-chip bg-ember/8 px-3 py-2 text-xs text-ink ring-1 ring-ember/25">
              {localError}
            </p>
          )}
          {!import.meta.env.DEV && !launchError && !localError && <p className="mt-2 text-sm text-ink-soft">{t.connect.localHint}</p>}
          {import.meta.env.DEV && (
            <div className="mt-3 space-y-1.5">
              <p className="text-xs text-ink-mute">{t.connect.startWith}</p>
              <pre className="rounded-chip bg-night px-3 py-2.5 font-mono text-xs text-night-ink">pnpm dev:daemon</pre>
            </div>
          )}
          <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
            <button
              type="button"
              onClick={connectLocal}
              className="yume-press rounded-chip bg-sky px-3 py-1.5 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)]"
            >
              {saved ? t.connect.useThisComputer : t.common.retry}
            </button>
            {launchError && (
              <button
                type="button"
                onClick={() =>
                  void copyText(launchError).then(
                    () => setCopied(true),
                    () => {},
                  )
                }
                className="yume-press rounded-chip px-3 py-1.5 text-sm font-medium text-ink-soft hover:bg-cloud-line hover:text-ink"
              >
                {copied ? t.common.copied : t.connect.copyError}
              </button>
            )}
          </div>
        </div>

        <div className="rounded-bubble bg-cloud-warm p-5 shadow-[var(--shadow-ink)]">
          <h2 className="mb-2.5 text-sm font-semibold text-ink">{t.connect.otherComputer}</h2>
          <RemoteForm key={remoteError ?? ""} saved={saved} initialError={remoteError} onDirty={setTyping} />
        </div>
      </div>
    </section>
  );
}
