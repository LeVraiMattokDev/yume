import { useState, type FormEvent } from "react";
import { isTauri, lastLaunchError } from "../lib/connection.ts";
import { boot, connectTo } from "../state/store.ts";
import { Moon } from "./Moon.tsx";

/** Aucun daemon trouvé : démarrer le local, ou se connecter à un daemon distant (VPS). */
export function ConnectScreen() {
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
      <h1 className="mt-6 text-center text-2xl font-light text-white">Le daemon Yume ne répond pas</h1>
      <p className="mt-1.5 max-w-md text-center text-sm text-white/75">
        Lance-le sur cette machine, ou connecte-toi à un daemon distant.
      </p>

      <div className="mt-8 grid w-full max-w-[760px] gap-4 md:grid-cols-2">
        <div className="rounded-[var(--radius-bubble)] bg-cloud-warm p-5 shadow-[var(--shadow-ink)]">
          <h2 className="text-sm font-semibold text-ink">Sur cette machine</h2>
          {isTauri() && lastLaunchError ? (
            <p className="mt-3 rounded-[var(--radius-chip)] bg-ember/8 px-3 py-2 text-xs text-ink ring-1 ring-ember/25">{lastLaunchError}</p>
          ) : null}
          <pre className="mt-3 rounded-[var(--radius-chip)] bg-night px-3 py-2.5 font-mono text-xs text-night-ink">pnpm dev:daemon</pre>
          <p className="mt-3 text-sm text-ink-soft">
            {isTauri() ? "L'app tente de le lancer toute seule ; sinon, cette commande suffit." : "Yume le détecte automatiquement dès qu'il démarre."}
          </p>
          <button
            type="button"
            onClick={() => void boot()}
            className="mt-4 rounded-[var(--radius-chip)] bg-sky px-3 py-1.5 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)]"
          >
            Réessayer
          </button>
        </div>

        <form onSubmit={submit} className="space-y-2.5 rounded-[var(--radius-bubble)] bg-cloud-warm p-5 shadow-[var(--shadow-ink)]">
          <h2 className="text-sm font-semibold text-ink">Daemon distant</h2>
          <input className={field} placeholder="wss://vps.exemple.ch/ws" value={url} onChange={(e) => setUrl(e.target.value)} spellCheck={false} aria-label="Adresse du daemon" />
          <input className={field} placeholder="Jeton (~/.yume/token sur le serveur)" value={token} onChange={(e) => setToken(e.target.value)} type="password" aria-label="Jeton" />
          <p className="text-xs leading-relaxed text-ink-mute">
            Sur le serveur : <code className="font-mono">yume-daemon --remote</code> derrière TLS (Caddy, Tailscale…). Le jeton est dans{" "}
            <code className="font-mono">~/.yume/token</code>.
          </p>
          <button
            type="submit"
            disabled={!url.trim() || !token.trim()}
            className="rounded-[var(--radius-chip)] bg-ink px-3 py-1.5 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)] disabled:opacity-40"
          >
            Se connecter
          </button>
        </form>
      </div>
    </section>
  );
}
