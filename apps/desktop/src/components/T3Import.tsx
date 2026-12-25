import { useEffect, useState } from "react";
import { StreamingMark } from "@yume/ui";
import type { T3Status } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { call, useApp } from "../state/store.ts";
import { IconDownload } from "./icons.tsx";
import { Row, Section, SoftButton } from "./Modal.tsx";

/** A long history takes a while to copy. */
const IMPORT_TIMEOUT_MS = 10 * 60_000;

/** The threads of T3 Code on the daemon's machine, and what brings them in. */
function useT3() {
  const t = useT();
  const connected = useApp((s) => s.connection.state === "open");
  const [status, setStatus] = useState<T3Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // An older daemon does not know the question.
    if (connected) void call("t3.status", {}).then(setStatus, () => {});
  }, [connected]);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const { failed } = await call("t3.import", {}, IMPORT_TIMEOUT_MS);
      if (failed) setError(t.settings.importFailed(failed));
      setStatus(await call("t3.status", {}));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return { status, left: status ? status.threads - status.imported : 0, busy, error, run };
}

/** Brings the threads of T3 Code in. Only there when T3 Code ran on the daemon's machine. */
export function T3Import() {
  const t = useT();
  const { status, left, busy, error, run } = useT3();
  if (!status?.threads) return null;
  return (
    <Section title={t.settings.import}>
      <Row label="T3 Code" hint={left ? t.settings.toImport(left) : t.settings.imported(status.imported)}>
        {left > 0 && (
          <SoftButton onClick={() => void run()} disabled={busy}>
            {busy ? t.settings.importing : t.settings.importAction}
          </SoftButton>
        )}
      </Row>
      {error && (
        <p role="alert" className="py-2 text-xs text-ember-ink [overflow-wrap:anywhere]">
          {error}
        </p>
      )}
    </Section>
  );
}

/** The same, where the first threads will be: whoever comes from T3 Code does not look for it in Settings. */
export function T3Offer() {
  const t = useT();
  const { left, busy, error, run } = useT3();
  if (!left) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => void run()}
        disabled={busy}
        title={t.settings.toImport(left)}
        className="yume-enter yume-item mt-1 flex w-full items-center gap-2 rounded-chip bg-white/10 px-2.5 py-1.5 text-left text-sm text-white/90 hover:bg-white/14 hover:text-white"
      >
        {busy ? <StreamingMark label="" className="scale-75" /> : <IconDownload width={16} height={16} className="shrink-0" />}
        <span className="min-w-0 flex-1 truncate">{busy ? t.settings.importing : t.settings.importFrom}</span>
        <span className="text-xs text-white/75 tabular-nums">{left}</span>
      </button>
      {error && (
        <p role="alert" className="px-2 py-1.5 text-xs text-white wrap-anywhere">
          {error}
        </p>
      )}
    </>
  );
}
