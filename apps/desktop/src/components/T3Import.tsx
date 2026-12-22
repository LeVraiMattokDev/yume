import { useEffect, useState } from "react";
import type { T3Status } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { call } from "../state/store.ts";
import { Row, Section, SoftButton } from "./Modal.tsx";

/** A long history takes a while to copy. */
const IMPORT_TIMEOUT_MS = 10 * 60_000;

/** Brings the threads of T3 Code in. Only there when T3 Code ran on the daemon's machine. */
export function T3Import() {
  const t = useT();
  const [status, setStatus] = useState<T3Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // An older daemon does not know the question.
  useEffect(() => void call("t3.status", {}).then(setStatus, () => {}), []);
  if (!status?.threads) return null;

  const left = status.threads - status.imported;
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

  return (
    <Section title={t.settings.import} id="import">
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
