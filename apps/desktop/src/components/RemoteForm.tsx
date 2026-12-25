import { useState, type FormEvent } from "react";
import { useT } from "../i18n/index.ts";
import type { ConnectionTarget } from "../lib/daemon-client.ts";
import { connectTo } from "../state/store.ts";

const field =
  "w-full rounded-chip bg-cloud px-3 py-2 text-sm text-ink outline-none shadow-[inset_0_0_0_1px_var(--color-cloud-shade)] placeholder:text-ink-mute focus:shadow-[inset_0_0_0_2px_var(--color-sky)]";

/**
 * Address and token of a Yume service on another computer. The app switches only once that
 * service accepts; until then the form stays, with the reason inline (token rejected, unreachable).
 */
export function RemoteForm({
  saved = null,
  initialError = null,
  onCancel,
  onDirty,
}: {
  /** The address that did not answer: its token stays, unless another one is typed. */
  saved?: ConnectionTarget | null;
  initialError?: string | null;
  onCancel?: () => void;
  onDirty?: (dirty: boolean) => void;
}) {
  const t = useT();
  const [url, setUrl] = useState(saved?.url ?? "");
  const [token, setToken] = useState("");
  const kept = url.trim() === saved?.url ? saved.token : "";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const ready = Boolean(url.trim() && (token.trim() || kept)) && !busy;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    const failed = await connectTo({ url: url.trim(), token: token.trim() || kept }, true);
    // On success this form unmounts with the screen or dialog around it.
    if (failed) {
      setError(failed);
      setBusy(false);
    }
  }

  const edit = (next: { url?: string; token?: string }) => {
    if (next.url !== undefined) setUrl(next.url);
    if (next.token !== undefined) setToken(next.token);
    setError(null);
    onDirty?.(Boolean((next.url ?? url).trim() || (next.token ?? token).trim()));
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-2.5">
      <input
        className={field}
        placeholder="wss://host/ws"
        value={url}
        onChange={(e) => edit({ url: e.target.value })}
        spellCheck={false}
        autoComplete="off"
        aria-label={t.connect.daemonUrl}
        data-autofocus
      />
      <input
        className={field}
        placeholder={kept ? "••••••••" : t.common.token}
        value={token}
        onChange={(e) => edit({ token: e.target.value })}
        type="password"
        aria-label={t.common.token}
      />
      {error && (
        <p role="alert" className="rounded-chip bg-ember/8 px-3 py-2 text-xs text-ink ring-1 ring-ember/25">
          {error}
        </p>
      )}
      <div className="flex items-center gap-2 pt-0.5">
        <button
          type="submit"
          disabled={!ready}
          className="yume-press rounded-chip bg-ink px-3 py-1.5 text-sm font-medium text-cloud shadow-[var(--shadow-ink-sm)] disabled:opacity-40"
        >
          {busy ? t.common.connecting : t.connect.connect}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className="yume-press rounded-chip px-3 py-1.5 text-sm font-medium text-ink-soft hover:bg-cloud-line hover:text-ink">
            {t.common.cancel}
          </button>
        )}
      </div>
    </form>
  );
}
