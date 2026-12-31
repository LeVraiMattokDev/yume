import { DESIGN_KINDS, MAX_CONTENDERS, proofOf, type SendResult } from "@yume/protocol";
import type { ConnectionTarget } from "../lib/daemon-client.ts";
import type { Errand } from "../lib/errand.ts";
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
  for (const prefix of ["yume.drafts", "yume.pinned", "yume.unread", "yume.errands"]) {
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

export interface Recipient {
  threadId: string;
  requestId: string;
  /** While this window stays open, check only the replies that were lost. */
  result?: SendResult | null;
}

export interface SendRoute {
  recipients: Recipient[];
  /** A mention starts in one composer and is answered in the Baku's thread. */
  errand?: Errand;
}

/** The bytes stay with the open window. A reload can only recover the text. */
export type PendingSend = ({ requestId: string; route?: never } | { requestId?: never; route: SendRoute }) & {
  draft: ComposerDraft;
  /** A brand new thread has a blank composer for the next message while this one leaves. */
  first?: boolean;
  missingFiles?: boolean;
};

const requestIdOf = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{32}$/.test(value);

export function isErrand(value: unknown): value is Errand {
  if (!value || typeof value !== "object" || !("bakuId" in value) || !("turnIds" in value)) return false;
  return typeof value.bakuId === "string" && !!value.bakuId && Array.isArray(value.turnIds) &&
    value.turnIds.every((id) => typeof id === "string" && !!id);
}

function readRoute(value: unknown): SendRoute | undefined {
  if (!value || typeof value !== "object" || !("recipients" in value)) return;
  const { recipients } = value;
  if (!Array.isArray(recipients) || !recipients.length || recipients.length > MAX_CONTENDERS) return;
  const targets: Recipient[] = [];
  for (const item of recipients) {
    if (!item || typeof item.threadId !== "string" || !item.threadId || !requestIdOf(item.requestId)) return;
    if (targets.some((r) => r.threadId === item.threadId || r.requestId === item.requestId)) return;
    targets.push({ threadId: item.threadId, requestId: item.requestId });
  }
  if (!("errand" in value) || value.errand === undefined) return { recipients: targets };
  if (targets.length !== 1 || !isErrand(value.errand)) return;
  const { bakuId, turnIds } = value.errand;
  return { recipients: targets, errand: { bakuId, turnIds } };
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

/** Sources are remembered across edits until each change has been confirmed. */
export interface DraftRecovery {
  /** True when a window closed and an original's files may need to be read again. */
  sources: Map<string, boolean>;
  /** Persist this copy before changing the queue or conversation. Only show it after a reply or reload. */
  staged?: ComposerDraft;
}

export function prependDraft({ text, files, design }: ComposerDraft, current?: ComposerDraft): ComposerDraft {
  return {
    text: [text, current?.text].filter(Boolean).join("\n\n"),
    files: [...files, ...(current?.files ?? [])],
    design: current?.design ?? design,
  };
}

/** A length avoids saving the original text twice. A file-only submission has a zero-length prefix. */
export function storedDraft(current: ComposerDraft | undefined, sent?: PendingSend, recovery?: DraftRecovery) {
  if (!sent && recovery) {
    const saved = recovery.staged ? prependDraft(recovery.staged, current) : current;
    const hadFiles = Boolean(saved?.files.length) || [...recovery.sources.values()].includes(true);
    return { text: saved?.text ?? "", design: saved?.design, recovering: [...recovery.sources.keys()], hadFiles };
  }
  const input = current?.text ?? "";
  const text = sent?.first ? [sent.draft.text, input].filter(Boolean).join("\n\n") : input;
  if (!sent) return text || undefined;
  const { draft, requestId, route } = sent;
  const hadFiles = sent.missingFiles || draft.files.length > 0;
  const filesOnly = hadFiles && !draft.text.trim();
  const original = filesOnly ? "" : text.startsWith(draft.text) ? draft.text : draft.text.trimEnd();
  if (!filesOnly && (!original || (text !== original && !text.startsWith(original + "\n\n")))) return text || undefined;
  const proof = route ? { route: { errand: route.errand, recipients: route.recipients.map(({ threadId, requestId }) => ({ threadId, requestId })) } } : { requestId };
  return { text, ...proof, length: original.length, design: draft.design, hadFiles };
}

export function readStoredDraft(value: unknown): { draft: ComposerDraft; pending?: PendingSend; recovery?: DraftRecovery } | undefined {
  if (typeof value === "string" && value) return { draft: { text: value, files: [] } };
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const { text, requestId, length, design, hadFiles, route, recovering } = value as Record<string, unknown>;
  if (typeof text === "string" && Array.isArray(recovering) && recovering.length &&
    recovering.every((id) => typeof id === "string" && /^(queue|message):.+/.test(id))) {
    return {
      draft: { text, files: [], design: DESIGN_KINDS.find((kind) => kind === design) },
      recovery: { sources: new Map(recovering.map((id) => [id, hadFiles !== false])) },
    };
  }
  const filesOnly = length === 0 && hadFiles === true;
  if (typeof text !== "string" || (!text && !filesOnly)) return;
  const targets = readRoute(route);
  const proof = targets ? { route: targets } : requestIdOf(requestId) ? { requestId } : null;
  if (!proof) return route && text ? { draft: { text, files: [] } } : undefined;
  const prefix = typeof length === "number" && Number.isInteger(length) && length > 0 && length <= text.length &&
    (length === text.length || text.startsWith("\n\n", length));
  if (!filesOnly && !prefix) return { draft: { text, files: [] } };
  const draft: ComposerDraft = { text, files: [], design: DESIGN_KINDS.find((kind) => kind === design) };
  return { draft, pending: { ...proof, draft: { ...draft, text: text.slice(0, length) }, missingFiles: hadFiles !== false } };
}
