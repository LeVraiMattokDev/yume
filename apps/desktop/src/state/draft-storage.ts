import { DESIGN_KINDS, proofOf } from "@yume/protocol";
import type { ConnectionTarget } from "../lib/daemon-client.ts";
import type { ComposerDraft } from "./store.ts";

/** Keep the original draft proof stable. Tunnels can share a URL, and imports can share thread ids. */
export function computerIdFor({ url, token }: ConnectionTarget) {
  return proofOf(token, `drafts:${url}`);
}

export async function draftStorageKey(target: ConnectionTarget) {
  return `yume.drafts.${await computerIdFor(target)}`;
}

/**
 * Only the computer found at startup can inherit unscoped preferences, even
 * when that computer is offline and the user connects to another one manually.
 * Keep ambiguous copies separate so newer data remains intact.
 */
export function migrateComputerStorage(computerId: string | null) {
  for (const prefix of ["yume.drafts", "yume.pinned", "yume.unread"]) {
    try {
      const previous = localStorage.getItem(prefix);
      if (previous === null) continue;
      const key = computerId && `${prefix}.${computerId}`;
      const destination = key && localStorage.getItem(key) === null ? key : `${prefix}.unassigned`;
      if (localStorage.getItem(destination) !== null) continue;
      localStorage.setItem(destination, previous);
      localStorage.removeItem(prefix);
    } catch {
      // Keep the original if storage is full or unavailable.
    }
  }
}

/** The bytes stay with the open window. A reload can only recover the text. */
export interface PendingSend {
  requestId: string;
  draft: ComposerDraft;
  /** A brand new thread has a blank composer for the next message while this one leaves. */
  first?: boolean;
  missingFiles?: boolean;
}

/** Never compare files by name and size alone or reuse a request ID after a file was lost. */
export function sameSubmission(current: ComposerDraft, sent: PendingSend) {
  const { draft } = sent;
  return !sent.missingFiles && current.text.trim() === draft.text.trim() && current.design === draft.design &&
    current.files.length === draft.files.length && current.files.every((file, i) => {
      const was = draft.files[i]!;
      return file.name === was.name && file.mime === was.mime && file.dataBase64 === was.dataBase64;
    });
}

export function remainingText(text: string, sent: string) {
  const trimmed = sent.trimEnd();
  if (text.trimEnd() === trimmed) return "";
  if (sent && text.startsWith(sent + "\n\n")) return text.slice(sent.length + 2);
  return trimmed && text.startsWith(trimmed + "\n\n") ? text.slice(trimmed.length + 2) : text;
}

/** Only an unconfirmed submission needs a marker. A length avoids saving deleted text twice. */
export function storedDraft(current: ComposerDraft | undefined, sent?: PendingSend) {
  const input = current?.text ?? "";
  const text = sent?.first ? [sent.draft.text, input].filter(Boolean).join("\n\n") : input;
  if (!sent || !text) return text || undefined;
  const { draft, requestId } = sent;
  const original = text.startsWith(draft.text) ? draft.text : draft.text.trimEnd();
  if (!original || (text !== original && !text.startsWith(original + "\n\n"))) return text;
  return { text, requestId, length: original.length, design: draft.design, hadFiles: sent.missingFiles || draft.files.length > 0 };
}

export function readStoredDraft(value: unknown): { draft: ComposerDraft; pending?: PendingSend } | undefined {
  if (typeof value === "string" && value) return { draft: { text: value, files: [] } };
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const { text, requestId, length, design, hadFiles } = value as Record<string, unknown>;
  if (typeof text !== "string" || !text || typeof requestId !== "string" || !/^[a-f0-9]{32}$/.test(requestId)) return;
  if (typeof length !== "number" || !Number.isInteger(length) || length < 1 || length > text.length ||
    (length !== text.length && !text.startsWith("\n\n", length))) return { draft: { text, files: [] } };
  const draft: ComposerDraft = { text, files: [], design: DESIGN_KINDS.find((kind) => kind === design) };
  return { draft, pending: { requestId, draft: { ...draft, text: text.slice(0, length) }, missingFiles: hadFiles !== false } };
}
