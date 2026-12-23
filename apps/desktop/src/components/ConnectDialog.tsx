import { useState } from "react";
import { useT } from "../i18n/index.ts";
import { loadSavedConnection } from "../lib/connection.ts";
import { isServedApp } from "../lib/served-app.ts";
import { connectLocal, openConnect } from "../state/store.ts";
import { Modal } from "./Modal.tsx";
import { RemoteForm } from "./RemoteForm.tsx";

/**
 * "Connect to another computer", over the app: the current connection stays until the new one
 * is accepted, and Cancel leaves everything as it was.
 */
export function ConnectDialog() {
  const t = useT();
  const [dirty, setDirty] = useState(false);
  // The served app has no computer of its own to come back to.
  const remote = !isServedApp() && loadSavedConnection() !== null;
  const close = () => openConnect(false);

  return (
    <Modal title={t.connect.title} onClose={close} width={520} dirty={dirty}>
      <RemoteForm onCancel={close} onDirty={setDirty} />
      {remote && (
        <button
          type="button"
          onClick={() => {
            close();
            connectLocal();
          }}
          className="yume-press mt-4 text-sm font-medium text-sky-ink hover:underline"
        >
          {t.connect.useThisComputer}
        </button>
      )}
    </Modal>
  );
}
