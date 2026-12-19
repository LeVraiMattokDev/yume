import { useState, type FormEvent } from "react";
import { useT } from "../i18n/index.ts";
import { isTauri, lastLaunchError } from "../lib/connection.ts";
import { boot, connectTo } from "../state/store.ts";
import { Moon } from "./Moon.tsx";

/** No daemon found: start the local one, or connect to a remote daemon. */
export function ConnectScreen() {
  const t = useT();
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!url.trim() || !token.trim()) return;
    connectTo({ url: url.trim(), token: token.trim() }, true);
  }

  const field =
    "w-full rounded-[var(--radius-chip)] bg-cloud px-3 py-2 text-sm text-ink outline-none shadow-[inset_0_0_0_1px_var(--color-cloud-shade)] placeholder:text-ink-mute focus:shadow-[inset_0_0_0_2px_var(--color-sky)]";

  return (
    <section className="flex h-full flex-col items-center justify-center px-6 pb-[6vh]">
      <Moon size={104} floating />
      <h1 className="mt-6 text-center text-2xl font-light text-white">{t.connect.offline}</h1>

      <div className="mt-8 grid w-full max-w-[640px] gap-4 md:grid-cols-2">
        <div className="flex flex-col rounded-[var(--radius-bubble)] bg-cloud-warm p-5 shadow-[var(--shadow-ink)]">
          <h2 className="text-sm font-semibold text-ink">{t.common.local}</h2>
          {isTauri() && lastLaunchError ? (
            <p className="mt-3 rounded-[var(--radius-chip)] bg-ember/8 px-3 py-2 text-xs text-ink ring-1 ring-ember/25">{lastLaunchError}</p>
          ) : null}
          <pre className="mt-3 rounded-[var(--radius-chip)] bg-night px-3 py-2.5 font-mono text-xs text-night-ink">pnpm dev:daemon</pre>
          <button
            type="button"
            onClick={() => void boot()}
            className="mt-auto self-start rounded-[var(--radius-chip)] bg-sky px-3 py-1.5 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)]"
          >
            {t.common.retry}
          </button>
        </div>

        <form onSubmit={submit} className="space-y-2.5 rounded-[var(--radius-bubble)] bg-cloud-warm p-5 shadow-[var(--shadow-ink)]">
          <h2 className="text-sm font-semibold text-ink">{t.common.remote}</h2>
          <input className={field} placeholder="wss://host/ws" value={url} onChange={(e) => setUrl(e.target.value)} spellCheck={false} aria-label={t.connect.daemonUrl} />
          <input className={field} placeholder={t.common.token} value={token} onChange={(e) => setToken(e.target.value)} type="password" aria-label={t.common.token} />
          <button
            type="submit"
            disabled={!url.trim() || !token.trim()}
            className="rounded-[var(--radius-chip)] bg-ink px-3 py-1.5 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)] disabled:opacity-40"
          >
            {t.connect.connect}
          </button>
        </form>
      </div>
    </section>
  );
}
