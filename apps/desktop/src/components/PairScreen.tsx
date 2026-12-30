import { useEffect, useState, type FormEvent } from "react";
import { formatPairingCode, normalizePairingCode, PAIRING_CODE_LENGTH } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { loadSavedConnection, saveConnection } from "../lib/connection.ts";
import { claimPairing, CodeRefused, linkedCode, needsInstall } from "../lib/served-app.ts";
import { preferences } from "../lib/preferences.ts";
import { markReleasesSeen } from "../lib/whats-new.ts";
import { boot, connectTo, useApp } from "../state/store.ts";
import { useLookAgain } from "./ConnectScreen.tsx";
import { Moon } from "./Moon.tsx";

const card = "w-full max-w-sm rounded-bubble bg-cloud-warm p-5 shadow-[var(--shadow-ink)]";
const primary = "yume-press w-full rounded-chip bg-sky px-4 py-2.5 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)] disabled:opacity-40";
const quiet = "yume-press w-full rounded-chip px-4 py-2 text-sm font-medium text-sky-ink hover:bg-sky/8";

/** A link is tried once, also when React mounts the screen twice. */
let linkTried = false;

/**
 * What the served app shows without a daemon: the code to join with, or, once paired, that the
 * computer does not answer.
 */
export function PairScreen() {
  const t = useT();
  const [paired, setPaired] = useState(() => loadSavedConnection() !== null);

  return (
    <section className="flex h-full flex-col items-center justify-center overflow-y-auto px-5 py-6">
      <Moon size={88} floating />
      <h1 className="mt-4 mb-6 text-center text-2xl font-light text-white">{paired ? t.phone.unreachable : t.phone.pairTitle}</h1>
      {paired ? <Unreachable onPairAgain={() => setPaired(false)} /> : <CodeForm onPaired={() => setPaired(true)} />}
    </section>
  );
}

function CodeForm({ onPaired }: { onPaired: () => void }) {
  const t = useT();
  const [code, setCode] = useState(() => normalizePairingCode(linkedCode ?? ""));
  // In Safari: add to the home screen first, unless the user would rather stay in the browser.
  const [install, setInstall] = useState(needsInstall);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pair(value: string) {
    setBusy(true);
    setError(null);
    try {
      const target = await claimPairing(value);
      // Before connecting: the code is spent, the access must not be lost with a failed first try.
      saveConnection(target);
      // A new device is not told what changed in the versions it never had.
      markReleasesSeen(preferences);
      // Accepted, the app takes over from this screen. Otherwise it stays, to say so and try again.
      const failure = await connectTo(target);
      if (failure) onPaired();
    } catch (err) {
      setError(err instanceof CodeRefused ? t.phone.wrongCode : t.phone.unreachableHint);
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!linkedCode || install || linkTried) return;
    linkTried = true;
    void pair(linkedCode);
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void pair(code);
  };

  if (install) {
    return (
      <div className={card}>
        <p className="text-sm text-ink">{t.phone.install}</p>
        <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-ink-soft">
          {t.phone.installSteps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        {code.length === PAIRING_CODE_LENGTH && <p className="mt-4 text-center font-mono text-2xl tracking-widest text-ink">{formatPairingCode(code)}</p>}
        <button type="button" onClick={() => setInstall(false)} className={`${quiet} mt-3`}>
          {t.phone.useBrowser}
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className={card}>
      <p className="text-sm text-ink-soft">{t.phone.where}</p>
      <label className="mt-4 block text-xs font-medium text-ink-mute" htmlFor="pairing-code">
        {t.phone.code}
      </label>
      <input
        id="pairing-code"
        value={code.length > 4 ? formatPairingCode(code) : code}
        onChange={(e) => setCode(normalizePairingCode(e.target.value).slice(0, PAIRING_CODE_LENGTH))}
        autoCapitalize="characters"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        placeholder="XXXX-XXXX"
        className="mt-1 w-full rounded-chip bg-cloud px-3 py-2.5 text-center font-mono tracking-widest text-ink uppercase shadow-[inset_0_0_0_1px_var(--color-cloud-shade)] outline-none placeholder:text-ink-mute focus:shadow-[inset_0_0_0_2px_var(--color-sky)]"
      />
      {error && (
        <p role="alert" className="mt-2 rounded-chip bg-ember/8 px-3 py-2 text-xs text-ink ring-1 ring-ember/25">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy || code.length !== PAIRING_CODE_LENGTH} className={`${primary} mt-3`}>
        {busy ? t.common.connecting : t.connect.connect}
      </button>
    </form>
  );
}

function Unreachable({ onPairAgain }: { onPairAgain: () => void }) {
  const t = useT();
  const reason = useApp((s) => s.connectError);
  useLookAgain();

  // Back on screen (Tailscale switched on in between, the computer woken up): try again.
  useEffect(() => {
    const retry = () => document.visibilityState === "visible" && void boot();
    document.addEventListener("visibilitychange", retry);
    return () => document.removeEventListener("visibilitychange", retry);
  }, []);

  return (
    <div className={card}>
      <p className="text-sm text-ink">{t.phone.unreachableHint}</p>
      {reason && <p className="mt-2 text-xs text-ink-mute">{reason}</p>}
      <button type="button" onClick={() => void boot()} className={`${primary} mt-4`}>
        {t.common.retry}
      </button>
      <button type="button" onClick={onPairAgain} className={`${quiet} mt-1`}>
        {t.phone.pairAgain}
      </button>
    </div>
  );
}
