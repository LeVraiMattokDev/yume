import { isAtWork } from "@yume/desktop/src/lib/sidebar.ts";
import type { Thread } from "@yume/protocol";
import { t } from "../i18n/index.ts";
import { archivedWith } from "../state/store.ts";
import { ask } from "./kit.tsx";

/** An agent at work is only stopped once that is said. */
export const askArchive = (thread: Thread, archive: () => void) =>
  archivedWith(thread).some(isAtWork) ? ask(t.archive.this, undefined, t.archive.stop, archive, true) : archive();
